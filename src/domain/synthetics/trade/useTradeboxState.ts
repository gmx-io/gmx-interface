import { produce } from "immer";
import get from "lodash/get";
import isEqual from "lodash/isEqual";
import keyBy from "lodash/keyBy";
import mapValues from "lodash/mapValues";
import set from "lodash/set";
import values from "lodash/values";
import { SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useHistory } from "react-router-dom";
import { useLatest } from "react-use";

import { AVALANCHE, ContractsChainId, isSolanaNetwork, type NetworkId, SourceChainId } from "config/chains";
import { getNetworkFeatures } from "config/features";
import { getKeepLeverageKey, getLeverageKey, MARGIN_DEPOSIT_SUGGESTION_HIDDEN_KEY } from "config/localStorage";
import { isSettlementChain } from "config/multichain";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import { createGetMaxLongShortLiquidityPool } from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import { useEmptyGmxAccounts } from "domain/multichain/useEmptyGmxAccounts";
import { filterSolanaSwapTokens } from "domain/solana/solanaSwap";
import { JitLiquidityInfo } from "domain/synthetics/jit/utils";
import { MarketInfo } from "domain/synthetics/markets";
import { getWrappedTokenAddress } from "domain/tokens/utils";
import { useLocalStorageSerializeKey } from "lib/localStorage";
import { EMPTY_ARRAY, EMPTY_OBJECT, getByKey } from "lib/objects";
import { usePrevious } from "lib/usePrevious";
import { useSafeState } from "lib/useSafeState";
import { getContract } from "sdk/configs/contracts";
import { getToken, getV2Tokens, isSimilarToken, NATIVE_TOKEN_ADDRESS } from "sdk/configs/tokens";
import type { SwapRouting } from "sdk/utils/swap/types";
import { getIsUnwrap, getIsWrap } from "sdk/utils/tokens";
import { createTradeFlags } from "sdk/utils/trade";
import { TradeMode, TradeType } from "sdk/utils/trade/types";
import { TwapDuration } from "sdk/utils/twap/types";

import { MarketsData, MarketsInfoData } from "../markets";
import { chooseSuitableMarket } from "../markets/chooseSuitableMarket";
import {
  getOrderPositionCollateralAddress,
  isLimitOrderType,
  isStopIncreaseOrderType,
  isSwapOrder,
  isTriggerDecreaseOrderType,
  isTwapOrder,
  isTwapSwapOrder,
  OrderInfo,
  OrdersInfoData,
  PositionOrderInfo,
} from "../orders";
import { PositionInfo, PositionsInfoData } from "../positions";
import { TokensData, useTokensAllowanceData } from "../tokens";
import {
  buildResetTradeOptions,
  INITIAL_SYNTHETICS_TRADE_OPTIONS_STATE,
  readStoredTradeOptions,
  resolveStoredTradeOptionsSync,
  type StoredTradeOptions,
  type TradeboxAdvancedOptions,
  writeStoredTradeOptions,
} from "./tradeboxStorage";
import { useAvailableTokenOptions } from "./useAvailableTokenOptions";
import { useSidecarOrdersState } from "./useSidecarOrdersState";
import { useTradeboxSubmission } from "./useTradeboxSubmission";
import { getAvailableTradeModes } from "./utils/availableTradeModes";

export type { StoredTradeOptions } from "./tradeboxStorage";

/** A USD size typed in the Size field and the size token input derived from it */
export type TypedSizeUsd = { sizeInputValue: string; toTokenInputValue: string };

type ChartTriggerPrice = {
  networkId: NetworkId;
  toTokenAddress: string;
  tradeType: TradeType;
  tradeMode: TradeMode;
  value: string;
};

type TradeOptions = {
  tradeType?: TradeType;
  tradeMode?: TradeMode;
  fromTokenAddress?: string;
  toTokenAddress?: string;
  marketAddress?: string;
  collateralAddress?: string;
};

export type TradeboxState = ReturnType<typeof useTradeboxState>;

export function useTradeboxState(
  chainId: ContractsChainId,
  enabled: boolean,
  p: {
    networkId: NetworkId;
    walletAccount?: string;
    marketsData?: MarketsData;
    marketsInfoData?: MarketsInfoData;
    positionsInfoData?: PositionsInfoData;
    ordersInfoData?: OrdersInfoData;
    tokensData?: TokensData;
    srcChainId: SourceChainId | undefined;
    jitLiquidityMap?: Record<string, JitLiquidityInfo>;
    swapRouting?: SwapRouting;
  }
) {
  const history = useHistory();
  const latestHistory = useLatest(history);
  const latestEnabled = useLatest(enabled);

  const {
    networkId,
    marketsInfoData,
    marketsData,
    tokensData,
    positionsInfoData,
    ordersInfoData,
    srcChainId,
    jitLiquidityMap,
    swapRouting,
  } = p;
  const { tokenApprovals, gmxAccount: supportsGmxAccount } = getNetworkFeatures(networkId);

  const availableTokensOptions = useAvailableTokenOptions(chainId, {
    marketsInfoData,
    tokensData,
    marketsData,
    srcChainId,
    networkId,
  });

  const availableSwapTokenAddresses = useMemo(
    () => availableTokensOptions.swapTokens.map((t) => t.address),
    [availableTokensOptions.swapTokens]
  );

  const availableIndexTokensAddresses = useMemo(
    () => availableTokensOptions.indexTokens.map((t) => t.address),
    [availableTokensOptions.indexTokens]
  );

  const marketAddressIndexTokenMap = useMemo(
    () =>
      availableTokensOptions.sortedAllMarkets
        ? mapValues(
            keyBy(availableTokensOptions.sortedAllMarkets, (market) => market.marketTokenAddress),
            (market) => market.indexToken.address
          )
        : EMPTY_OBJECT,
    [availableTokensOptions.sortedAllMarkets]
  );

  // eslint-disable-next-line react/hook-use-state
  const [storedOptions, setStoredOptionsWithoutFallbacks] = useState<StoredTradeOptions>(() => {
    const saved = readStoredTradeOptions(networkId);

    if (!saved) {
      writeStoredTradeOptions(networkId, INITIAL_SYNTHETICS_TRADE_OPTIONS_STATE);
      return INITIAL_SYNTHETICS_TRADE_OPTIONS_STATE;
    }

    return saved;
  });

  // The next state is computed here rather than in a state updater: React can run an updater again on a later render,
  // and a history.replace in it re-rendered the router until React's update depth limit.
  const pendingStoredOptionsRef = useRef(storedOptions);

  // A setter kept by an async callback can run after unmount and must not write storage or navigate. Starts true:
  // child effects (useTradeParamsProcessor) call the setters before this hook's own effects run.
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const setStoredOptionsOnChain = useCallback(
    (args: SetStateAction<StoredTradeOptions>) => {
      if (!isMountedRef.current) {
        return;
      }

      const oldState = pendingStoredOptionsRef.current;
      const newState = typeof args === "function" ? args(oldState) : args;

      if (isEqual(oldState, newState)) {
        return;
      }

      pendingStoredOptionsRef.current = newState;
      setStoredOptionsWithoutFallbacks(newState);
      writeStoredTradeOptions(networkId, newState);

      const pathname = `/trade/${newState.tradeType.toLowerCase()}`;
      const currentHistory = latestHistory.current;

      if (
        latestEnabled.current &&
        newState.tradeType !== oldState.tradeType &&
        currentHistory.location.pathname !== pathname
      ) {
        // The search still carries deep link params here, they are applied once markets load.
        currentHistory.replace({ pathname, search: currentHistory.location.search });
      }
    },
    [latestEnabled, latestHistory, networkId]
  );

  const { savedAllowedSlippage, savedTwapNumberOfParts, expressOrdersEnabled } = useSettings();
  const [syncedNetworkId, setSyncedNetworkId] = useState<NetworkId | undefined>(undefined);
  const [allowedSlippage, setAllowedSlippage] = useState<number>(savedAllowedSlippage);
  const prevSavedAllowedSlippage = usePrevious(savedAllowedSlippage);
  const prevNetworkId = usePrevious(networkId);

  useEffect(() => {
    if (
      (prevSavedAllowedSlippage !== undefined && prevSavedAllowedSlippage !== savedAllowedSlippage) ||
      (prevNetworkId !== undefined && prevNetworkId !== networkId)
    ) {
      setAllowedSlippage(savedAllowedSlippage);
    }
  }, [networkId, prevNetworkId, prevSavedAllowedSlippage, savedAllowedSlippage]);

  useEffect(
    function handleNetworkChange() {
      const firstMarket = availableTokensOptions.sortedAllMarkets?.at(0);
      const decision = resolveStoredTradeOptionsSync({
        networkId,
        syncedNetworkId,
        enabled,
        availableIndexTokenAddresses: availableIndexTokensAddresses,
        firstMarket: firstMarket
          ? {
              indexTokenAddress: firstMarket.indexTokenAddress,
              marketTokenAddress: firstMarket.marketTokenAddress,
              shortTokenAddress: firstMarket.shortTokenAddress,
            }
          : undefined,
      });

      if (decision.action === "noop" || decision.action === "wait") {
        return;
      }

      if (decision.action === "restore") {
        setStoredOptionsOnChain(decision.options);
      } else if (decision.action === "reset") {
        // A `/trade/short` link is applied before the chain defaults resolve, so keep its trade type.
        setStoredOptionsOnChain((oldState) => buildResetTradeOptions(oldState.tradeType, decision.market));
      }

      setSyncedNetworkId(networkId);
    },
    [
      availableIndexTokensAddresses,
      availableTokensOptions.sortedAllMarkets,
      enabled,
      networkId,
      setStoredOptionsOnChain,
      syncedNetworkId,
    ]
  );

  const setStoredOptions = useCallback(
    (args: SetStateAction<StoredTradeOptions>) => {
      setStoredOptionsOnChain((oldState) => {
        let newState = typeof args === "function" ? args(oldState) : args;

        if (newState && (newState.tradeType === TradeType.Long || newState.tradeType === TradeType.Short)) {
          newState = fallbackPositionTokens({
            chainId,
            networkId,
            tokensData,
            srcChainId,
            prevState: oldState,
            nextState: newState,
            allowedPayTokens: availableSwapTokenAddresses,
            allowedMarkets: availableTokensOptions.sortedAllMarkets,
          });
          newState = fallbackCollateralTokens(newState, marketsInfoData);
        }

        return newState;
      });
    },
    [
      setStoredOptionsOnChain,
      chainId,
      networkId,
      tokensData,
      srcChainId,
      availableSwapTokenAddresses,
      availableTokensOptions.sortedAllMarkets,
      marketsInfoData,
    ]
  );

  const [toTokenInputValue, setToTokenInputValue] = useSafeState("");
  const { stage, submitTradeboxTransaction } = useTradeboxSubmission(networkId, enabled ? p.walletAccount : undefined);
  const [focusedInput, setFocusedInput] = useState<"from" | "to">();
  // lives here, not in TradeboxMarginFields, so a desktop ↔ mobile layout switch (a remount) keeps the typed USD size
  const [typedSizeUsd, setTypedSizeUsd] = useState<TypedSizeUsd>();
  const [expressFeeUsdByToken, setExpressFeeUsdByToken] = useState<Record<string, bigint>>(EMPTY_OBJECT);
  const [defaultTriggerAcceptablePriceImpactBps, setDefaultTriggerAcceptablePriceImpactBps] = useState<bigint>();
  const [selectedTriggerAcceptablePriceImpactBps, setSelectedTriggerAcceptablePriceImpactBps] = useState<bigint>();
  const [isAcceptablePriceImpactCustomized, setIsAcceptablePriceImpactCustomized] = useState(false);
  const [defaultAllowedSwapSlippageBps, setDefaultAllowedSwapSlippageBps] = useState<bigint>();
  const [selectedAllowedSwapSlippageBps, setSelectedAllowedSwapSlippageBps] = useState<bigint>();
  const [closeSizeInputValue, setCloseSizeInputValue] = useState("");
  const [chartTriggerPrice, setChartTriggerPrice] = useState<ChartTriggerPrice>();
  const [triggerPriceInputValue, setTriggerPriceInputValue] = useState<string>("");
  const [triggerRatioInputValue, setTriggerRatioInputValue] = useState<string>("");
  const [numberOfParts, setNumberOfParts] = useState<number>(savedTwapNumberOfParts);
  const [duration, setDuration] = useState<TwapDuration>({ hours: 10, minutes: 0 });

  const [advancedOptions, setAdvancedOptions] = useSafeState<TradeboxAdvancedOptions>(
    storedOptions.advanced ?? INITIAL_SYNTHETICS_TRADE_OPTIONS_STATE.advanced
  );

  const latestDefaultTriggerAcceptablePriceImpactBps = useLatest(defaultTriggerAcceptablePriceImpactBps);

  const setUserSelectedAcceptablePriceImpactBps = useCallback(
    (value: bigint) => {
      setSelectedTriggerAcceptablePriceImpactBps(value);
      setIsAcceptablePriceImpactCustomized(value !== latestDefaultTriggerAcceptablePriceImpactBps.current);
    },
    [latestDefaultTriggerAcceptablePriceImpactBps]
  );

  const { swapTokens } = availableTokensOptions;

  const tradeType = storedOptions?.tradeType;
  const tradeMode = storedOptions?.tradeMode;

  const [leverageOption, setLeverageOption] = useLocalStorageSerializeKey(getLeverageKey(networkId), 2);
  const [keepLeverage, setKeepLeverage] = useLocalStorageSerializeKey(getKeepLeverageKey(networkId), true);
  const [limitPriceWarningHidden, setLimitPriceWarningHidden] = useLocalStorageSerializeKey(
    "limit-price-warning-hidden",
    false
  );
  const [marginDepositSuggestionHidden, setMarginDepositSuggestionHidden] = useLocalStorageSerializeKey(
    MARGIN_DEPOSIT_SUGGESTION_HIDDEN_KEY,
    false
  );

  const tradeFlags = useMemo(() => createTradeFlags(tradeType, tradeMode), [tradeType, tradeMode]);
  const { isSwap } = tradeFlags;

  const fromTokenAddress = storedOptions?.tokens.fromTokenAddress;
  const isFromTokenGmxAccount = Boolean(storedOptions?.isFromTokenGmxAccount);
  const paySource = `${networkId}:${p.walletAccount}:${isFromTokenGmxAccount}:${fromTokenAddress}`;
  const [fromInput, setFromInput] = useState<{ value: string; maxSource?: string }>({ value: "" });
  const setFromTokenInputValue = useCallback(
    (input: SetStateAction<string>, action?: "max") => {
      const maxSource = action === "max" ? paySource : undefined;
      setFromInput((prev) => {
        const value = typeof input === "function" ? input(prev.value) : input;
        return prev.value === value && prev.maxSource === maxSource ? prev : { value, maxSource };
      });
    },
    [paySource]
  );

  const toTokenAddress = tradeFlags.isSwap
    ? storedOptions?.tokens.swapToTokenAddress
    : storedOptions?.tokens.indexTokenAddress;

  const longOrShort = tradeFlags.isLong ? "long" : "short";
  const triggerPriceKey = `${networkId}:${toTokenAddress}:${tradeMode}`;
  const lastTriggerPriceKey = useRef(triggerPriceKey);
  useEffect(() => {
    const keyChanged = lastTriggerPriceKey.current !== triggerPriceKey;
    lastTriggerPriceKey.current = triggerPriceKey;
    if (chartTriggerPrice) {
      setChartTriggerPrice(undefined);
      if (
        chartTriggerPrice.networkId === networkId &&
        chartTriggerPrice.toTokenAddress === toTokenAddress &&
        chartTriggerPrice.tradeType === tradeType &&
        chartTriggerPrice.tradeMode === tradeMode
      ) {
        setTriggerPriceInputValue(chartTriggerPrice.value);
        return;
      }
    }
    if (keyChanged) setTriggerPriceInputValue("");
  }, [chartTriggerPrice, networkId, toTokenAddress, tradeMode, tradeType, triggerPriceKey]);

  const marketAddress = toTokenAddress ? storedOptions?.markets[toTokenAddress]?.[longOrShort] : undefined;
  const marketInfo = getByKey(marketsInfoData, marketAddress);

  const collateralAddress = marketAddress && get(storedOptions, ["collaterals", marketAddress, longOrShort]);
  const collateralToken = getByKey(tokensData, collateralAddress);

  // Solana has no ERC-20 allowance; its mints must never reach the EVM multicall.
  const tokensAllowance = useTokensAllowanceData(chainId, {
    spenderAddress: tokenApprovals ? getContract(chainId, "SyntheticsRouter") : undefined,
    tokenAddresses: fromTokenAddress && tokenApprovals ? [fromTokenAddress] : EMPTY_ARRAY,
  });
  const availableTradeModes = useMemo(() => {
    if (!tradeType) {
      return [];
    }

    const fromToken = getByKey(tokensData, fromTokenAddress);
    const toToken = getByKey(tokensData, toTokenAddress);

    return getAvailableTradeModes({
      chainId,
      networkId,
      tradeType,
      fromTokenAddress,
      toTokenAddress,
      isWrapOrUnwrap:
        isSolanaNetwork(networkId) &&
        Boolean(fromToken && toToken && (getIsWrap(fromToken, toToken) || getIsUnwrap(fromToken, toToken))),
    });
  }, [chainId, networkId, tradeType, fromTokenAddress, toTokenAddress, tokensData]);

  const getMaxLongShortLiquidityPool = useMemo(
    () => createGetMaxLongShortLiquidityPool(availableTokensOptions.sortedAllMarkets || [], jitLiquidityMap),
    [availableTokensOptions.sortedAllMarkets, jitLiquidityMap]
  );
  const setTradeType = useCallback(
    (tradeType: TradeType) => {
      setStoredOptions((oldState) => {
        const tokenAddress = oldState.tokens.indexTokenAddress;
        if (!tokenAddress) {
          return oldState;
        }
        const token = getByKey(tokensData, tokenAddress);

        if (!token) return oldState;

        const { maxLongLiquidityPool, maxShortLiquidityPool, indexTokenPools } = getMaxLongShortLiquidityPool(token);

        const patch = chooseSuitableMarket({
          indexTokenAddress: tokenAddress,
          maxLongLiquidityPool,
          maxShortLiquidityPool,
          isSwap: tradeType === TradeType.Swap,
          positionsInfo: positionsInfoData,
          ordersInfo: ordersInfoData,
          preferredTradeType: tradeType,
          currentTradeType: oldState.tradeType,
          userSelectedMarkets: oldState.userSelectedMarkets?.[tokenAddress],
          availableIndexTokenPools: indexTokenPools,
        });

        if (!patch) {
          return oldState;
        }

        return produce(oldState, (draft) => {
          // Noop: as index token is the same
          set(draft, ["tokens", "indexTokenAddress"], patch.indexTokenAddress);
          set(draft, ["tradeType"], tradeType);
          const longOrShort = tradeType === TradeType.Long ? "long" : "short";

          if (patch.marketTokenAddress) {
            set(draft, ["markets", patch.indexTokenAddress, longOrShort], patch.marketTokenAddress);

            if (patch.collateralTokenAddress) {
              set(draft, ["collaterals", patch.marketTokenAddress, longOrShort], patch.collateralTokenAddress);
            }
          }
        });
      });
    },
    [getMaxLongShortLiquidityPool, positionsInfoData, setStoredOptions, tokensData, ordersInfoData]
  );

  const setTradeMode = useCallback(
    (tradeMode: TradeMode) => {
      setStoredOptions((oldState) => {
        return {
          ...oldState,
          tradeMode,
        };
      });
    },
    [setStoredOptions]
  );

  const setFromTokenAddress = useCallback(
    (tokenAddress?: string) => {
      setStoredOptions((oldState) =>
        produce(oldState, (draft) => {
          if (
            oldState.tradeType === TradeType.Swap &&
            tokenAddress &&
            tokenAddress === oldState.tokens.swapToTokenAddress &&
            oldState.tokens.fromTokenAddress &&
            oldState.tokens.fromTokenAddress !== tokenAddress
          ) {
            draft.tokens.swapToTokenAddress = oldState.tokens.fromTokenAddress;
          }
          draft.tokens.fromTokenAddress = tokenAddress;
        })
      );
    },
    [setStoredOptions]
  );

  const setIsFromTokenGmxAccount = useCallback(
    (isFromTokenGmxAccount: boolean) => {
      setStoredOptions((oldState) => ({ ...oldState, isFromTokenGmxAccount }));
    },
    [setStoredOptions]
  );

  const setToTokenAddress = useCallback(
    function setToTokenAddressCallback(tokenAddress: string, marketTokenAddress?: string, tradeType?: TradeType) {
      setStoredOptions(setToTokenAddressUpdaterBuilder(tradeType, tokenAddress, marketTokenAddress));
    },
    [setStoredOptions]
  );

  const switchTokenAddresses = useCallback(() => {
    setStoredOptions((oldState) =>
      produce(oldState, (draft) => {
        if (oldState.tradeType === TradeType.Swap) {
          draft.tokens.fromTokenAddress = oldState.tokens.swapToTokenAddress;
          draft.tokens.swapToTokenAddress = oldState.tokens.fromTokenAddress;
        } else {
          draft.tokens.fromTokenAddress = oldState.tokens.indexTokenAddress;
          draft.tokens.indexTokenAddress = oldState.tokens.fromTokenAddress;
        }
      })
    );
  }, [setStoredOptions]);

  const isSwitchTokensAllowed = useMemo(() => {
    if (!enabled || storedOptions.tradeType !== TradeType.Swap) {
      return false;
    }

    return true;
  }, [enabled, storedOptions]);

  const setUserSelectedMarketAddress = useCallback(
    (marketAddress?: string) => {
      setStoredOptions((oldState) => {
        const toTokenAddress = oldState.tokens.indexTokenAddress;
        const isLong = oldState.tradeType === TradeType.Long;
        if (!toTokenAddress || !marketAddress) {
          return oldState;
        }

        return produce(oldState, (draft) => {
          draft.markets[toTokenAddress][isLong ? "long" : "short"] = marketAddress;
          set(draft, ["userSelectedMarkets", toTokenAddress, isLong ? "long" : "short"], marketAddress);
        });
      });
    },
    [setStoredOptions]
  );

  const setActivePosition = useCallback(
    (position?: PositionInfo, tradeMode?: TradeMode) => {
      setStoredOptions((oldState) => {
        if (!position) {
          return oldState;
        }

        return produce(oldState, (draft) => {
          if (tradeMode) {
            draft.tradeMode = tradeMode;
          }

          draft.tradeType = position.isLong ? TradeType.Long : TradeType.Short;
          const newIndexTokenAddress = position.indexToken.address;
          draft.tokens.indexTokenAddress = newIndexTokenAddress;
          draft.markets[newIndexTokenAddress] = draft.markets[newIndexTokenAddress] || {};
          draft.markets[newIndexTokenAddress][position.isLong ? "long" : "short"] = position.marketAddress;
          set(
            draft,
            ["collaterals", position.marketAddress, position.isLong ? "long" : "short"],
            position.collateralTokenAddress
          );
        });
      });
    },
    [setStoredOptions]
  );

  const setActiveOrder = useCallback(
    (order?: OrderInfo) => {
      setStoredOptions((oldState) => {
        if (!order) {
          return oldState;
        }

        return produce(oldState, (draft) => {
          draft.tradeMode = TradeMode.Market;
          if (isLimitOrderType(order.orderType)) {
            draft.tradeMode = TradeMode.Limit;
          }
          if (isTriggerDecreaseOrderType(order.orderType)) {
            draft.tradeMode = TradeMode.Trigger;
          }
          if (isStopIncreaseOrderType(order.orderType)) {
            draft.tradeMode = TradeMode.StopMarket;
          }
          if (isTwapOrder(order)) {
            draft.tradeMode = TradeMode.Twap;
          }

          if (isSwapOrder(order) || isTwapSwapOrder(order)) {
            draft.tradeType = TradeType.Swap;
            const marketAddress = order.swapPath[order.swapPath.length - 1];

            // gmsol escrows native SOL pay as WSOL, but paying WSOL on Solana only unwraps it: show SOL again.
            draft.tokens.fromTokenAddress =
              order.solana !== undefined && order.initialCollateralToken.isWrapped
                ? NATIVE_TOKEN_ADDRESS
                : order.initialCollateralToken.address;
            draft.tokens.swapToTokenAddress = order.targetCollateralToken.address;
            draft.markets[marketAddress] = draft.markets[marketAddress] || {};
            set(
              draft,
              ["collaterals", order.marketAddress, order.isLong ? "long" : "short"],
              order.initialCollateralTokenAddress
            );
          } else {
            draft.tradeType = order.isLong ? TradeType.Long : TradeType.Short;
            const newIndexTokenAddress = (order as PositionOrderInfo).indexToken.address;
            draft.tokens.indexTokenAddress = newIndexTokenAddress;
            draft.tokens.fromTokenAddress = order.initialCollateralToken.address;
            draft.markets[newIndexTokenAddress] = draft.markets[newIndexTokenAddress] || {};
            draft.markets[newIndexTokenAddress][order.isLong ? "long" : "short"] = order.marketAddress;
            set(
              draft,
              ["collaterals", order.marketAddress, order.isLong ? "long" : "short"],
              getOrderPositionCollateralAddress(order)
            );
          }
        });
      });
    },
    [setStoredOptions]
  );

  const setCollateralAddress = useCallback(
    function setCollateralAddressCallback(tokenAddress?: string) {
      setStoredOptions(function setCollateralAddressUpdater(oldState: StoredTradeOptions): StoredTradeOptions {
        if (!oldState.tokens.indexTokenAddress) {
          return oldState;
        }

        const longOrShort = oldState.tradeType === TradeType.Long ? "long" : "short";
        const currentMarket = oldState.markets[oldState.tokens.indexTokenAddress][longOrShort];

        return produce(oldState, (draft) => {
          set(draft, ["collaterals", currentMarket, longOrShort], tokenAddress);
        });
      });
    },
    [setStoredOptions]
  );

  const setTradeConfig = useCallback(
    function setTradeConfigCallback(tradeOptions: TradeOptions) {
      setStoredOptions(function setTradeConfigUpdater(oldState: StoredTradeOptions) {
        const { tradeType, tradeMode, fromTokenAddress, toTokenAddress, marketAddress, collateralAddress } =
          tradeOptions;

        if (!oldState) {
          return oldState;
        }

        return produce(oldState, (draft) => {
          if (tradeType) {
            draft.tradeType = tradeType;
          }

          if (tradeMode) {
            draft.tradeMode = tradeMode;
          }

          if (fromTokenAddress) {
            draft.tokens.fromTokenAddress = fromTokenAddress;
          }

          if (toTokenAddress) {
            if (tradeType === TradeType.Swap) {
              // Without a Receive token yet this clears Pay, and updateSwapTokens picks another one.
              if (
                !fromTokenAddress &&
                toTokenAddress === oldState.tokens.fromTokenAddress &&
                oldState.tokens.swapToTokenAddress !== toTokenAddress
              ) {
                draft.tokens.fromTokenAddress = oldState.tokens.swapToTokenAddress;
              }
              draft.tokens.swapToTokenAddress = toTokenAddress;
            } else {
              draft.tokens.indexTokenAddress = toTokenAddress;
              if (toTokenAddress && marketAddress) {
                draft.markets[toTokenAddress] = draft.markets[toTokenAddress] || {};
                if (tradeType === TradeType.Long) {
                  draft.markets[toTokenAddress].long = marketAddress;
                } else if (tradeType === TradeType.Short) {
                  draft.markets[toTokenAddress].short = marketAddress;
                }
              }
            }
          }

          if (collateralAddress && marketAddress) {
            const longOrShort = tradeType === TradeType.Long ? "long" : "short";

            set(draft, ["collaterals", marketAddress, longOrShort], collateralAddress);
          }
        });
      });
    },
    [setStoredOptions]
  );

  const sidecarOrders = useSidecarOrdersState();

  useEffect(
    function fallbackStoredOptions() {
      if (!enabled) {
        return;
      }

      if (availableSwapTokenAddresses.length === 0 && values(marketAddressIndexTokenMap).length === 0) {
        return;
      }

      if (values(marketsInfoData).length === 0) {
        return;
      }

      // Trigger fallback normalization without forcing a redundant state change.
      setStoredOptions((oldState) => oldState);
    },
    [availableSwapTokenAddresses.length, enabled, marketAddressIndexTokenMap, marketsInfoData, setStoredOptions]
  );

  useEffect(
    function updateTradeMode() {
      if (!enabled) {
        return;
      }

      if (tradeType && tradeMode && !availableTradeModes.flat().some((mode) => mode === tradeMode)) {
        const firstMode = availableTradeModes[0];
        if (firstMode !== undefined) {
          setTradeMode(Array.isArray(firstMode) ? firstMode[0] : firstMode);
        }
      }
    },
    [tradeType, tradeMode, availableTradeModes, setTradeMode, enabled]
  );

  useEffect(() => {
    if (!enabled || syncedNetworkId !== networkId || !tradeFlags.isIncrease) return;
    if (marketInfo?.tradeMath !== "gmsol" || !collateralToken || fromTokenAddress) return;

    const native = swapTokens.find(
      (token) => token.isNative && getWrappedTokenAddress(token) === collateralToken.address
    );
    setFromTokenAddress(native?.address ?? collateralToken.address);
  }, [
    enabled,
    syncedNetworkId,
    networkId,
    tradeFlags.isIncrease,
    marketInfo?.tradeMath,
    collateralToken,
    fromTokenAddress,
    swapTokens,
    setFromTokenAddress,
  ]);

  useEffect(
    function updateSwapTokens() {
      // Before the sync the list can lack a saved token, and this effect can still hold the pair from before the reset.
      if (!enabled || syncedNetworkId !== networkId) {
        return;
      }

      if (swapRouting && Object.keys(swapRouting.graph).length === 0) {
        return;
      }

      const effectiveSwapTokens = filterSolanaSwapTokens(swapTokens, swapRouting);

      if (!isSwap || !effectiveSwapTokens.length) {
        return;
      }

      const needFromAddressUpdate = !effectiveSwapTokens.find((t) => t.address === fromTokenAddress);
      const canFromTokenBeGmxAccount = isSettlementChain(chainId);
      const mustFromTokenBeGmxAccount = srcChainId !== undefined;
      const needFromIsGmxAccountUpdate =
        (!canFromTokenBeGmxAccount && isFromTokenGmxAccount) || (mustFromTokenBeGmxAccount && !isFromTokenGmxAccount);

      const fallbackFromToken =
        effectiveSwapTokens.find((t) => t.address !== toTokenAddress) ?? effectiveSwapTokens[0];
      const nextFromAddress = needFromAddressUpdate ? fallbackFromToken.address : fromTokenAddress;

      if (needFromAddressUpdate) {
        setFromTokenAddress(nextFromAddress);
      }

      if (needFromIsGmxAccountUpdate) {
        setIsFromTokenGmxAccount(srcChainId !== undefined);
      }

      const needToUpdate =
        !effectiveSwapTokens.find((t) => t.address === toTokenAddress) ||
        (effectiveSwapTokens.length > 1 && toTokenAddress === nextFromAddress);

      if (needToUpdate) {
        const nextToToken =
          effectiveSwapTokens.find((t) => t.address !== nextFromAddress) ?? effectiveSwapTokens[0];
        setToTokenAddress(nextToToken.address);
      }
    },
    [
      chainId,
      enabled,
      fromTokenAddress,
      isFromTokenGmxAccount,
      isSwap,
      networkId,
      setFromTokenAddress,
      setIsFromTokenGmxAccount,
      setToTokenAddress,
      srcChainId,
      swapRouting,
      swapTokens,
      syncedNetworkId,
      toTokenAddress,
    ]
  );

  useEffect(() => {
    /**
     * This check required to avoid redundant calls caused by chainId override in context/SynteticsStateContextProvider.txs:104
     * Overriding chainId causes setStoredOptionsOnChain change and this effect is triggered overriding stored options with wrong chainId
     */
    if (isEqual(storedOptions.advanced, advancedOptions)) {
      return;
    }

    setStoredOptionsOnChain((oldState) => {
      return {
        ...oldState,
        advanced: advancedOptions,
      };
    });
  }, [advancedOptions, setStoredOptionsOnChain, storedOptions.advanced]);

  const { emptyGmxAccounts } = useEmptyGmxAccounts(supportsGmxAccount ? [AVALANCHE] : undefined);
  const isAvalancheSettlement = chainId === AVALANCHE;
  const isAvalancheEmpty = emptyGmxAccounts?.[AVALANCHE] === true;
  const isEmptyAvalancheGmxAccount = isAvalancheSettlement && isAvalancheEmpty;

  useEffect(
    function fallbackIsFromTokenGmxAccount() {
      if (isFromTokenGmxAccount && (!expressOrdersEnabled || isEmptyAvalancheGmxAccount)) {
        setIsFromTokenGmxAccount(false);
      }
    },
    [expressOrdersEnabled, isEmptyAvalancheGmxAccount, isFromTokenGmxAccount, setIsFromTokenGmxAccount]
  );

  return {
    tradeType,
    tradeMode,
    fromTokenAddress,
    toTokenAddress,
    marketAddress,
    marketInfo,
    userSelectedMarkets: storedOptions.userSelectedMarkets,
    collateralAddress,
    collateralToken,
    availableTokensOptions,
    availableTradeModes,
    sidecarOrders,
    isSwitchTokensAllowed,
    tokensAllowance,
    setActivePosition,
    setActiveOrder,
    setFromTokenAddress,
    setToTokenAddress,
    setUserSelectedMarketAddress,
    setCollateralAddress,
    setTradeType,
    setTradeMode,
    switchTokenAddresses,
    setTradeConfig,
    fromTokenInputValue: fromInput.value,
    maxPayTokenAddress: fromInput.maxSource === paySource ? fromTokenAddress : undefined,
    setFromTokenInputValue,
    toTokenInputValue,
    setToTokenInputValue,
    stage,
    submitTradeboxTransaction,
    focusedInput,
    setFocusedInput,
    typedSizeUsd,
    setTypedSizeUsd,
    expressFeeUsdByToken,
    setExpressFeeUsdByToken,
    defaultTriggerAcceptablePriceImpactBps,
    setDefaultTriggerAcceptablePriceImpactBps,
    selectedTriggerAcceptablePriceImpactBps,
    setSelectedAcceptablePriceImpactBps: setSelectedTriggerAcceptablePriceImpactBps,
    setUserSelectedAcceptablePriceImpactBps,
    isAcceptablePriceImpactCustomized,
    setIsAcceptablePriceImpactCustomized,
    defaultAllowedSwapSlippageBps,
    setDefaultAllowedSwapSlippageBps,
    selectedAllowedSwapSlippageBps,
    setSelectedAllowedSwapSlippageBps,
    closeSizeInputValue,
    setCloseSizeInputValue,
    triggerPriceInputValue,
    setTriggerPriceInputValue,
    setChartTriggerPrice,
    triggerRatioInputValue,
    setTriggerRatioInputValue,
    leverageOption,
    setLeverageOption,
    keepLeverage,
    setKeepLeverage,
    limitPriceWarningHidden,
    setLimitPriceWarningHidden,
    marginDepositSuggestionHidden,
    setMarginDepositSuggestionHidden,
    advancedOptions,
    setAdvancedOptions,
    allowedSlippage,
    setAllowedSlippage,
    isFromTokenGmxAccount,
    setIsFromTokenGmxAccount,
    numberOfParts,
    setNumberOfParts,
    duration,
    setDuration,
  };
}

function setToTokenAddressUpdaterBuilder(
  tradeType: TradeType | undefined,
  tokenAddress: string,
  marketTokenAddress: string | undefined
): (oldState: StoredTradeOptions) => StoredTradeOptions {
  return function setToTokenAddressUpdater(oldState: StoredTradeOptions): StoredTradeOptions {
    if (!oldState) {
      return oldState;
    }

    const isSwap = oldState.tradeType === TradeType.Swap;

    return produce(oldState, (draft) => {
      if (tradeType) {
        draft.tradeType = tradeType;
      }

      if (isSwap) {
        if (
          tokenAddress &&
          tokenAddress === oldState.tokens.fromTokenAddress &&
          oldState.tokens.swapToTokenAddress &&
          oldState.tokens.swapToTokenAddress !== tokenAddress
        ) {
          draft.tokens.fromTokenAddress = oldState.tokens.swapToTokenAddress;
        }
        draft.tokens.swapToTokenAddress = tokenAddress;
      } else {
        draft.tokens.indexTokenAddress = tokenAddress;
        if (tokenAddress && marketTokenAddress) {
          draft.markets[tokenAddress] = draft.markets[tokenAddress] || {};
          if (draft.tradeType === TradeType.Long) {
            draft.markets[tokenAddress].long = marketTokenAddress;
          } else if (draft.tradeType === TradeType.Short) {
            draft.markets[tokenAddress].short = marketTokenAddress;
          }
        }
      }
    });
  };
}

/**
 * This function does not care about user's positions, fees, sizes, etc.
 * It must set any suitable token and market addresses combination in case it is not correct.
 */
function fallbackPositionTokens({
  chainId,
  networkId,
  tokensData,
  srcChainId,
  prevState,
  nextState,
  allowedPayTokens,
  allowedMarkets,
}: {
  chainId: number;
  networkId: NetworkId;
  tokensData: TokensData | undefined;
  srcChainId: SourceChainId | undefined;
  prevState: StoredTradeOptions;
  nextState: StoredTradeOptions;
  allowedPayTokens: string[];
  allowedMarkets: MarketInfo[];
}) {
  const longOrShort = nextState.tradeType === TradeType.Long ? "long" : "short";
  // Networks with no SDK token catalogue must wait for their own token data, not borrow the EVM settlement chain's.
  const findToken = (address: string) =>
    getByKey(tokensData, address) ?? (getV2Tokens(networkId)?.length ? getToken(networkId, address) : undefined);

  const allowedPayTokensSet = new Set(allowedPayTokens);
  const allowedIndexTokens = new Set(allowedMarkets.map((m) => m.indexToken.address));

  const marketsMap = keyBy(allowedMarkets, (m) => m.marketTokenAddress);

  const nextPayTokenAddress = nextState.tokens.fromTokenAddress;
  const nextIndexTokenAddress = nextState.tokens.indexTokenAddress;
  const nextMarketTokenAdress = nextIndexTokenAddress && nextState.markets[nextIndexTokenAddress]?.[longOrShort];

  const isNextPayTokenValid =
    nextPayTokenAddress &&
    (allowedPayTokensSet.has(nextPayTokenAddress) ||
      (isSolanaNetwork(networkId) &&
        nextPayTokenAddress === prevState.tokens.fromTokenAddress &&
        getByKey(tokensData, nextPayTokenAddress) !== undefined));
  const isNextIndexTokenValid = nextIndexTokenAddress && allowedIndexTokens.has(nextIndexTokenAddress);
  const isNextMarketTokenValid =
    nextMarketTokenAdress && marketsMap[nextMarketTokenAdress]?.marketTokenAddress === nextMarketTokenAdress;
  const canFromTokenBeGmxAccount = isSettlementChain(chainId);
  const mustFromTokenBeGmxAccount = srcChainId !== undefined;
  const isNextPayTokenSourceValid = !(
    (!canFromTokenBeGmxAccount && nextState.isFromTokenGmxAccount) ||
    (mustFromTokenBeGmxAccount && !nextState.isFromTokenGmxAccount)
  );

  const fallbackPayToken = (fallbackPayToken?: string) => {
    return produce(nextState, (draft) => {
      draft.tokens.fromTokenAddress = fallbackPayToken ?? prevState.tokens.fromTokenAddress;
    });
  };

  const fallbackIndexTokenAndMarket = (fallbackIndexToken?: string) => {
    if (!fallbackIndexToken || !allowedIndexTokens.has(fallbackIndexToken)) {
      return produce(nextState, (draft) => {
        draft.tokens.indexTokenAddress = prevState.tokens.indexTokenAddress;
      });
    }

    const fallbackMarketTokenAddress = nextState.markets[fallbackIndexToken]?.[longOrShort];
    const isValidMarketToken =
      fallbackMarketTokenAddress &&
      marketsMap[fallbackMarketTokenAddress]?.marketTokenAddress === fallbackMarketTokenAddress;

    const fallbackMarketToken = isValidMarketToken
      ? fallbackMarketTokenAddress
      : allowedMarkets.find((m) => m.indexToken.address === fallbackIndexToken)?.marketTokenAddress;

    const updater = setToTokenAddressUpdaterBuilder(nextState.tradeType, fallbackIndexToken, fallbackMarketToken);

    return updater(nextState);
  };

  if (isNextPayTokenValid && isNextIndexTokenValid && isNextMarketTokenValid && isNextPayTokenSourceValid) {
    return nextState;
  }

  if (!isNextPayTokenValid) {
    let fallbackPayTokenAddress = prevState.tokens.fromTokenAddress;

    if (nextPayTokenAddress) {
      const desirablePayToken = findToken(nextPayTokenAddress);

      if (desirablePayToken) {
        const similarPayTokenAddress = Array.from(allowedPayTokensSet).find((m) => {
          const indexToken = findToken(m);

          return indexToken !== undefined && isSimilarToken(indexToken, desirablePayToken);
        });

        if (similarPayTokenAddress) {
          fallbackPayTokenAddress = similarPayTokenAddress;
        }
      }
    }

    nextState = fallbackPayToken(fallbackPayTokenAddress);
  }

  if (!isNextIndexTokenValid) {
    let fallbackIndexTokenAddress = prevState.tokens.indexTokenAddress;

    if (nextIndexTokenAddress) {
      const desirableIndexToken = findToken(nextIndexTokenAddress);

      if (desirableIndexToken) {
        const similarMarket = allowedMarkets.find((m) => {
          const indexToken = findToken(m.indexTokenAddress);

          return indexToken !== undefined && isSimilarToken(indexToken, desirableIndexToken);
        });

        if (similarMarket) {
          fallbackIndexTokenAddress = similarMarket.indexToken.address;
        }
      }
    }

    nextState = fallbackIndexTokenAndMarket(fallbackIndexTokenAddress);
  }

  if (!isNextMarketTokenValid) {
    nextState = fallbackIndexTokenAndMarket(nextState.tokens.indexTokenAddress);
  }

  if (!isNextPayTokenSourceValid) {
    nextState = produce(nextState, (draft) => {
      draft.isFromTokenGmxAccount = srcChainId !== undefined;
    });
  }

  const isFallbackPayTokenValid =
    nextState.tokens.fromTokenAddress && allowedPayTokensSet.has(nextState.tokens.fromTokenAddress);
  const isFallbackIndexTokenValid =
    nextState.tokens.indexTokenAddress && allowedIndexTokens.has(nextState.tokens.indexTokenAddress);

  if (!isFallbackPayTokenValid && !isFallbackIndexTokenValid) {
    nextState = fallbackPayToken(prevState.tokens.fromTokenAddress);
    nextState = fallbackIndexTokenAndMarket(prevState.tokens.indexTokenAddress);
  }

  return nextState;
}

function fallbackCollateralTokens(
  newState: StoredTradeOptions,
  marketsInfoData: MarketsInfoData | undefined
): StoredTradeOptions {
  const longOrShort = newState.tradeType === TradeType.Long ? "long" : "short";
  const toTokenAddress =
    newState.tradeType === TradeType.Swap ? newState.tokens.swapToTokenAddress : newState.tokens.indexTokenAddress;
  const marketAddress = toTokenAddress ? newState.markets[toTokenAddress]?.[longOrShort] : undefined;

  if (!marketAddress) {
    return newState;
  }

  const marketInfo = getByKey(marketsInfoData, marketAddress);
  const collateralUserCache = get(newState, ["collaterals", marketAddress, longOrShort]);

  const currentCollateralIncludedInCurrentMarket =
    marketInfo &&
    (marketInfo.longTokenAddress === collateralUserCache || marketInfo.shortTokenAddress === collateralUserCache);

  const needCollateralUpdate = !collateralUserCache || !currentCollateralIncludedInCurrentMarket;

  if (needCollateralUpdate && marketInfo) {
    const isLongTokenStable = marketInfo.longToken.isStable;
    const isShortTokenStable = marketInfo.shortToken.isStable;
    let collateralAddress: string | undefined;

    if (marketInfo.longTokenAddress === marketInfo.shortTokenAddress) {
      collateralAddress = marketInfo.shortTokenAddress;
    } else if (isLongTokenStable && !isShortTokenStable) {
      collateralAddress = marketInfo.longTokenAddress;
    } else if (!isLongTokenStable && isShortTokenStable) {
      collateralAddress = marketInfo.shortTokenAddress;
    } else if (newState.tradeType === TradeType.Long) {
      collateralAddress = marketInfo.longTokenAddress;
    } else if (newState.tradeType === TradeType.Short) {
      collateralAddress = marketInfo.shortTokenAddress;
    }

    return produce(newState, (draft) => {
      set(draft, ["collaterals", marketAddress, longOrShort], collateralAddress);
    });
  }

  return newState;
}

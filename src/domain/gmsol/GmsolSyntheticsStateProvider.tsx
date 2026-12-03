import { ReactNode, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { ARBITRUM, SOLANA_NETWORK_ID } from "config/chains";
import { getKeepLeverageKey } from "config/localStorage";
import { getSolanaRpcUrl } from "config/rpc";
import { useGmxSdk } from "context/GmxSdkContext/GmxSdkContext";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import { useSubaccountContext } from "context/SubaccountContext/SubaccountContextProvider";
import { selectTradeboxTradeFlags } from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import type { ChartDataProvider, SyntheticsState } from "context/SyntheticsStateContext/SyntheticsStateContextProvider";
import { useLeaderboardState } from "context/SyntheticsStateContext/useLeaderboardState";
import { latestStateRef, StateCtx } from "context/SyntheticsStateContext/utils";
import { useTokenPermitsContext } from "context/TokenPermitsContext/TokenPermitsContextProvider";
import { useGmsolWalletBalances } from "domain/gmsol/useGmsolWalletBalances";
import { useInitExternalSwapState } from "domain/synthetics/externalSwaps/useInitExternalSwapState";
import type { MarketsInfoResult, MarketsResult } from "domain/synthetics/markets";
import { useOrderEditorState } from "domain/synthetics/orders/useOrderEditorState";
import type { AggregatedOrdersDataResult } from "domain/synthetics/orders/useOrdersInfo";
import type { PositionsInfoResult } from "domain/synthetics/positions";
import { composeApiPositionInfo } from "domain/synthetics/positions/usePositionsInfo";
import { useConfirmationBoxState } from "domain/synthetics/trade/useConfirmationBoxState";
import { usePositionEditorState } from "domain/synthetics/trade/usePositionEditorState";
import { OrderOption, usePositionSellerState } from "domain/synthetics/trade/usePositionSellerState";
import { useTradeboxState } from "domain/synthetics/trade/useTradeboxState";
import type { MissedCoinsPlace } from "domain/synthetics/userFeedback";
import { useChainId } from "lib/chains";
import { useLocalStorageSerializeKey } from "lib/localStorage";
import { EMPTY_ARRAY, EMPTY_OBJECT } from "lib/objects";
import { useOracleKeeperFetcher } from "lib/oracleKeeperFetcher/useOracleKeeperFetcher";
import { useSolanaWalletSession } from "lib/wallets/solanaWalletSession";
import type { ApiPositionInfo, PositionsInfoData } from "sdk/utils/positions/types";

import { createGmsolCandlesFetcher } from "./createGmsolCandlesFetcher";
import { getGmsolOracleSymbol } from "./gmsolOracleUtils";
import { preloadGmsolSdk } from "./loadGmsolSdk";
import { composeGmsolMarkets } from "./markets/composeGmsolMarkets";
import { fetchGmsol24hVolumes } from "./markets/fetchGmsol24hVolumes";
import { GmsolMarketsUnavailableError } from "./markets/gmsolMarketsUnavailable";
import { GmsolOrderTxnSenderProvider } from "./orderActions/GmsolOrderTxnSenderProvider";
import { composeGmsolOrdersInfo } from "./orders/composeGmsolOrdersInfo";
import { GmsolPoolsContext } from "./pools/GmsolPoolsContext";
import { poolHoldingsSlotTracker } from "./pools/PoolHoldingsSlotTracker";
import { useGmsolPoolData } from "./pools/useGmsolPoolData";
import { useGmsolPoolsDetailsState } from "./pools/useGmsolPoolsDetailsState";
import { resolveGmsolAccountSnapshot } from "./resolveGmsolAccountSnapshot";
import { fetchGmsol24hPriceDeltas } from "./tokens/fetchGmsol24hPriceDeltas";
import { useGmsolTokensData } from "./tokens/useGmsolTokensData";
import { createGmsolChartTradesFetcher } from "./tradingview/createGmsolChartTradesFetcher";
import { useGmsolFeeDiscount, useGmsolOrders, useGmsolPositions } from "./useGmsolAccountData";
import { useGmsolRawMarketsInfo } from "./useGmsolRawMarketsInfo";

const EMPTY_MARKETS: MarketsResult = {};
const noopSetGasPaymentTokenReplacement = () => undefined;
const noopSubscribe = () => () => undefined;

// A failed request or a stale snapshot wins over a coverage gap, so every list reports the same block.
function getAccountGapError(
  uncoveredMarketAddresses: string[],
  marketsUnavailable: GmsolMarketsUnavailableError | undefined
) {
  if (uncoveredMarketAddresses.length === 0) return undefined;

  return marketsUnavailable && marketsUnavailable.reason !== "coverage"
    ? marketsUnavailable
    : new GmsolMarketsUnavailableError("coverage", uncoveredMarketAddresses);
}

function composePositions({
  positions,
  marketsInfoData,
  showPnlInLeverage,
  previousData,
}: {
  positions: ApiPositionInfo[];
  marketsInfoData: NonNullable<MarketsInfoResult["marketsInfoData"]>;
  showPnlInLeverage: boolean;
  previousData: PositionsInfoData | undefined;
}) {
  const positionsInfoData: PositionsInfoData = {};

  for (const position of positions) {
    const positionInfo = composeApiPositionInfo(position, marketsInfoData);

    if (!positionInfo) {
      continue;
    }

    positionInfo.leverage = showPnlInLeverage ? positionInfo.leverageWithPnl : positionInfo.leverageWithoutPnl;
    positionsInfoData[positionInfo.key] = positionInfo;
  }

  return resolveGmsolAccountSnapshot({ items: positions, data: positionsInfoData, previousData });
}

// The trade state while Solana is selected. It fills the same SyntheticsState the shared trade page reads,
// from gmx-api's Solana host and the static Solana lists. globals.chainId stays Arbitrum, an EVM id, so
// EVM-only fields hold neutral values; everything persisted or cached is keyed by networkId.
export default function GmsolSyntheticsStateProvider({
  children,
  pageType = "trade",
}: {
  children: ReactNode;
  pageType?: "trade" | "pools";
}) {
  const { chainId, networkId } = useChainId();
  const { address: owner } = useSolanaWalletSession();

  useEffect(() => {
    if (owner) preloadGmsolSdk();
  }, [owner]);

  const settings = useSettings();
  const subaccountState = useSubaccountContext();
  const tokenPermitsState = useTokenPermitsContext();
  const leaderboard = useLeaderboardState(undefined, false);
  const externalSwapState = useInitExternalSwapState();

  const rpcUrl = getSolanaRpcUrl();
  useSyncExternalStore(
    pageType === "pools" ? poolHoldingsSlotTracker.subscribe : noopSubscribe,
    poolHoldingsSlotTracker.getVersion
  );
  const getMinimumSlot = useCallback(
    () => (owner ? poolHoldingsSlotTracker.getRequiredSlot(owner, rpcUrl) : 0n),
    [owner, rpcUrl]
  );
  const balances = useGmsolWalletBalances(owner, pageType === "pools" ? getMinimumSlot : undefined);
  const rawMarkets = useGmsolRawMarketsInfo({ enabled: true });
  const tokensDataResult = useGmsolTokensData({
    enabled: true,
    rawMarketsInfoData: rawMarkets.rawMarketsInfoData,
    balancesData: balances.error ? undefined : balances.data,
  });
  const tokensData = tokensDataResult.tokensData;

  const sdk = useGmxSdk(SOLANA_NETWORK_ID);
  const oracleFetcher = useOracleKeeperFetcher(ARBITRUM);
  const chartDataProvider = useMemo(
    (): ChartDataProvider | undefined =>
      sdk && {
        candlesFetcher: createGmsolCandlesFetcher(oracleFetcher),
        tradesFetcher: createGmsolChartTradesFetcher(),
        getChartSymbol: getGmsolOracleSymbol,
        fetch24hPriceDeltas: () => fetchGmsol24hPriceDeltas(oracleFetcher),
        fetch24hVolumes: () => fetchGmsol24hVolumes(sdk),
      },
    [oracleFetcher, sdk]
  );

  const composedMarkets = useMemo(
    () =>
      rawMarkets.rawMarketsInfoData && tokensData
        ? composeGmsolMarkets(rawMarkets.rawMarketsInfoData, tokensData)
        : undefined,
    [rawMarkets.rawMarketsInfoData, tokensData]
  );

  const pools = useGmsolPoolData({
    enabled: pageType === "pools",
    owner,
    rawMarketsInfoData: rawMarkets.rawMarketsInfoData,
    tokensData,
  });
  const poolsDetails = useGmsolPoolsDetailsState({
    enabled: pageType === "pools",
    withdrawalMarketTokensData: pools.withdrawalMarketTokensData,
  });

  const rawMarketsReason = rawMarkets.unavailableReason;
  const tokensReason = tokensDataResult.unavailableReason;
  const missingMarketAddresses = rawMarkets.missingMarketAddresses;
  const unpricedMarketAddresses = tokensDataResult.unpricedMarketAddresses;
  const marketsUnavailableCause = rawMarkets.error ?? tokensDataResult.error;
  const marketsUnavailable = useMemo(() => {
    if (rawMarketsReason || (tokensReason && tokensReason !== "coverage")) {
      const reason = rawMarketsReason === "request" || tokensReason === "request" ? "request" : "stale";
      return new GmsolMarketsUnavailableError(reason, [], marketsUnavailableCause);
    }

    const uncoveredMarketAddresses = [...missingMarketAddresses, ...unpricedMarketAddresses];

    return uncoveredMarketAddresses.length > 0
      ? new GmsolMarketsUnavailableError("coverage", uncoveredMarketAddresses)
      : undefined;
  }, [marketsUnavailableCause, missingMarketAddresses, rawMarketsReason, tokensReason, unpricedMarketAddresses]);
  const isMarketsBlocked = marketsUnavailable !== undefined && marketsUnavailable.reason !== "coverage";

  const marketsInfo = useMemo((): MarketsInfoResult => {
    // Keep the last good markets under the warning until the grace window drops them.
    if (composedMarkets) {
      return {
        marketsInfoData: composedMarkets.marketsInfoData,
        isLoading: false,
        dataSource: "api",
        error: marketsUnavailable,
      };
    }

    // A values gap can arrive before prices do; only a block ends loading without markets.
    if (isMarketsBlocked) {
      return { isLoading: false, error: marketsUnavailable };
    }

    return { isLoading: true };
  }, [composedMarkets, isMarketsBlocked, marketsUnavailable]);

  const markets = useMemo(
    (): MarketsResult =>
      composedMarkets
        ? { marketsData: composedMarkets.marketsData, marketsAddresses: composedMarkets.marketsAddresses }
        : EMPTY_MARKETS,
    [composedMarkets]
  );

  const positionsRequest = useGmsolPositions(owner);
  const ordersRequest = useGmsolOrders(owner);
  const feeDiscountRequest = useGmsolFeeDiscount(owner);

  const refetchPositionsRequest = positionsRequest.refetch;
  const refetchRawMarkets = rawMarkets.refetch;
  const refetchPrices = tokensDataResult.refetch;
  const refetchPositions = useCallback(
    () => Promise.all([refetchPositionsRequest(), refetchRawMarkets(), refetchPrices()]),
    [refetchPositionsRequest, refetchRawMarkets, refetchPrices]
  );

  const marketsInfoData = marketsInfo.marketsInfoData;
  const isMarketsLoading = marketsInfo.isLoading;
  const lastPositionsRef = useRef<{ owner: string; data: PositionsInfoData }>();

  const composedPositions = useMemo(() => {
    if (!positionsRequest.data || isMarketsLoading) {
      return undefined;
    }

    return composePositions({
      positions: positionsRequest.data,
      marketsInfoData: marketsInfoData ?? EMPTY_OBJECT,
      showPnlInLeverage: settings.isPnlInLeverage,
      previousData: owner && lastPositionsRef.current?.owner === owner ? lastPositionsRef.current.data : undefined,
    });
  }, [owner, positionsRequest.data, isMarketsLoading, marketsInfoData, settings.isPnlInLeverage]);
  if (owner && composedPositions) {
    lastPositionsRef.current = { owner, data: composedPositions.data };
  }

  const lastOrdersRef = useRef<{ owner: string; data: NonNullable<AggregatedOrdersDataResult["ordersInfoData"]> }>();
  const composedOrders = useMemo(() => {
    if (!ordersRequest.data || isMarketsLoading) {
      return undefined;
    }

    return composeGmsolOrdersInfo(ordersRequest.data, {
      marketsInfoData: marketsInfoData ?? EMPTY_OBJECT,
      tokensData: tokensData ?? EMPTY_OBJECT,
      previousData: owner && lastOrdersRef.current?.owner === owner ? lastOrdersRef.current.data : undefined,
    });
  }, [owner, ordersRequest.data, isMarketsLoading, marketsInfoData, tokensData]);
  if (owner && composedOrders) {
    lastOrdersRef.current = { owner, data: composedOrders.data };
  }

  const positionsInfo = useMemo((): PositionsInfoResult => {
    if (!owner) {
      return { isLoading: false };
    }

    if (composedPositions) {
      return {
        isSyncing: positionsRequest.isSyncing,
        positionsInfoData: composedPositions.data,
        isLoading: false,
        refetch: refetchPositions,
        dataSource: "api",
        error:
          positionsRequest.error ?? getAccountGapError(composedPositions.uncoveredMarketAddresses, marketsUnavailable),
      };
    }

    // Host down drops markets, so this wallet's last list stays with the error instead of "No open positions".
    const cachedPositions = lastPositionsRef.current?.owner === owner ? lastPositionsRef.current.data : undefined;
    if (isMarketsBlocked && cachedPositions) {
      return {
        isSyncing: positionsRequest.isSyncing,
        positionsInfoData: cachedPositions,
        isLoading: false,
        refetch: refetchPositions,
        dataSource: "api",
        error: positionsRequest.error ?? marketsUnavailable,
      };
    }

    if (positionsRequest.error || isMarketsBlocked) {
      return {
        isLoading: false,
        refetch: refetchPositions,
        error: positionsRequest.error ?? marketsUnavailable,
      };
    }

    return { isLoading: true, refetch: refetchPositions };
  }, [
    owner,
    composedPositions,
    positionsRequest.error,
    positionsRequest.isSyncing,
    refetchPositions,
    isMarketsBlocked,
    marketsUnavailable,
  ]);

  const ordersInfo = useMemo((): AggregatedOrdersDataResult => {
    if (!owner) {
      return { isLoading: false };
    }

    const cachedOrders = lastOrdersRef.current?.owner === owner ? lastOrdersRef.current.data : undefined;
    const ordersInfoData = composedOrders?.data ?? (isMarketsBlocked ? cachedOrders : undefined);

    if (ordersInfoData) {
      return {
        isSyncing: ordersRequest.isSyncing,
        ordersInfoData,
        count: Object.keys(ordersInfoData).length,
        isLoading: false,
        error:
          ordersRequest.error ??
          (composedOrders
            ? getAccountGapError(composedOrders.uncoveredMarketAddresses, marketsUnavailable)
            : marketsUnavailable),
      };
    }

    if (ordersRequest.error || isMarketsBlocked) {
      return { isLoading: false, error: ordersRequest.error ?? marketsUnavailable };
    }

    return { isLoading: true };
  }, [owner, composedOrders, ordersRequest.error, ordersRequest.isSyncing, isMarketsBlocked, marketsUnavailable]);

  const positionsInfoData = positionsInfo.positionsInfoData;

  const tradeboxState = useTradeboxState(chainId, true, {
    networkId,
    walletAccount: owner,
    marketsInfoData,
    marketsData: markets.marketsData,
    tokensData,
    positionsInfoData,
    ordersInfoData: ordersInfo.ordersInfoData,
    srcChainId: undefined,
    jitLiquidityMap: undefined,
  });

  const orderEditor = useOrderEditorState(ordersInfo.ordersInfoData, {
    viewedAccount: owner,
    walletAccount: owner,
    networkId,
  });

  const [closingPositionKeyRaw, setClosingPositionKeyRaw] = useState<string>();
  const closingPositionKey = closingPositionKeyRaw;
  const [closingPositionOrderOption, setClosingPositionOrderOption] = useState<OrderOption>();
  const setClosingPositionKey = useMemo(
    () => (key: string | undefined, orderOption?: OrderOption) => {
      setClosingPositionKeyRaw(key);
      setClosingPositionOrderOption(orderOption);
    },
    []
  );

  const positionSellerState = usePositionSellerState(
    chainId,
    positionsInfoData?.[closingPositionKey ?? ""],
    closingPositionOrderOption,
    networkId
  );
  const positionEditorState = usePositionEditorState(chainId, undefined);
  const confirmationBoxState = useConfirmationBoxState();

  const [keepLeverage, setKeepLeverage] = useLocalStorageSerializeKey(getKeepLeverageKey(networkId), true);
  const [isCandlesLoaded, setIsCandlesLoaded] = useState(false);
  const [missedCoinsModalPlace, setMissedCoinsModalPlace] = useState<MissedCoinsPlace | undefined>(undefined);

  const feeDiscount = feeDiscountRequest.data;
  const feeDiscountError = feeDiscountRequest.error;

  const state = useMemo((): SyntheticsState => {
    return {
      pageType,
      globals: {
        chainId,
        networkId,
        srcChainId: undefined,
        account: owner,
        signer: undefined,
        markets,
        marketsInfo,
        ordersInfo,
        positionsConstants: {
          minCollateralUsd: undefined,
          minPositionSizeUsd: undefined,
          maxAutoCancelOrders: 0n,
          claimableCollateralDelay: 0n,
          claimableCollateralReductionFactor: 0n,
          claimableCollateralTimeDivisor: 0n,
        },
        glvInfo: pools.glvInfo,
        positionsInfo,
        tokensDataResult,
        // gmsol charges no UI fee.
        uiFeeFactor: 0n,
        userReferralInfo: feeDiscount?.userReferralInfo,
        proDiscountFactor: undefined,
        feeDiscountFactor: feeDiscount?.orderFeeDiscountFactor,
        feeDiscountError,
        depositMarketTokensData: pools.depositMarketTokensData,
        progressiveDepositMarketTokensData: pools.progressiveDepositMarketTokensData,
        multichainMarketTokensBalancesResult: { tokenBalances: EMPTY_OBJECT, isLoading: pools.isBalancesLoading },

        closingPositionKey,
        setClosingPositionKey,
        closingPositionOrderOption,

        missedCoinsModalPlace,
        setMissedCoinsModalPlace,

        gasLimits: undefined,
        gasPrice: undefined,

        keepLeverage,
        setKeepLeverage,
        lastWeekAccountStats: undefined,
        lastMonthAccountStats: undefined,
        accountStats: undefined,
        isCandlesLoaded,
        setIsCandlesLoaded,
        isLargeAccount: undefined,
        isFirstOrder: false,
        blockTimestampData: undefined,

        oracleSettings: undefined,

        jitLiquidityData: { jitLiquidityMap: undefined },
        closedMarkets: undefined,

        accountWhitelistsResult: { accountWhitelists: undefined },
        usdgBoostAprResult: { usdgBoostAprResponse: undefined },

        chartDataProvider,
      },
      claims: { accruedPositionPriceImpactFees: EMPTY_ARRAY, claimablePositionPriceImpactFees: EMPTY_ARRAY },
      leaderboard,
      settings,
      subaccountState,
      tradebox: tradeboxState,
      externalSwap: externalSwapState,
      tokenPermitsState,
      orderEditor,
      positionSeller: positionSellerState,
      positionEditor: positionEditorState,
      confirmationBox: confirmationBoxState,
      poolsDetails,
      features: undefined,
      uiFlags: undefined,
      gasPaymentTokenAllowance: undefined,
      gasPaymentTokensOnchainState: undefined,
      gasPaymentTokenReplacements: EMPTY_OBJECT,
      setGasPaymentTokenReplacement: noopSetGasPaymentTokenReplacement,
      l1ExpressOrderGasReference: undefined,
    };
  }, [
    pageType,
    networkId,
    poolsDetails,
    pools.glvInfo,
    pools.depositMarketTokensData,
    pools.progressiveDepositMarketTokensData,
    pools.isBalancesLoading,
    chainId,
    owner,
    markets,
    marketsInfo,
    ordersInfo,
    positionsInfo,
    tokensDataResult,
    feeDiscount,
    feeDiscountError,
    closingPositionKey,
    setClosingPositionKey,
    closingPositionOrderOption,
    missedCoinsModalPlace,
    keepLeverage,
    setKeepLeverage,
    isCandlesLoaded,
    chartDataProvider,
    leaderboard,
    settings,
    subaccountState,
    tradeboxState,
    externalSwapState,
    tokenPermitsState,
    orderEditor,
    positionSellerState,
    positionEditorState,
    confirmationBoxState,
  ]);

  latestStateRef.current = state;
  const poolsContext = useMemo(
    () => ({ ...pools, refreshWalletBalances: balances.refetch }),
    [pools, balances.refetch]
  );

  return (
    <StateCtx.Provider value={state}>
      <GmsolPoolsContext.Provider value={poolsContext}>
        <GmsolOrderTxnSenderProvider
          globals={state.globals}
          balances={balances}
          selectedMarketAddress={tradeboxState.marketAddress}
          tradeboxIsMarket={selectTradeboxTradeFlags(state).isMarket}
        >
          {children}
        </GmsolOrderTxnSenderProvider>
      </GmsolPoolsContext.Provider>
    </StateCtx.Provider>
  );
}

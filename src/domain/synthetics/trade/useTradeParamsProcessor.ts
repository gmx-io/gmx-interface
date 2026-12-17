import isMatch from "lodash/isMatch";
import { useEffect, useRef } from "react";
import { useHistory, useLocation, useParams } from "react-router-dom";
import { useLatest } from "react-use";

import { isSolanaNetwork } from "config/chains";
import { getNetworkFeatures } from "config/features";
import { selectTokensData } from "context/SyntheticsStateContext/selectors/globalSelectors";
import {
  selectTradeboxAvailableTokensOptions,
  selectTradeboxCollateralTokenAddress,
  selectTradeboxFormState,
  selectTradeboxFromTokenAddress,
  selectTradeboxMarketAddress,
  selectTradeboxSetTradeConfig,
  selectTradeboxToTokenAddress,
  selectTradeboxTradeMode,
  selectTradeboxTradeType,
} from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { useChainId } from "lib/chains";
import { limitDecimals } from "lib/numbers";
import { getMatchingValueFromObject } from "lib/objects";
import useSearchParams from "lib/useSearchParams";
import { convertTokenAddress, getTokenBySymbolSafe, isTokenInList } from "sdk/configs/tokens";
import type { Token } from "sdk/utils/tokens/types";
import { TradeMode, TradeSearchParams, TradeType } from "sdk/utils/trade/types";

import { MarketInfo, getMarketPoolName } from "../markets";

type TradeOptions = {
  fromTokenAddress?: string;
  toTokenAddress?: string;
  marketAddress?: string;
  tradeType?: TradeType;
  tradeMode?: TradeMode;
  collateralAddress?: string;
};

const TRADE_LINK_SEARCH_PARAMS = ["mode", "from", "to", "market", "pool", "collateral", "amount"];

const AMOUNT_PARAM_REGEX = /^\d+(\.\d+)?$/;

type PendingSwapAmount = { amount: string; fromTokenAddress: string };

// Returns the search without the consumed trade params, or `undefined` when nothing would change:
// replacing the url with an identical search re-runs the effect and loops into WebKit's replaceState rate limit.
export function getCleanedTradeSearch(search: string): string | undefined {
  const original = new URLSearchParams(search);
  const cleaned = new URLSearchParams(search);

  for (const param of TRADE_LINK_SEARCH_PARAMS) {
    cleaned.delete(param);
  }

  if (cleaned.toString() === original.toString()) {
    return undefined;
  }

  return cleaned.toString();
}

// A link without a trade type in the path is resolved against the one the tradebox is already on.
export function getTradeLinkTradeType(
  tradeTypeFromPath: string | undefined,
  currentTradeType: TradeType | undefined
): TradeType | undefined {
  if (tradeTypeFromPath) {
    const validTradeType = getMatchingValueFromObject(TradeType, tradeTypeFromPath);

    if (validTradeType) {
      return validTradeType as TradeType;
    }
  }

  return currentTradeType;
}

export function resolveTradeLinkToToken({
  isSolana,
  chainId,
  toToken,
  linkTradeType,
  indexTokens,
  swapTokens,
}: {
  isSolana: boolean;
  chainId: number;
  toToken: string;
  linkTradeType: TradeType | undefined;
  indexTokens: Token[];
  swapTokens: Token[];
}): Token | undefined {
  const targetTokens =
    linkTradeType === TradeType.Swap
      ? swapTokens
      : linkTradeType === TradeType.Long || linkTradeType === TradeType.Short
        ? indexTokens
        : [];
  if (!targetTokens.length) return undefined;
  if (!isSolana) {
    const toTokenInfo = getTokenBySymbolSafe(chainId, toToken, { version: "v2" });
    return toTokenInfo && isTokenInList(toTokenInfo, targetTokens) ? toTokenInfo : undefined;
  }
  const needle = toToken.toLowerCase();
  return (
    targetTokens.find((token) => token.symbol.toLowerCase() === needle) ??
    targetTokens.find((token) => token.baseSymbol?.toLowerCase() === needle)
  );
}

export function getTradeLinkMarket({
  markets,
  toTokenAddress,
  pool,
}: {
  markets: MarketInfo[];
  toTokenAddress: string | undefined;
  pool: string;
}): MarketInfo | undefined {
  return markets.find(
    (market) =>
      market.indexToken.address === toTokenAddress && getMarketPoolName(market).toLowerCase() === pool.toLowerCase()
  );
}

export function useTradeParamsProcessor() {
  const setTradeConfig = useSelector(selectTradeboxSetTradeConfig);
  const availableTokensOptions = useSelector(selectTradeboxAvailableTokensOptions);
  const markets = availableTokensOptions.sortedAllMarkets;
  const { chainId, networkId } = useChainId();
  const history = useHistory();
  const { search } = useLocation();
  const params = useParams<{ tradeType?: string }>();
  const searchParams = useSearchParams<TradeSearchParams & { amount?: string }>();
  const { indexTokens, swapTokens } = availableTokensOptions;
  const { setFromTokenInputValue, setFocusedInput } = useSelector(selectTradeboxFormState);
  const currentTradeType = useSelector(selectTradeboxTradeType);
  const currentFromTokenAddress = useSelector(selectTradeboxFromTokenAddress);
  const tokensData = useSelector(selectTokensData);
  const isSolana = isSolanaNetwork(networkId);
  const pendingSwapAmountRef = useRef<PendingSwapAmount>();
  const armedAmountSearchRef = useRef<string>();

  const latestTradeOptions = useLatest({
    fromTokenAddress: useSelector(selectTradeboxFromTokenAddress),
    toTokenAddress: useSelector(selectTradeboxToTokenAddress),
    marketAddress: useSelector(selectTradeboxMarketAddress),
    tradeType: useSelector(selectTradeboxTradeType),
    tradeMode: useSelector(selectTradeboxTradeMode),
    collateralAddress: useSelector(selectTradeboxCollateralTokenAddress),
  });

  const cleanupTimerRef = useRef<ReturnType<typeof setTimeout>>();

  useEffect(
    () => () => {
      clearTimeout(cleanupTimerRef.current);
      cleanupTimerRef.current = undefined;
    },
    []
  );

  useEffect(() => {
    if (searchParams.chainId) {
      return;
    }

    // One pending timer only: rescheduling on every effect pass would keep pushing the cleanup out.
    const scheduleSearchCleanup = () => {
      // A pass can render the previous search while history already holds a newer link that isn't applied yet, e.g. one
      // pushed while the page remounts after a network switch. The pass for that link decides.
      if (
        cleanupTimerRef.current !== undefined ||
        history.location.search !== search ||
        getCleanedTradeSearch(search) === undefined
      ) {
        return;
      }

      cleanupTimerRef.current = setTimeout(() => {
        cleanupTimerRef.current = undefined;
        const cleanedSearch = getCleanedTradeSearch(history.location.search);
        if (cleanedSearch !== undefined) {
          history.replace({ search: cleanedSearch });
        }
      }, 2000);
    };

    const { tradeType } = params;
    const { mode: tradeMode, from: fromToken, to, market, pool, collateral: collateralToken, amount } = searchParams;

    const toToken = to ?? market;

    if (!amount) {
      armedAmountSearchRef.current = undefined;
    }

    const features = getNetworkFeatures(networkId);
    const linkTradeType = getTradeLinkTradeType(tradeType, latestTradeOptions.current.tradeType);

    let fromTokenDecimals: number | undefined;

    const tradeOptions: TradeOptions = {};

    if (linkTradeType) {
      tradeOptions.tradeType = linkTradeType;
    }

    if (tradeMode) {
      if (tradeMode.toLowerCase() === "tpsl") {
        tradeOptions.tradeMode = TradeMode.Trigger;
      } else {
        const validTradeMode = getMatchingValueFromObject(TradeMode, tradeMode);
        const mode = validTradeMode as TradeMode | undefined;
        const modeAllowed =
          mode !== undefined &&
          (mode !== TradeMode.Twap || features.twap) &&
          (mode !== TradeMode.StopMarket || features.stopMarket);
        if (modeAllowed) {
          tradeOptions.tradeMode = mode;
        }
      }
    }

    // On Solana the SDK token configs hold no tokens and the chain id still names the EVM chain, so a link
    // resolves its symbols against the network's own tokens.
    const findLinkToken = (symbol: string, options: { isSynthetic?: boolean }) => {
      if (!isSolana) {
        return getTokenBySymbolSafe(chainId, symbol, { version: "v2", ...options });
      }
      const needle = symbol.toLowerCase();
      return Object.values(tokensData ?? {}).find(
        (token) =>
          (token.isSynthetic !== true || options.isSynthetic !== false) &&
          (token.symbol.toLowerCase() === needle || token.baseSymbol?.toLowerCase() === needle)
      );
    };

    if (fromToken) {
      const fromTokenInfo = findLinkToken(fromToken, {});
      if (fromTokenInfo) {
        tradeOptions.fromTokenAddress = fromTokenInfo?.address;
        fromTokenDecimals = fromTokenInfo.decimals;
      }
    }

    if (collateralToken) {
      const collateralTokenInfo = findLinkToken(collateralToken, { isSynthetic: false });
      if (collateralTokenInfo) {
        // The gmsol collateral is keyed by its own address; only the EVM configs wrap a native token by chain.
        tradeOptions.collateralAddress = isSolana
          ? collateralTokenInfo.address
          : convertTokenAddress(chainId, collateralTokenInfo.address, "wrapped");
      }
    }

    if (toToken && markets.length > 0) {
      const toTokenInfo = resolveTradeLinkToToken({
        isSolana,
        chainId,
        toToken,
        linkTradeType,
        indexTokens,
        swapTokens,
      });

      if (toTokenInfo) {
        tradeOptions.toTokenAddress = toTokenInfo.address;
      }

      if (pool) {
        const marketPool = getTradeLinkMarket({ markets, toTokenAddress: tradeOptions.toTokenAddress, pool });
        if (marketPool) {
          tradeOptions.marketAddress = marketPool?.marketTokenAddress;
        }
      }
      scheduleSearchCleanup();
    }

    // the effect reruns on data refreshes while the link is still in the url: arm each link once
    if (
      amount &&
      AMOUNT_PARAM_REGEX.test(amount) &&
      linkTradeType === TradeType.Swap &&
      tradeOptions.fromTokenAddress !== undefined &&
      armedAmountSearchRef.current !== history.location.search
    ) {
      armedAmountSearchRef.current = history.location.search;
      pendingSwapAmountRef.current = {
        amount: limitDecimals(amount, fromTokenDecimals),
        fromTokenAddress: tradeOptions.fromTokenAddress,
      };
    }

    if (!isMatch(latestTradeOptions.current, tradeOptions)) {
      setTradeConfig(tradeOptions);
    }

    if (search && !toToken) {
      scheduleSearchCleanup();
    }
  }, [
    params,
    search,
    searchParams,
    markets,
    chainId,
    networkId,
    history,
    setTradeConfig,
    swapTokens,
    indexTokens,
    availableTokensOptions,
    latestTradeOptions,
    isSolana,
    tokensData,
  ]);

  useEffect(
    // the tradebox clears the pay input when it switches to Swap, so the amount waits for the switch
    function applyPendingSwapAmount() {
      const pending = pendingSwapAmountRef.current;

      if (!pending || currentTradeType !== TradeType.Swap || currentFromTokenAddress !== pending.fromTokenAddress) {
        return;
      }

      pendingSwapAmountRef.current = undefined;
      setFocusedInput("from");
      // the switch clears the input in this same commit, and the setter would skip a value equal to the stale one
      setFromTokenInputValue(() => pending.amount);
    },
    [currentFromTokenAddress, currentTradeType, searchParams, setFocusedInput, setFromTokenInputValue]
  );
}

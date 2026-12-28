import { getContract } from "config/contracts";
import { isDevelopment } from "config/env";
import { MarketsInfoData } from "domain/synthetics/markets";
import { DecreasePositionSwapType, OrderType, SwapPricingType } from "domain/synthetics/orders";
import { getIsPositionInfoLoaded } from "domain/synthetics/positions";
import {
  TradeMode,
  TradeType,
  getDecreasePositionAmounts,
  getIncreasePositionAmounts,
  getMarkPrice,
  getNextPositionValuesForDecreaseTrade,
  getNextPositionValuesForIncreaseTrade,
  getTriggerDecreaseOrderType,
} from "domain/synthetics/trade";
import { getAvailableTradeQuote, getIsLimitIncreasePriceInvalid } from "domain/synthetics/trade/utils/common";
import { getIsPositionLiquidatedBeforeTrigger } from "domain/synthetics/trade/utils/warnings";
import { EMPTY_ARRAY, EMPTY_OBJECT, getByKey } from "lib/objects";
import { getMarketsByChainId } from "sdk/configs/markets";
import { buildMarketsAdjacencyGraph } from "sdk/utils/swap/buildMarketsAdjacencyGraph";
import { createFindSwapPath, getSwapRoutingWrappedAddress } from "sdk/utils/swap/swapPath";
import {
  createMarketEdgeLiquidityGetter,
  getMarketAdjacencyGraph,
  getMaxLiquidityMarketSwapPathFromTokenSwapPaths,
  getTokenSwapPathsForTokenPair,
  getTokenSwapPathsForTokenPairPrebuilt,
} from "sdk/utils/swap/swapRouting";
import type { WithdrawnPool } from "sdk/utils/swap/types";
import { createTradeFlags, getLimitOrderTypeByTradeMode } from "sdk/utils/trade";
import { ExternalSwapQuote, ExternalSwapQuoteParams, FindSwapPath } from "sdk/utils/trade/types";

import {
  createSelector,
  createSelectorDeprecated,
  createSelectorFactory,
  PER_ORDER_SELECTOR_CACHE_SIZE,
} from "../utils";
import {
  selectChainId,
  selectClosedMarkets,
  selectSwapRouting,
  selectGasLimits,
  selectGasPrice,
  selectMarketsInfoData,
  makeSelectPositionConstants,
  selectPositionsInfoData,
  selectProDiscountFactor,
  selectFeeDiscountFactor,
  selectTokensData,
  selectUiFeeFactor,
  selectUserReferralInfo,
} from "./globalSelectors";
import {
  selectDebugSwapMarketsConfig,
  selectSavedAcceptablePriceImpactBuffer,
  selectIsSetAcceptablePriceImpactEnabled,
} from "./settingsSelectors";

type TokenTypeForSwapRoute = "collateralToken" | "indexToken";

const selectMarketEdgeLiquidityGetter = createSelector((q) => {
  const marketsInfoData = q(selectMarketsInfoData);
  if (!marketsInfoData) return undefined;
  return createMarketEdgeLiquidityGetter(marketsInfoData);
});

export const selectGasEstimationParams = createSelector((q) => {
  const gasLimits = q(selectGasLimits);
  if (!gasLimits) return undefined;

  const tokensData = q(selectTokensData);
  if (!tokensData) return undefined;

  const gasPrice = q(selectGasPrice);
  if (gasPrice === undefined) return undefined;

  return {
    gasLimits,
    tokensData,
    gasPrice,
  };
});

const ENABLE_DEBUG_SWAP_MARKETS_CONFIG = isDevelopment();

export const selectDisabledSwapMarkets = createSelector((q) => {
  const debugDisabledMarkets = ENABLE_DEBUG_SWAP_MARKETS_CONFIG
    ? q(selectDebugSwapMarketsConfig)?.disabledSwapMarkets
    : undefined;
  const closedMarketAddresses = Object.keys(q(selectClosedMarkets) ?? EMPTY_OBJECT);

  if (closedMarketAddresses.length === 0) {
    return debugDisabledMarkets;
  }

  return [...(debugDisabledMarkets ?? []), ...closedMarketAddresses];
});

export const selectMarketAdjacencyGraph = createSelector((q) => {
  const chainId = q(selectChainId);
  const swapRouting = q(selectSwapRouting);

  if (swapRouting) {
    return swapRouting.graph;
  }

  const disabledMarkets = q(selectDisabledSwapMarkets);

  if (!disabledMarkets?.length) {
    return getMarketAdjacencyGraph(chainId);
  }

  const strippedMarkets = Object.fromEntries(
    Object.entries(getMarketsByChainId(chainId)).filter(([marketAddress]) => !disabledMarkets.includes(marketAddress))
  );

  return buildMarketsAdjacencyGraph(strippedMarkets);
});

const makeSelectWrappedFromAddress = (fromTokenAddress: string | undefined) =>
  createSelector((q) => {
    const chainId = q(selectChainId);
    const swapRouting = q(selectSwapRouting);
    const wrappedFromAddress = getSwapRoutingWrappedAddress({
      chainId,
      address: fromTokenAddress,
      routing: swapRouting,
    });
    return wrappedFromAddress;
  });

const makeSelectWrappedToAddress = (toTokenAddress: string | undefined) => {
  return createSelector((q) => {
    const chainId = q(selectChainId);
    const swapRouting = q(selectSwapRouting);
    const wrappedToAddress = getSwapRoutingWrappedAddress({ chainId, address: toTokenAddress, routing: swapRouting });
    return wrappedToAddress;
  });
};

export const makeSelectMaxLiquidityPath = createSelectorFactory(
  (fromTokenAddress: string | undefined, toTokenAddress: string | undefined) => {
    const selectWrappedFromAddress = makeSelectWrappedFromAddress(fromTokenAddress);
    const selectWrappedToAddress = makeSelectWrappedToAddress(toTokenAddress);

    return createSelector((q) => {
      const chainId = q(selectChainId);
      let maxLiquidity = 0n;
      let maxLiquidityPath: string[] | undefined = undefined;
      const marketsInfoData = q(selectMarketsInfoData);
      const wrappedFromAddress = q(selectWrappedFromAddress);
      const wrappedToAddress = q(selectWrappedToAddress);
      const swapRouting = q(selectSwapRouting);
      const tokenSwapRoutes =
        wrappedFromAddress && wrappedToAddress
          ? swapRouting
            ? getTokenSwapPathsForTokenPair(swapRouting.tokenSwapPaths, wrappedFromAddress, wrappedToAddress)
            : getTokenSwapPathsForTokenPairPrebuilt(chainId, wrappedFromAddress, wrappedToAddress)
          : EMPTY_ARRAY;

      if (!marketsInfoData || !wrappedFromAddress || !wrappedToAddress) {
        return { maxLiquidity, maxLiquidityPath };
      }

      const marketAdjacencyGraph = q(selectMarketAdjacencyGraph);
      const marketEdgeLiquidityGetter = q(selectMarketEdgeLiquidityGetter);

      if (!marketEdgeLiquidityGetter) {
        return { maxLiquidity, maxLiquidityPath };
      }

      const maxLiquidityPathInfo = getMaxLiquidityMarketSwapPathFromTokenSwapPaths({
        graph: marketAdjacencyGraph,
        tokenSwapPaths: tokenSwapRoutes,
        tokenInAddress: wrappedFromAddress,
        tokenOutAddress: wrappedToAddress,
        getLiquidity: marketEdgeLiquidityGetter,
      });

      if (maxLiquidityPathInfo) {
        maxLiquidity = maxLiquidityPathInfo.liquidity;
        maxLiquidityPath = maxLiquidityPathInfo.path;
      }

      return { maxLiquidity, maxLiquidityPath };
    });
  }
);

const makeSelectCreateFindSwapPathByKey = createSelectorFactory(
  (
    fromTokenAddress: string | undefined,
    toTokenAddress: string | undefined,
    swapPricingType: SwapPricingType | undefined = SwapPricingType.Swap,
    manualPathKey?: string
  ) => {
    const manualPath: string[] | undefined = manualPathKey === undefined ? undefined : JSON.parse(manualPathKey);

    return createSelector((q) => {
      const chainId = q(selectChainId);
      const gasEstimationParams = q(selectGasEstimationParams);
      const disabledMarkets = q(selectDisabledSwapMarkets);
      const routing = q(selectSwapRouting);

      const _debugSwapMarketsConfig = ENABLE_DEBUG_SWAP_MARKETS_CONFIG ? q(selectDebugSwapMarketsConfig) : undefined;

      return (marketsInfoData: MarketsInfoData | undefined, withdrawnPool?: WithdrawnPool): FindSwapPath =>
        createFindSwapPath({
          chainId,
          fromTokenAddress,
          toTokenAddress,
          marketsInfoData,
          swapPricingType,
          disabledMarkets,
          manualPath: manualPath ?? _debugSwapMarketsConfig?.manualPath,
          gasEstimationParams,
          withdrawnPool,
          routing,
        });
    });
  },
  PER_ORDER_SELECTOR_CACHE_SIZE
);

const makeSelectFindSwapPathByKey = createSelectorFactory(
  (
    fromTokenAddress: string | undefined,
    toTokenAddress: string | undefined,
    swapPricingType: SwapPricingType | undefined = SwapPricingType.Swap,
    manualPathKey?: string
  ) =>
    createSelector((q) => {
      const createFindSwapPathForMarkets = q(
        makeSelectCreateFindSwapPathByKey(fromTokenAddress, toTokenAddress, swapPricingType, manualPathKey)
      );

      return createFindSwapPathForMarkets(q(selectMarketsInfoData));
    }),
  PER_ORDER_SELECTOR_CACHE_SIZE
);

export const makeSelectCreateFindSwapPath = (
  fromTokenAddress: string | undefined,
  toTokenAddress: string | undefined,
  swapPricingType?: SwapPricingType
) => makeSelectCreateFindSwapPathByKey(fromTokenAddress, toTokenAddress, swapPricingType);

export const makeSelectFindSwapPath = (
  fromTokenAddress: string | undefined,
  toTokenAddress: string | undefined,
  swapPricingType?: SwapPricingType,
  manualPath?: string[]
) =>
  makeSelectFindSwapPathByKey(
    fromTokenAddress,
    toTokenAddress,
    swapPricingType,
    manualPath === undefined ? undefined : JSON.stringify(manualPath)
  );

export const makeSelectIncreasePositionAmounts = ({
  collateralTokenAddress,
  fixedAcceptablePriceImpactBps,
  initialCollateralTokenAddress,
  initialCollateralAmount,
  leverage,
  marketAddress,
  positionKey,
  strategy,
  indexTokenAddress,
  indexTokenAmount,
  tradeMode,
  tradeType,
  triggerPrice,
  tokenTypeForSwapRoute,
  externalSwapQuote,
}: {
  initialCollateralTokenAddress: string | undefined;
  indexTokenAddress: string | undefined;
  positionKey: string | undefined;
  tradeMode: TradeMode;
  tradeType: TradeType;
  collateralTokenAddress: string | undefined;
  marketAddress: string | undefined;
  initialCollateralAmount: bigint;
  indexTokenAmount: bigint | undefined;
  leverage: bigint | undefined;
  triggerPrice: bigint | undefined;
  fixedAcceptablePriceImpactBps: bigint | undefined;
  strategy: "leverageByCollateral" | "leverageBySize" | "independent";
  tokenTypeForSwapRoute: TokenTypeForSwapRoute;
  isExpressTxn: boolean;
  externalSwapQuote: ExternalSwapQuote | undefined;
}) => {
  const selectFindSwapPath = makeSelectFindSwapPath(
    initialCollateralTokenAddress,
    tokenTypeForSwapRoute === "indexToken" ? indexTokenAddress : collateralTokenAddress
  );
  return createSelector((q) => {
    const marketsInfoData = q(selectMarketsInfoData);
    const indexToken = q((state) => getByKey(selectTokensData(state), indexTokenAddress));
    const initialCollateralToken = q((state) => getByKey(selectTokensData(state), initialCollateralTokenAddress));
    const collateralToken = q((state) => getByKey(selectTokensData(state), collateralTokenAddress));
    const marketInfo = getByKey(marketsInfoData, marketAddress);
    const existingPosition = q((state) => getByKey(selectPositionsInfoData(state), positionKey));

    const acceptablePriceImpactBuffer = q(selectSavedAcceptablePriceImpactBuffer);
    const isSetAcceptablePriceImpactEnabled = q(selectIsSetAcceptablePriceImpactEnabled);
    const findSwapPath = q(selectFindSwapPath);
    const userReferralInfo = q(selectUserReferralInfo);
    const uiFeeFactor = q(selectUiFeeFactor);
    const externalSwapQuoteParams = q(selectExternalSwapQuoteParams);
    const chainId = q(selectChainId);
    const tradeFlags = createTradeFlags(tradeType, tradeMode);
    const debugSwapMarketsConfig = ENABLE_DEBUG_SWAP_MARKETS_CONFIG ? q(selectDebugSwapMarketsConfig) : undefined;

    const limitOrderType = getLimitOrderTypeByTradeMode(tradeMode);

    if (
      indexTokenAmount === undefined ||
      !tradeFlags.isIncrease ||
      !indexToken ||
      !initialCollateralToken ||
      !collateralToken ||
      !marketInfo
    ) {
      return undefined;
    }

    // An invalid Solana limit must not turn a trigger-priced route failure into a zero-size input backfill.
    if (
      marketInfo.tradeMath === "gmsol" &&
      tradeMode === TradeMode.Limit &&
      getIsLimitIncreasePriceInvalid({
        isLong: tradeFlags.isLong,
        triggerPrice,
        markPrice: getMarkPrice({ prices: indexToken.prices, isIncrease: true, isLong: tradeFlags.isLong }),
      })
    ) {
      return undefined;
    }

    const position = getIsPositionLiquidatedBeforeTrigger({
      liqPrice: existingPosition?.liquidationPrice,
      triggerPrice: tradeFlags.isLimit ? triggerPrice : undefined,
      isLong: tradeFlags.isLong,
    })
      ? undefined
      : existingPosition;

    return getAvailableTradeQuote(marketInfo.tradeMath, () =>
      getIncreasePositionAmounts({
        position,
        marketInfo,
        indexToken,
        initialCollateralToken,
        collateralToken,
        isLong: tradeFlags.isLong,
        initialCollateralAmount,
        indexTokenAmount,
        leverage,
        triggerPrice: tradeFlags.isLimit ? triggerPrice : undefined,
        limitOrderType,
        fixedAcceptablePriceImpactBps,
        acceptablePriceImpactBuffer,
        externalSwapQuote,
        findSwapPath,
        userReferralInfo,
        proDiscountFactor: q(selectProDiscountFactor),
        feeDiscountFactor: q(selectFeeDiscountFactor),
        uiFeeFactor,
        strategy,
        marketsInfoData,
        chainId,
        externalSwapQuoteParams,
        isSetAcceptablePriceImpactEnabled,
        disabledMarkets: q(selectDisabledSwapMarkets),
        manualPath: debugSwapMarketsConfig?.manualPath,
      })
    );
  });
};

export const makeSelectDecreasePositionAmounts = createSelectorFactory(
  ({
    collateralTokenAddress,
    marketAddress,
    positionKey,
    tradeMode,
    tradeType,
    triggerPrice,
    closeSizeUsd,
    keepLeverage,
    fixedAcceptablePriceImpactBps,
    receiveTokenAddress,
    forceDecreaseSwapType,
  }: {
    positionKey: string | undefined;
    tradeMode: TradeMode;
    tradeType: TradeType;
    collateralTokenAddress: string | undefined;
    marketAddress: string | undefined;
    triggerPrice: bigint | undefined;
    closeSizeUsd: bigint | undefined;
    fixedAcceptablePriceImpactBps: bigint | undefined;
    keepLeverage: boolean | undefined;
    receiveTokenAddress: string | undefined;
    forceDecreaseSwapType?: DecreasePositionSwapType;
  }) =>
    createSelectorDeprecated(
      [
        selectPositionsInfoData,
        selectTokensData,
        selectMarketsInfoData,
        makeSelectPositionConstants(marketAddress),
        selectSavedAcceptablePriceImpactBuffer,
        selectIsSetAcceptablePriceImpactEnabled,
        selectUserReferralInfo,
        selectUiFeeFactor,
        selectProDiscountFactor,
        selectFeeDiscountFactor,
      ],
      (
        positionsInfoData,
        tokensData,
        marketsInfoData,
        { minCollateralUsd, minPositionSizeUsd },
        savedAcceptablePriceImpactBuffer,
        isSetAcceptablePriceImpactEnabled,
        userReferralInfo,
        uiFeeFactor,
        proDiscountFactor,
        feeDiscountFactor
      ) => {
        const position = positionKey ? getByKey(positionsInfoData, positionKey) : undefined;
        const tradeFlags = createTradeFlags(tradeType, tradeMode);

        let markPrice = position?.markPrice;
        if (markPrice === undefined) {
          const market = getByKey(marketsInfoData, marketAddress);
          if (market) {
            markPrice = getMarkPrice({
              prices: market.indexToken.prices,
              isIncrease: false,
              isLong: tradeFlags.isLong,
            });
          }
        }

        let triggerOrderType: OrderType | undefined =
          markPrice === undefined || tradeMode !== TradeMode.Trigger
            ? undefined
            : getTriggerDecreaseOrderType({
                isLong: tradeFlags.isLong,
                markPrice: markPrice,
                triggerPrice: triggerPrice ?? 0n,
              });

        const collateralToken = collateralTokenAddress ? getByKey(tokensData, collateralTokenAddress) : undefined;
        const marketInfo = marketAddress ? getByKey(marketsInfoData, marketAddress) : undefined;
        const receiveToken = collateralTokenAddress ? getByKey(tokensData, receiveTokenAddress) : undefined;

        if (
          closeSizeUsd === undefined ||
          !marketInfo ||
          !collateralToken ||
          minCollateralUsd === undefined ||
          minPositionSizeUsd === undefined ||
          (position && !getIsPositionInfoLoaded(position))
        ) {
          return undefined;
        }

        return getAvailableTradeQuote(marketInfo.tradeMath, () =>
          getDecreasePositionAmounts({
            marketInfo,
            collateralToken,
            isLong: tradeFlags.isLong,
            position,
            closeSizeUsd,
            keepLeverage: marketInfo.tradeMath === "gmsol" && tradeFlags.isTrigger ? false : keepLeverage!,
            triggerPrice,
            fixedAcceptablePriceImpactBps,
            acceptablePriceImpactBuffer: savedAcceptablePriceImpactBuffer,
            userReferralInfo,
            proDiscountFactor,
            feeDiscountFactor,
            minCollateralUsd,
            minPositionSizeUsd,
            uiFeeFactor,
            receiveToken,
            triggerOrderType,
            isSetAcceptablePriceImpactEnabled,
            forceDecreaseSwapType,
            isTwap: tradeFlags.isTwap,
          })
        );
      }
    )
);

export const makeSelectNextPositionValuesForIncrease = createSelectorFactory(
  ({
    collateralTokenAddress,
    fixedAcceptablePriceImpactBps,
    initialCollateralTokenAddress,
    initialCollateralAmount,
    leverage,
    marketAddress,
    positionKey,
    increaseStrategy,
    indexTokenAddress,
    indexTokenAmount,
    tradeMode,
    tradeType,
    triggerPrice,
    tokenTypeForSwapRoute,
    isPnlInLeverage,
    isExpressTxn,
    externalSwapQuote,
  }: {
    initialCollateralTokenAddress: string | undefined;
    indexTokenAddress: string | undefined;
    positionKey: string | undefined;
    tradeMode: TradeMode;
    tradeType: TradeType;
    collateralTokenAddress: string | undefined;
    marketAddress: string | undefined;
    initialCollateralAmount: bigint;
    indexTokenAmount: bigint | undefined;
    leverage: bigint | undefined;
    triggerPrice: bigint | undefined;
    fixedAcceptablePriceImpactBps: bigint | undefined;
    increaseStrategy: "leverageByCollateral" | "leverageBySize" | "independent";
    tokenTypeForSwapRoute: TokenTypeForSwapRoute;
    isPnlInLeverage: boolean;
    isExpressTxn: boolean;
    externalSwapQuote: ExternalSwapQuote | undefined;
  }) => {
    return createSelectorDeprecated(
      [
        makeSelectPositionConstants(marketAddress),
        selectMarketsInfoData,
        selectTokensData,
        makeSelectIncreasePositionAmounts({
          collateralTokenAddress,
          fixedAcceptablePriceImpactBps,
          initialCollateralTokenAddress,
          initialCollateralAmount,
          leverage,
          marketAddress,
          positionKey,
          strategy: increaseStrategy,
          indexTokenAddress,
          indexTokenAmount,
          tradeMode,
          tradeType,
          triggerPrice,
          tokenTypeForSwapRoute,
          isExpressTxn,
          externalSwapQuote,
        }),
        selectPositionsInfoData,
        selectUserReferralInfo,
        selectProDiscountFactor,
        selectFeeDiscountFactor,
      ],
      (
        { minCollateralUsd },
        marketsInfoData,
        tokensData,
        increaseAmounts,
        positionsInfoData,
        userReferralInfo,
        proDiscountFactor,
        feeDiscountFactor
      ) => {
        const tradeFlags = createTradeFlags(tradeType, tradeMode);
        const marketInfo = getByKey(marketsInfoData, marketAddress);
        const collateralToken = collateralTokenAddress ? getByKey(tokensData, collateralTokenAddress) : undefined;
        const existingPosition = positionKey ? getByKey(positionsInfoData, positionKey) : undefined;
        const position = getIsPositionLiquidatedBeforeTrigger({
          liqPrice: existingPosition?.liquidationPrice,
          triggerPrice: tradeFlags.isLimit ? triggerPrice : undefined,
          isLong: tradeFlags.isLong,
        })
          ? undefined
          : existingPosition;

        if (!tradeFlags.isPosition || minCollateralUsd === undefined || !marketInfo || !collateralToken) {
          return undefined;
        }

        if (tradeFlags.isIncrease && increaseAmounts?.acceptablePrice !== undefined && initialCollateralAmount > 0) {
          return getNextPositionValuesForIncreaseTrade({
            marketInfo,
            collateralToken,
            existingPosition: position,
            isLong: tradeFlags.isLong,
            collateralDeltaUsd: increaseAmounts.collateralDeltaUsd,
            collateralDeltaAmount: increaseAmounts.collateralDeltaAmount,
            sizeDeltaUsd: increaseAmounts.sizeDeltaUsd,
            sizeDeltaInTokens: increaseAmounts.sizeDeltaInTokens,
            positionPriceImpactDeltaUsd: increaseAmounts.positionPriceImpactDeltaUsd,
            indexPrice: increaseAmounts.indexPrice,
            showPnlInLeverage: isPnlInLeverage,
            minCollateralUsd,
            userReferralInfo,
            collateralPrice: increaseAmounts.collateralPrice,
            proDiscountFactor,
            feeDiscountFactor,
          });
        }
      }
    );
  }
);

export const makeSelectNextPositionValuesForDecrease = createSelectorFactory(
  ({
    closeSizeUsd,
    collateralTokenAddress,
    fixedAcceptablePriceImpactBps,
    keepLeverage,
    marketAddress,
    positionKey,
    tradeMode,
    tradeType,
    triggerPrice,
    isPnlInLeverage,
    receiveTokenAddress,
  }: {
    closeSizeUsd: bigint | undefined;
    collateralTokenAddress: string | undefined;
    fixedAcceptablePriceImpactBps: bigint | undefined;
    keepLeverage: boolean | undefined;
    marketAddress: string | undefined;
    positionKey: string | undefined;
    tradeMode: TradeMode;
    tradeType: TradeType;
    triggerPrice: bigint | undefined;
    isPnlInLeverage: boolean;
    receiveTokenAddress: string | undefined;
  }) =>
    createSelector((q) => {
      const { minCollateralUsd } = q(makeSelectPositionConstants(marketAddress));
      const marketsInfoData = q(selectMarketsInfoData);
      const tokensData = q(selectTokensData);
      const decreaseAmounts = q(
        makeSelectDecreasePositionAmounts({
          closeSizeUsd,
          collateralTokenAddress,
          fixedAcceptablePriceImpactBps,
          keepLeverage,
          marketAddress,
          positionKey,
          tradeMode,
          tradeType,
          triggerPrice,
          receiveTokenAddress,
        })
      );
      const positionsInfoData = q(selectPositionsInfoData);
      const userReferralInfo = q(selectUserReferralInfo);

      const tradeFlags = createTradeFlags(tradeType, tradeMode);
      const marketInfo = getByKey(marketsInfoData, marketAddress);
      const collateralToken = collateralTokenAddress ? getByKey(tokensData, collateralTokenAddress) : undefined;
      const position = positionKey ? getByKey(positionsInfoData, positionKey) : undefined;

      if (!tradeFlags.isPosition || minCollateralUsd === undefined || !marketInfo || !collateralToken) {
        return undefined;
      }

      if (closeSizeUsd === undefined)
        throw new Error("makeSelectNextPositionValuesForDecrease: closeSizeUsd is undefined");

      if (decreaseAmounts?.acceptablePrice !== undefined && closeSizeUsd > 0) {
        return getNextPositionValuesForDecreaseTrade({
          existingPosition: position,
          marketInfo,
          collateralToken,
          sizeDeltaUsd: decreaseAmounts.sizeDeltaUsd,
          sizeDeltaInTokens: decreaseAmounts.sizeDeltaInTokens,
          estimatedPnl: decreaseAmounts.estimatedPnl,
          realizedPnl: decreaseAmounts.realizedPnl,
          collateralDeltaUsd: decreaseAmounts.collateralDeltaUsd,
          collateralDeltaAmount: decreaseAmounts.collateralDeltaAmount,
          payedRemainingCollateralUsd: decreaseAmounts.payedRemainingCollateralUsd,
          payedRemainingCollateralAmount: decreaseAmounts.payedRemainingCollateralAmount,
          proportionalPendingImpactDeltaUsd: decreaseAmounts.proportionalPendingImpactDeltaUsd,
          showPnlInLeverage: isPnlInLeverage,
          isLong: tradeFlags.isLong,
          minCollateralUsd,
          userReferralInfo,
          proDiscountFactor: q(selectProDiscountFactor),
          feeDiscountFactor: q(selectFeeDiscountFactor),
          priceImpactDiffUsd: decreaseAmounts.priceImpactDiffUsd,
          collateralPrice: decreaseAmounts.collateralPrice,
        });
      }
    })
);

export const selectExternalSwapQuoteParams = createSelector((q): ExternalSwapQuoteParams | undefined => {
  // With its own routing (Solana) there is no aggregator, and the external branch of the swap helpers
  // would build a path finder from the prebuilt EVM routes of globals.chainId.
  if (q(selectSwapRouting)) return undefined;

  const chainId = q(selectChainId);
  const tokensData = q(selectTokensData);
  const gasPrice = q(selectGasPrice);

  return {
    chainId,
    gasPrice,
    tokensData,
    receiverAddress: getContract(chainId, "OrderVault"),
  };
});

import { i18n } from "@lingui/core";
import { t } from "@lingui/macro";

import { getIsUsdgToken } from "config/usdgPools";
import { isBoundaryAcceptablePrice } from "domain/prices";
import { getMarketFullName, getMarketIndexName, getMarketPoolName } from "domain/synthetics/markets";
import {
  DecreasePositionSwapType,
  OrderType,
  isDecreaseOrderType,
  isIncreaseOrderType,
  isLiquidationOrderType,
  isTriggerDecreaseOrderType,
} from "domain/synthetics/orders";
import { isMarginDepositOrder } from "domain/synthetics/orders/marginDeposit";
import { convertToTokenAmount, convertToUsd, parseContractPrice, type TokenData } from "domain/synthetics/tokens";
import { getShouldUseMaxPrice } from "domain/synthetics/trade";
import { getSwapLegId, type LifecycleSwapLeg } from "domain/synthetics/tradeHistory/useLifecycleSettlement";
import { isFullPositionCloseSizeDeltaUsd } from "domain/tpsl/utils";
import { tryDecodeCustomError } from "lib/errors";
import {
  BN_NEGATIVE_ONE,
  BN_ONE,
  PRECISION,
  applyFactor,
  calculateDisplayDecimals,
  formatDeltaUsd,
  formatDeltaUsdParts,
  formatPriceImpactBps,
  formatTokenAmount,
  formatTokenAmountWithUsdParts,
  formatUsd,
  formatUsdParts,
  joinNumberParts,
  NumberPart,
  numberParts,
  roundsToZero,
} from "lib/numbers";
import { bigMath } from "sdk/utils/bigmath";
import { PositionTradeAction, TradeActionType, USER_INITIATED_CANCEL } from "sdk/utils/tradeHistory/types";

import {
  FormattedText,
  INEQUALITY_GT,
  INEQUALITY_LT,
  Line,
  MakeOptional,
  RowDetails,
  TooltipString,
  formatTradeActionTimestamp,
  formatTradeActionTimestampUTC,
  getErrorTooltipTitle,
  infoRow,
  lines,
  numberToState,
  numericText,
} from "./shared";
import { actionTextMap, expiredActionTextMap, getActionTitle } from "../../keys";

export const formatPositionMessage = (
  tradeAction: PositionTradeAction,
  minCollateralUsd: bigint,
  relativeTimestamp = true,
  priceSource: "order" | "execution" = "order"
): RowDetails => {
  const collateralToken = getMarginDeltaCollateralToken(tradeAction);
  const isV22Action = tradeAction.srcChainId !== undefined;

  let sizeDeltaUsd = tradeAction.sizeDeltaUsd;

  if (
    tradeAction.twapParams &&
    (tradeAction.eventName === TradeActionType.OrderCreated || tradeAction.eventName === TradeActionType.OrderCancelled)
  ) {
    sizeDeltaUsd = tradeAction.sizeDeltaUsd * BigInt(tradeAction.twapParams.numberOfParts);
  }

  const collateralDeltaAmount = tradeAction.initialCollateralDeltaAmount;
  const marketPriceDecimals = calculateDisplayDecimals(
    tradeAction.indexToken.prices.minPrice,
    undefined,
    tradeAction.indexToken.visualMultiplier
  );

  const ot = tradeAction.orderType;
  const ev = tradeAction.eventName;

  const isIncrease = isIncreaseOrderType(tradeAction.orderType);
  const isLong = tradeAction.isLong;
  const longShortText = isLong ? t`Long` : t`Short`;
  const indexTokenSymbol = tradeAction.indexToken.symbol;

  //          | long | short
  // increase |  <   |  >
  // decrease |  >   |  <
  let acceptablePriceInequality: string;
  if (isIncrease && isLong) {
    acceptablePriceInequality = INEQUALITY_LT;
  } else if (isIncrease && !isLong) {
    acceptablePriceInequality = INEQUALITY_GT;
  } else if (!isIncrease && isLong) {
    acceptablePriceInequality = INEQUALITY_GT;
  } else {
    acceptablePriceInequality = INEQUALITY_LT;
  }

  //         | long | short
  // limit   |  <   |  >
  // stop    |  >   |  <
  // tp      |  >   |  <
  // sl      |  <   |  >
  let triggerPriceInequality = "";
  if (ot === OrderType.LimitIncrease && isLong) {
    triggerPriceInequality = INEQUALITY_LT;
  } else if (ot === OrderType.LimitIncrease && !isLong) {
    triggerPriceInequality = INEQUALITY_GT;
  } else if (ot === OrderType.StopIncrease && isLong) {
    triggerPriceInequality = INEQUALITY_GT;
  } else if (ot === OrderType.StopIncrease && !isLong) {
    triggerPriceInequality = INEQUALITY_LT;
  } else if (ot === OrderType.LimitDecrease && isLong) {
    triggerPriceInequality = INEQUALITY_GT;
  } else if (ot === OrderType.LimitDecrease && !isLong) {
    triggerPriceInequality = INEQUALITY_LT;
  } else if (ot === OrderType.StopLossDecrease && isLong) {
    triggerPriceInequality = INEQUALITY_LT;
  } else if (ot === OrderType.StopLossDecrease && !isLong) {
    triggerPriceInequality = INEQUALITY_GT;
  }

  const isFullClose = isTriggerDecreaseOrderType(ot) && isFullPositionCloseSizeDeltaUsd(sizeDeltaUsd);

  const isMarginDeposit = isMarginDepositOrder({
    orderType: ot,
    sizeDeltaUsd,
    initialCollateralDeltaAmount: collateralDeltaAmount,
    isTwap: Boolean(tradeAction.twapParams),
  });

  const sizeDeltaText: FormattedText = isFullClose
    ? t`Full position close`
    : formatUsdParts(sizeDeltaUsd * (isIncrease ? BN_ONE : BN_NEGATIVE_ONE), {
        displayPlus: true,
      })!;

  const indexName = getMarketIndexName({
    indexToken: tradeAction.indexToken,
    isSpotOnly: tradeAction.marketInfo.isSpotOnly,
  });
  const poolName = getMarketPoolName({
    longToken: tradeAction.marketInfo.longToken,
    shortToken: tradeAction.marketInfo.shortToken,
  });

  const fullMarket = getMarketFullName({
    indexToken: tradeAction.indexToken,
    longToken: tradeAction.marketInfo.longToken,
    shortToken: tradeAction.marketInfo.shortToken,
    isSpotOnly: tradeAction.marketInfo.isSpotOnly,
  });

  const marketPrice = getTokenPriceByTradeAction(tradeAction);
  const marketPriceParts = formatUsdParts(marketPrice, {
    displayDecimals: marketPriceDecimals,
    visualMultiplier: tradeAction.indexToken.visualMultiplier,
  });
  const formattedMarketPrice = marketPriceParts && joinNumberParts(marketPriceParts);

  const acceptablePriceParts = formatUsdParts(tradeAction.acceptablePrice, {
    displayDecimals: marketPriceDecimals,
    visualMultiplier: tradeAction.indexToken.visualMultiplier,
  })!;
  const formattedAcceptablePrice = joinNumberParts(acceptablePriceParts);
  const acceptablePriceDisplay = numberParts(acceptablePriceInequality, acceptablePriceParts);
  const triggerPriceParts = formatUsdParts(tradeAction.triggerPrice, {
    displayDecimals: marketPriceDecimals,
    visualMultiplier: tradeAction.indexToken.visualMultiplier,
  });
  const formattedTriggerPrice = triggerPriceParts && joinNumberParts(triggerPriceParts);
  const triggerPriceDisplay = numberParts(triggerPriceInequality, triggerPriceParts);

  const action = getActionTitle(
    tradeAction.orderType,
    tradeAction.eventName,
    Boolean(tradeAction.twapParams),
    tradeAction.reason
  );
  const timestamp = formatTradeActionTimestamp(tradeAction.timestamp, relativeTimestamp);
  const timestampUTC = formatTradeActionTimestampUTC(tradeAction.timestamp);

  const market = `${longShortText} ${indexName}`;

  const formattedCollateralDelta = formatTokenAmount(
    collateralDeltaAmount,
    collateralToken.decimals,
    collateralToken.symbol,
    {
      useCommas: true,
      displayDecimals: calculateDisplayDecimals(
        collateralDeltaAmount,
        collateralToken.decimals,
        undefined,
        collateralToken.isStable
      ),
      isStable: collateralToken.isStable,
    }
  );

  const formattedExecutionPrice = formatUsd(tradeAction.executionPrice, {
    displayDecimals: marketPriceDecimals,
    visualMultiplier: tradeAction.indexToken.visualMultiplier,
  });

  const priceImpactLines = getPriceImpactLines(tradeAction);
  const sizeComment = getSizeComment(tradeAction);

  let displayedPriceImpact: string | undefined = undefined;
  if (isIncreaseOrderType(ot) && !isV22Action) {
    displayedPriceImpact = formatDeltaUsd(tradeAction.priceImpactUsd);
  } else if (isDecreaseOrderType(ot) && isV22Action && tradeAction.totalImpactUsd !== undefined) {
    displayedPriceImpact = formatDeltaUsd(tradeAction.totalImpactUsd);
  }

  let result: MakeOptional<RowDetails, "action" | "market" | "timestamp" | "timestampUTC" | "price" | "size"> = {
    priceComment: null,
  };

  const getCancelledMarketOrderResult = (
    collateralActionKey: "Deposit-OrderCancelled" | "Withdraw-OrderCancelled"
  ): typeof result => {
    const isExpired = tradeAction.reason === USER_INITIATED_CANCEL;
    const customAction =
      sizeDeltaUsd > 0
        ? action
        : i18n._(isExpired ? expiredActionTextMap[collateralActionKey]! : actionTextMap[collateralActionKey]!);
    const customSize = sizeDeltaUsd > 0 ? sizeDeltaText : formattedCollateralDelta;
    const error = tradeAction.reasonBytes ? tryDecodeCustomError(tradeAction.reasonBytes) ?? undefined : undefined;
    const hasMarkPrice = marketPrice !== undefined;

    const priceComment = lines(
      hasMarkPrice ? t`Mark price for the order` : t`Acceptable price for the order`,
      hasMarkPrice || error?.args?.price !== undefined ? "" : undefined,
      hasMarkPrice ? infoRow(t`Order acceptable price`, numericText(acceptablePriceDisplay)) : undefined,
      error?.args?.price !== undefined
        ? infoRow(
            t`Order execution price`,
            numericText(
              formatUsdParts(parseContractPrice(error.args.price, tradeAction.indexToken.decimals), {
                displayDecimals: marketPriceDecimals,
                visualMultiplier: tradeAction.indexToken.visualMultiplier,
              })
            )
          )
        : undefined
    );

    return {
      action: customAction,
      actionComment: isExpired
        ? lines({
            text: t`Order expired before it could be executed`,
            state: "muted",
          })
        : error &&
          lines({
            text: getErrorTooltipTitle(error.name, true, error.args),
            state: "error",
          }),
      size: customSize,
      priceComment,
      acceptablePrice: acceptablePriceInequality + formattedAcceptablePrice,
      isActionError: !isExpired,
      ...(hasMarkPrice ? {} : { price: acceptablePriceDisplay }),
    };
  };

  //#region MarketIncrease
  if (ot === OrderType.MarketIncrease && ev === TradeActionType.OrderCreated) {
    const customAction = sizeDeltaUsd > 0 ? action : i18n._(actionTextMap["Deposit-OrderCreated"]!);
    const customSize = sizeDeltaUsd > 0 ? sizeDeltaText : formattedCollateralDelta;
    const customPrice = acceptablePriceInequality + formattedAcceptablePrice;
    const priceComment = lines(t`Acceptable price for the order`);

    result = {
      action: customAction,
      size: customSize,
      price: acceptablePriceDisplay,
      priceComment,
      acceptablePrice: customPrice,
    };
  } else if (ot === OrderType.MarketIncrease && ev === TradeActionType.OrderExecuted) {
    const customAction = sizeDeltaUsd > 0 ? action : i18n._(actionTextMap["Deposit-OrderExecuted"]!);
    const customSize = sizeDeltaUsd > 0 ? sizeDeltaText : formattedCollateralDelta;

    const priceComment =
      sizeDeltaUsd > 0 && priceImpactLines.length > 0
        ? lines(t`Mark price for the order`, "", ...priceImpactLines)
        : lines(t`Mark price for the order`);

    result = {
      action: customAction,
      size: customSize,
      priceComment: priceComment,
      acceptablePrice: acceptablePriceInequality + formattedAcceptablePrice,
    };
  } else if (ot === OrderType.MarketIncrease && ev === TradeActionType.OrderCancelled) {
    result = getCancelledMarketOrderResult("Deposit-OrderCancelled");
    //#endregion MarketIncrease
    //#region Twap
  } else if (tradeAction.twapParams) {
    if (ev === TradeActionType.OrderExecuted) {
      result = {
        priceComment: lines(
          t`Mark price for the order`,
          "",
          infoRow(t`Order trigger price`, t`N/A`),
          ...priceImpactLines
        ),
        acceptablePrice: t`N/A`,
      };
    } else {
      const error = tradeAction.reasonBytes ? tryDecodeCustomError(tradeAction.reasonBytes) ?? undefined : undefined;
      const errorComment = error
        ? lines({
            text: getErrorTooltipTitle(error.name, false, error.args),
            state: "error",
          })
        : undefined;

      const errorActionComment =
        ev === TradeActionType.OrderFrozen || ev === TradeActionType.OrderCancelled ? errorComment : undefined;
      result = {
        price: t`N/A`, // ----
        priceComment: null,
        actionComment: errorActionComment,
        isActionError: Boolean(errorActionComment),
      };
    }
    //#endregion Twap
    //#region MarginDeposit
  } else if (
    isMarginDeposit &&
    (ev === TradeActionType.OrderCreated ||
      ev === TradeActionType.OrderUpdated ||
      ev === TradeActionType.OrderCancelled)
  ) {
    const customPrice = triggerPriceInequality + formattedTriggerPrice;
    const isAcceptablePriceUseful = !isBoundaryAcceptablePrice(tradeAction.acceptablePrice);

    result = {
      action: i18n._(actionTextMap[`MarginDeposit-${ev}`]!),
      size: formattedCollateralDelta,
      price: triggerPriceDisplay,
      priceComment: lines(t`Trigger price for the order`),
      triggerPrice: customPrice,
      acceptablePrice: isAcceptablePriceUseful ? acceptablePriceInequality + formattedAcceptablePrice : undefined,
    };
  } else if (isMarginDeposit && ev === TradeActionType.OrderExecuted) {
    const isAcceptablePriceUseful = !isBoundaryAcceptablePrice(tradeAction.acceptablePrice);

    result = {
      action: i18n._(actionTextMap["MarginDeposit-OrderExecuted"]!),
      size: formattedCollateralDelta,
      priceComment: lines(
        t`Mark price for the order`,
        "",
        infoRow(t`Order trigger price`, numericText(triggerPriceDisplay)),
        ...priceImpactLines
      ),
      triggerPrice: triggerPriceInequality + formattedTriggerPrice,
      acceptablePrice: isAcceptablePriceUseful ? acceptablePriceInequality + formattedAcceptablePrice : undefined,
    };
  } else if (isMarginDeposit && ev === TradeActionType.OrderFrozen) {
    const error = tradeAction.reasonBytes ? tryDecodeCustomError(tradeAction.reasonBytes) ?? undefined : undefined;
    const isAcceptablePriceUseful = !isBoundaryAcceptablePrice(tradeAction.acceptablePrice);
    const customPrice = triggerPriceInequality + formattedTriggerPrice;

    result = {
      action: i18n._(actionTextMap["MarginDeposit-OrderFrozen"]!),
      size: formattedCollateralDelta,
      actionComment:
        error &&
        lines({
          text: getErrorTooltipTitle(error.name, false, error.args),
          state: "error",
        }),
      price: triggerPriceDisplay,
      priceComment: lines(
        t`Trigger price for the order`,
        error?.args?.price !== undefined ? "" : undefined,
        error?.args?.price !== undefined
          ? infoRow(
              t`Order execution price`,
              numericText(
                formatUsdParts(parseContractPrice(error.args.price, tradeAction.indexToken.decimals), {
                  displayDecimals: marketPriceDecimals,
                  visualMultiplier: tradeAction.indexToken.visualMultiplier,
                })
              )
            )
          : undefined
      ),
      triggerPrice: customPrice,
      acceptablePrice: isAcceptablePriceUseful ? acceptablePriceInequality + formattedAcceptablePrice : undefined,
      isActionError: true,
    };
    //#endregion MarginDeposit
    //#region LimitIncrease and StopIncrease
  } else if (
    ((ot === OrderType.LimitIncrease || ot === OrderType.StopIncrease) && ev === TradeActionType.OrderCreated) ||
    ((ot === OrderType.LimitIncrease || ot === OrderType.StopIncrease) && ev === TradeActionType.OrderUpdated) ||
    ((ot === OrderType.LimitIncrease || ot === OrderType.StopIncrease) && ev === TradeActionType.OrderCancelled)
  ) {
    const customPrice = triggerPriceInequality + formattedTriggerPrice;

    const isAcceptablePriceUseful = !isBoundaryAcceptablePrice(tradeAction.acceptablePrice);

    result = {
      price: triggerPriceDisplay,
      priceComment: lines(t`Trigger price for the order`),
      triggerPrice: customPrice,
      acceptablePrice: isAcceptablePriceUseful ? acceptablePriceInequality + formattedAcceptablePrice : undefined,
    };
  } else if (
    (ot === OrderType.LimitIncrease && ev === TradeActionType.OrderExecuted) ||
    (ot === OrderType.StopIncrease && ev === TradeActionType.OrderExecuted)
  ) {
    const isAcceptablePriceUseful = !isBoundaryAcceptablePrice(tradeAction.acceptablePrice);

    result = {
      priceComment: lines(
        t`Mark price for the order`,
        "",
        infoRow(t`Order trigger price`, numericText(triggerPriceDisplay)),
        ...priceImpactLines
      ),
      acceptablePrice: isAcceptablePriceUseful ? acceptablePriceInequality + formattedAcceptablePrice : undefined,
    };
  } else if (
    (ot === OrderType.LimitIncrease && ev === TradeActionType.OrderFrozen) ||
    (ot === OrderType.StopIncrease && ev === TradeActionType.OrderFrozen)
  ) {
    let error = tradeAction.reasonBytes ? tryDecodeCustomError(tradeAction.reasonBytes) ?? undefined : undefined;
    const isAcceptablePriceUseful = !isBoundaryAcceptablePrice(tradeAction.acceptablePrice);

    result = {
      actionComment:
        error &&
        lines({
          text: getErrorTooltipTitle(error.name, false, error.args),
          state: "error",
        }),
      priceComment: lines(
        t`Mark price for the order`,
        "",
        infoRow(t`Order trigger price`, numericText(triggerPriceDisplay)),
        isAcceptablePriceUseful ? infoRow(t`Order acceptable price`, numericText(acceptablePriceDisplay)) : undefined,
        error?.args?.price !== undefined
          ? infoRow(
              t`Order execution price`,
              numericText(
                formatUsdParts(parseContractPrice(error.args.price, tradeAction.indexToken.decimals), {
                  displayDecimals: marketPriceDecimals,
                  visualMultiplier: tradeAction.indexToken.visualMultiplier,
                })
              )
            )
          : undefined
      ),
      acceptablePrice: isAcceptablePriceUseful ? acceptablePriceInequality + formattedAcceptablePrice : undefined,
      isActionError: true,
    };
    //#endregion LimitIncrease and StopIncrease
    //#region MarketDecrease
  } else if (ot === OrderType.MarketDecrease && ev === TradeActionType.OrderCreated) {
    const customAction = sizeDeltaUsd > 0 ? action : i18n._(actionTextMap["Withdraw-OrderCreated"]!);
    const customSize = sizeDeltaUsd > 0 ? sizeDeltaText : formattedCollateralDelta;
    const priceComment = lines(t`Acceptable price for the order`);

    result = {
      action: customAction,
      size: customSize,
      price: acceptablePriceDisplay,
      priceComment,
      acceptablePrice: acceptablePriceInequality + formattedAcceptablePrice,
    };
  } else if (ot === OrderType.MarketDecrease && ev === TradeActionType.OrderCancelled) {
    result = getCancelledMarketOrderResult("Withdraw-OrderCancelled");
  } else if (ot === OrderType.MarketDecrease && ev === TradeActionType.OrderExecuted) {
    const customAction = tradeAction.isAutoDeleveraging
      ? t`Auto-Deleveraging`
      : sizeDeltaUsd > 0
        ? action
        : i18n._(actionTextMap["Withdraw-OrderExecuted"]!);
    const customSize = sizeDeltaUsd > 0 ? sizeDeltaText : formattedCollateralDelta;

    result = {
      action: customAction,
      size: customSize,
      priceComment:
        sizeDeltaUsd > 0 && priceImpactLines.length > 0
          ? lines(t`Mark price for the order`, "", ...priceImpactLines)
          : lines(t`Mark price for the order`),
      acceptablePrice: acceptablePriceInequality + formattedAcceptablePrice,
    };
    //#endregion MarketDecrease
    //#region LimitDecrease
  } else if (
    (ot === OrderType.LimitDecrease && ev === TradeActionType.OrderCreated) ||
    (ot === OrderType.LimitDecrease && ev === TradeActionType.OrderUpdated) ||
    (ot === OrderType.LimitDecrease && ev === TradeActionType.OrderCancelled)
  ) {
    const customPrice = triggerPriceInequality + formattedTriggerPrice;

    result = {
      price: triggerPriceDisplay,
      priceComment: lines(t`Trigger price for the order`),
      triggerPrice: customPrice,
      acceptablePrice: acceptablePriceInequality + formattedAcceptablePrice,
    };
  } else if (ot === OrderType.LimitDecrease && ev === TradeActionType.OrderExecuted) {
    result = {
      priceComment: lines(
        t`Mark price for the order`,
        "",
        infoRow(t`Order trigger price`, numericText(triggerPriceDisplay)),
        ...priceImpactLines
      ),
      acceptablePrice: acceptablePriceInequality + formattedAcceptablePrice,
    };
  } else if (ot === OrderType.LimitDecrease && ev === TradeActionType.OrderFrozen) {
    let error = tradeAction.reasonBytes ? tryDecodeCustomError(tradeAction.reasonBytes) ?? undefined : undefined;

    result = {
      actionComment:
        error &&
        lines({
          text: getErrorTooltipTitle(error.name, false, error.args),
          state: "error",
        }),
      priceComment: lines(
        t`Mark price for the order`,
        "",
        infoRow(t`Order trigger price`, numericText(triggerPriceDisplay)),
        infoRow(t`Order acceptable price`, numericText(acceptablePriceDisplay)),
        error?.args?.price !== undefined
          ? infoRow(
              t`Order execution price`,
              numericText(
                formatUsdParts(parseContractPrice(error.args.price, tradeAction.indexToken.decimals), {
                  displayDecimals: marketPriceDecimals,
                  visualMultiplier: tradeAction.indexToken.visualMultiplier,
                })
              )
            )
          : undefined
      ),
      acceptablePrice: acceptablePriceInequality + formattedAcceptablePrice,
      isActionError: true,
    };
    //#endregion LimitDecrease
    //#region StopLossDecrease
  } else if (
    (ot === OrderType.StopLossDecrease && ev === TradeActionType.OrderCreated) ||
    (ot === OrderType.StopLossDecrease && ev === TradeActionType.OrderUpdated) ||
    (ot === OrderType.StopLossDecrease && ev === TradeActionType.OrderCancelled)
  ) {
    const customPrice = triggerPriceInequality + formattedTriggerPrice;

    result = {
      price: triggerPriceDisplay,
      priceComment: lines(t`Trigger price for the order`),
      triggerPrice: customPrice,
    };
  } else if (ot === OrderType.StopLossDecrease && ev === TradeActionType.OrderExecuted) {
    result = {
      priceComment: lines(
        t`Mark price for the order`,
        "",
        infoRow(t`Order trigger price`, numericText(triggerPriceDisplay)),
        ...priceImpactLines
      ),
    };
  } else if (ot === OrderType.StopLossDecrease && ev === TradeActionType.OrderFrozen) {
    let error = tradeAction.reasonBytes ? tryDecodeCustomError(tradeAction.reasonBytes) ?? undefined : undefined;
    const isAcceptablePriceUseful = !isBoundaryAcceptablePrice(tradeAction.acceptablePrice);

    result = {
      actionComment:
        error &&
        lines({
          text: getErrorTooltipTitle(error.name, false, error.args),
          state: "error",
        }),
      priceComment: lines(
        t`Mark price for the order`,
        "",
        infoRow(t`Order trigger price`, numericText(triggerPriceDisplay)),
        isAcceptablePriceUseful ? infoRow(t`Order acceptable price`, numericText(acceptablePriceDisplay)) : undefined,
        error?.args?.price !== undefined
          ? infoRow(
              t`Order execution price`,
              numericText(
                formatUsdParts(parseContractPrice(error.args.price, tradeAction.indexToken.decimals), {
                  displayDecimals: marketPriceDecimals,
                  visualMultiplier: tradeAction.indexToken.visualMultiplier,
                })
              )
            )
          : undefined
      ),
      isActionError: true,
    };

    //#endregion StopLossDecrease
    //#region Liquidation
  } else if (ot === OrderType.Liquidation && ev === TradeActionType.OrderExecuted && priceSource === "execution") {
    result = { priceComment: null, isActionError: true };
  } else if (ot === OrderType.Liquidation && ev === TradeActionType.OrderExecuted) {
    const minCollateralFactorForLiquidation =
      tradeAction.minCollateralFactorForLiquidation !== undefined && tradeAction.minCollateralFactorForLiquidation > 0n
        ? tradeAction.minCollateralFactorForLiquidation
        : undefined;

    const formattedMaxLeverage =
      minCollateralFactorForLiquidation === undefined
        ? undefined
        : Number(PRECISION / minCollateralFactorForLiquidation).toFixed(1) + "x";

    const initialCollateralUsd = convertToUsd(
      tradeAction.initialCollateralDeltaAmount,
      tradeAction.initialCollateralToken?.decimals,
      tradeAction.collateralTokenPriceMin
    );

    const formattedInitialCollateral = formatTokenAmountWithUsdParts(
      tradeAction.initialCollateralDeltaAmount,
      initialCollateralUsd,
      tradeAction.initialCollateralToken?.symbol,
      tradeAction.initialCollateralToken?.decimals,
      {
        displayDecimals: calculateDisplayDecimals(
          tradeAction.initialCollateralDeltaAmount,
          tradeAction.initialCollateralToken?.decimals,
          undefined,
          tradeAction.initialCollateralToken?.isStable
        ),
        isStable: tradeAction.initialCollateralToken?.isStable,
      }
    );

    const formattedBasePnl = formatUsdParts(tradeAction.basePnlUsd);

    const borrowingFeeUsd = convertToUsd(
      tradeAction.borrowingFeeAmount,
      tradeAction.initialCollateralToken?.decimals,
      tradeAction.collateralTokenPriceMin
    );
    const formattedBorrowFee = formatUsdParts(borrowingFeeUsd === undefined ? undefined : -borrowingFeeUsd);

    const fundingFeeUsd = convertToUsd(
      tradeAction.fundingFeeAmount,
      tradeAction.initialCollateralToken?.decimals,
      tradeAction.collateralTokenPriceMin
    );
    const formattedFundingFee = formatUsdParts(fundingFeeUsd === undefined ? undefined : -fundingFeeUsd);

    const positionFeeUsd = convertToUsd(
      tradeAction.positionFeeAmount,
      tradeAction.initialCollateralToken?.decimals,
      tradeAction.collateralTokenPriceMin
    );
    const formattedPositionFee = formatUsdParts(positionFeeUsd === undefined ? undefined : -positionFeeUsd);

    let liquidationCollateralUsd =
      minCollateralFactorForLiquidation === undefined
        ? undefined
        : applyFactor(sizeDeltaUsd, minCollateralFactorForLiquidation);
    if (liquidationCollateralUsd !== undefined && liquidationCollateralUsd < minCollateralUsd) {
      liquidationCollateralUsd = minCollateralUsd;
    }

    const leftoverCollateralUsd =
      initialCollateralUsd === undefined
        ? undefined
        : initialCollateralUsd + tradeAction.basePnlUsd! - borrowingFeeUsd! - fundingFeeUsd! - positionFeeUsd!;

    const formattedLeftoverCollateral = formatUsdParts(leftoverCollateralUsd!);
    const formattedMinCollateral =
      liquidationCollateralUsd === undefined ? undefined : formatUsdParts(liquidationCollateralUsd);

    const liquidationFeeUsd =
      convertToUsd(
        tradeAction.liquidationFeeAmount,
        tradeAction.initialCollateralToken?.decimals,
        tradeAction.collateralTokenPriceMin!
      ) ?? 0n;

    const formattedLiquidationFee = formatDeltaUsdParts(liquidationFeeUsd ? liquidationFeeUsd * -1n : 0n);

    let returnedCollateralUsd = 0n;

    if (
      initialCollateralUsd !== undefined &&
      tradeAction.basePnlUsd !== undefined &&
      borrowingFeeUsd !== undefined &&
      fundingFeeUsd !== undefined &&
      positionFeeUsd !== undefined &&
      liquidationFeeUsd !== undefined
    ) {
      // For v2.2+ totalImpactUsd is used
      const priceImpactUsd = tradeAction.totalImpactUsd ?? tradeAction.priceImpactUsd ?? 0n;

      returnedCollateralUsd = bigMath.max(
        0n,
        initialCollateralUsd +
          tradeAction.basePnlUsd -
          borrowingFeeUsd -
          fundingFeeUsd -
          positionFeeUsd -
          liquidationFeeUsd +
          priceImpactUsd
      );
    }

    const formattedReturnedCollateral =
      returnedCollateralUsd !== undefined ? formatUsdParts(returnedCollateralUsd) : undefined;

    result = {
      priceComment: lines(
        t`Mark price for the liquidation`,
        "",
        formattedMaxLeverage === undefined
          ? t`Liquidated as the max allowed leverage was exceeded when accounting for fees.`
          : t`Liquidated as max leverage of ${formattedMaxLeverage} was exceeded when accounting for fees.`,
        "",
        infoRow(t`Initial margin`, numericText(formattedInitialCollateral!)),
        infoRow(t`PnL`, {
          text: formattedBasePnl,
          state: numberToState(tradeAction.basePnlUsd!),
        }),
        infoRow(t`Borrow fee`, {
          text: formattedBorrowFee,
          state: "error",
        }),
        infoRow(t`Funding fee`, {
          text: formattedFundingFee,
          state: "error",
        }),
        infoRow(t`Close fee`, {
          text: formattedPositionFee,
          state: "error",
        }),
        "",
        formattedMinCollateral === undefined
          ? undefined
          : infoRow(t`Minimum required margin`, numericText(formattedMinCollateral)),
        infoRow(t`Margin at liquidation`, numericText(formattedLeftoverCollateral)),
        "",
        ...priceImpactLines,
        infoRow(t`Liquidation fee`, {
          text: formattedLiquidationFee,
          state: "error",
        }),
        "",
        infoRow(t`Returned margin`, numericText(formattedReturnedCollateral))
      ),
      isActionError: true,
    };
    //#endregion Liquidation
  }

  const isExecuted = ev === TradeActionType.OrderExecuted;
  const realizesPnl = isExecuted && (isDecreaseOrderType(ot) || isLiquidationOrderType(ot)) && sizeDeltaUsd > 0n;

  let pnl: NumberPart[] | undefined;
  let pnlState: ReturnType<typeof numberToState> | undefined;
  if (realizesPnl && tradeAction.basePnlUsd !== undefined) {
    pnl = formatUsdParts(tradeAction.basePnlUsd);
    pnlState = numberToState(tradeAction.basePnlUsd);
  }

  let fees: NumberPart[] | undefined;
  let feesTooltip: ReturnType<typeof getFeesBreakdown>["lines"] | undefined;
  if (isExecuted) {
    const breakdown = getFeesBreakdown(tradeAction);
    if (breakdown.lines.length > 0) {
      fees = formatDeltaUsdParts(breakdown.totalUsd);
      feesTooltip = breakdown.lines;
    }
  }

  return {
    action,
    market,
    isLong,
    indexTokenSymbol,
    fullMarket,
    timestamp,
    timestampUTC,
    price: marketPriceParts || "",
    size: sizeDeltaText,
    marketPrice: formattedMarketPrice,
    executionPrice: formattedExecutionPrice,
    priceImpact: displayedPriceImpact,
    ...(sizeComment ? { sizeComment } : {}),
    indexName,
    poolName,
    ...result!,
    ...(priceSource === "execution"
      ? {
          price: formattedExecutionPrice ?? "",
          priceComment: priceImpactLines.length && tradeAction.priceImpactUsd !== undefined ? priceImpactLines : null,
          acceptablePrice: undefined,
          triggerPrice: undefined,
        }
      : {}),
    pnl: pnl ?? result?.pnl,
    pnlState: pnlState ?? result?.pnlState,
    fees: fees ?? result?.fees,
    feesTooltip: feesTooltip ?? result?.feesTooltip,
  };
};

function getAppliedImpactUsd(tradeAction: PositionTradeAction): bigint {
  return tradeAction.totalImpactUsd ?? tradeAction.priceImpactUsd ?? 0n;
}

/** A decrease can pay out in both the collateral and the pnl token at once; no event carries that split. */
export function hasSecondaryOutputRisk(tradeAction: PositionTradeAction): boolean {
  const pnlToken = tradeAction.isLong ? tradeAction.marketInfo.longToken : tradeAction.marketInfo.shortToken;

  if (pnlToken.address === tradeAction.initialCollateralToken.address) {
    return false;
  }

  if (tradeAction.decreasePositionSwapType === DecreasePositionSwapType.SwapCollateralTokenToPnlToken) {
    return true;
  }

  return (
    (tradeAction.basePnlUsd ?? 0n) + getAppliedImpactUsd(tradeAction) > 0n &&
    tradeAction.decreasePositionSwapType !== DecreasePositionSwapType.SwapPnlTokenToCollateralToken
  );
}

/**
 * Collateral released already includes the costs paid out of it, so the (negative) fee total is added back
 * rather than subtracted, and impact beyond the cap goes to claimable collateral instead of the wallet.
 * Both the close-side and the lifecycle settlement derive payouts here — they must not drift apart.
 */
export function getDecreasePayoutUsd(tradeAction: PositionTradeAction): bigint | undefined {
  const collateralUsd = convertToUsd(
    tradeAction.initialCollateralDeltaAmount,
    tradeAction.initialCollateralToken.decimals,
    tradeAction.collateralTokenPriceMin
  );

  if (collateralUsd === undefined) {
    return undefined;
  }

  const payoutUsd =
    collateralUsd +
    (tradeAction.basePnlUsd ?? 0n) +
    getFeesBreakdown(tradeAction).totalUsd -
    (tradeAction.priceImpactDiffUsd ?? 0n);

  return bigMath.max(0n, payoutUsd);
}

/** Fees an action took out of the collateral, as a positive collateral-token magnitude. */
export function getRowFeesAmount(tradeAction: PositionTradeAction): bigint {
  return (
    (tradeAction.positionFeeAmount ?? 0n) +
    (tradeAction.borrowingFeeAmount ?? 0n) +
    (tradeAction.fundingFeeAmount ?? 0n) -
    (tradeAction.traderDiscountAmount ?? 0n)
  );
}

export function getFeesBreakdown(tradeAction: PositionTradeAction): { totalUsd: bigint; lines: Line[] } {
  const collateralPrice = tradeAction.collateralTokenPriceMin;
  const collateralDecimals = tradeAction.initialCollateralToken?.decimals;
  const orderType = tradeAction.orderType;
  const isV22Action = tradeAction.srcChainId !== undefined;
  const isLiquidation = isLiquidationOrderType(orderType);
  const isIncrease = isIncreaseOrderType(orderType);
  const isDecrease = isDecreaseOrderType(orderType);

  const items: { label: string; amountUsd: bigint }[] = [];

  const positionFeeUsd = convertToUsd(tradeAction.positionFeeAmount, collateralDecimals, collateralPrice);
  if (positionFeeUsd !== undefined && positionFeeUsd !== 0n) {
    items.push({
      label: isIncrease ? t`Open fee` : t`Close fee`,
      amountUsd: -positionFeeUsd,
    });
  }

  const traderDiscountUsd = convertToUsd(tradeAction.traderDiscountAmount, collateralDecimals, collateralPrice);
  if (traderDiscountUsd !== undefined && traderDiscountUsd !== 0n) {
    items.push({ label: t`Referral discount`, amountUsd: traderDiscountUsd });
  }

  const borrowFeeUsd = convertToUsd(tradeAction.borrowingFeeAmount, collateralDecimals, collateralPrice);
  if (borrowFeeUsd !== undefined && borrowFeeUsd !== 0n) {
    items.push({ label: t`Borrow fee`, amountUsd: -borrowFeeUsd });
  }

  const fundingFeeUsd =
    tradeAction.fundingFeeUsd ?? convertToUsd(tradeAction.fundingFeeAmount, collateralDecimals, collateralPrice);
  if (fundingFeeUsd !== undefined && fundingFeeUsd !== 0n) {
    items.push({ label: t`Funding fee`, amountUsd: -fundingFeeUsd });
  }

  if (isLiquidation) {
    const liqFeeUsd = convertToUsd(tradeAction.liquidationFeeAmount, collateralDecimals, collateralPrice);
    if (liqFeeUsd !== undefined && liqFeeUsd !== 0n) {
      items.push({ label: t`Liquidation fee`, amountUsd: -liqFeeUsd });
    }
  }

  let positionImpactUsd: bigint | undefined;
  let positionImpactLabel: string | undefined;
  if (isV22Action && (isDecrease || isLiquidation) && tradeAction.totalImpactUsd !== undefined) {
    positionImpactUsd = tradeAction.totalImpactUsd;
    positionImpactLabel = t`Net price impact`;
  } else if (!isV22Action && (isIncrease || isDecrease || isLiquidation)) {
    positionImpactUsd = tradeAction.priceImpactUsd;
    positionImpactLabel = t`Price impact`;
  }
  if (positionImpactUsd !== undefined && positionImpactUsd !== 0n && positionImpactLabel !== undefined) {
    items.push({ label: positionImpactLabel, amountUsd: positionImpactUsd });
  }

  if (tradeAction.swapFeeUsd !== undefined && tradeAction.swapFeeUsd !== 0n) {
    items.push({ label: t`Swap fee`, amountUsd: -tradeAction.swapFeeUsd });
  }

  if (tradeAction.swapImpactUsd !== undefined && tradeAction.swapImpactUsd !== 0n) {
    items.push({ label: t`Swap price impact`, amountUsd: tradeAction.swapImpactUsd });
  }

  const totalUsd = items.reduce((acc, item) => acc + item.amountUsd, 0n);
  const breakdownLines: Line[] = items.map((item) =>
    infoRow(item.label, numericText(formatDeltaUsdParts(item.amountUsd)))
  );

  return { totalUsd, lines: breakdownLines };
}

export type SettlementSource = "wallet" | "gmxAccount" | "mixed";

function getSettlementPayoutLabel(source: SettlementSource) {
  if (source === "gmxAccount") {
    return t`Received at close (GMX balance)`;
  }

  return source === "mixed" ? t`Received at close` : t`Wallet received`;
}

export function getSettlementTooltipLines({
  tradeAction,
  openRow,
  source = "wallet",
  usdgPayoutCtx,
}: {
  tradeAction: PositionTradeAction;
  openRow: PositionTradeAction | undefined;
  source?: SettlementSource;
  usdgPayoutCtx?: { chainId: number; swapLegsById: Record<string, LifecycleSwapLeg> };
}): Line[] {
  const collateralToken = tradeAction.initialCollateralToken;
  const breakdown = getFeesBreakdown(tradeAction);

  const formatCollateralAmount = (amount: bigint) => formatSettlementTokenAmount(collateralToken, amount);

  const marginAtCloseAmount = tradeAction.initialCollateralDeltaAmount;
  const receivedUsd = getDecreasePayoutUsd(tradeAction);

  let walletReceived: TooltipString;
  if (receivedUsd !== undefined) {
    const isSingleCollateralPayout = tradeAction.swapPath.length === 0 && !hasSecondaryOutputRisk(tradeAction);

    const usdgSwapPayout =
      usdgPayoutCtx && getIsUsdgToken(usdgPayoutCtx.chainId, collateralToken.address)
        ? getDecreaseSwapPayout({
            tradeAction,
            payoutUsd: receivedUsd,
            swapLegsById: usdgPayoutCtx.swapLegsById,
            chainId: usdgPayoutCtx.chainId,
          })
        : undefined;

    const payout =
      usdgSwapPayout ?? (isSingleCollateralPayout ? getCollateralTokenPayout(tradeAction, receivedUsd) : undefined);
    const formatted = payout ? formatSettlementTokenAmount(payout.token, payout.amount) : formatUsdParts(receivedUsd);

    walletReceived = formatted === undefined ? undefined : numericText("~", formatted);
  }

  return lines(
    "",
    t`Settlement`,
    "",
    openRow === undefined
      ? undefined
      : infoRow(
          t`Initial margin`,
          formatCollateralAmount(openRow.initialCollateralDeltaAmount + getRowFeesAmount(openRow))
        ),
    openRow === undefined
      ? undefined
      : infoRow(t`Open fee / discount`, formatCollateralAmount(-getRowFeesAmount(openRow))),
    infoRow(t`Margin at close`, formatCollateralAmount(marginAtCloseAmount)),
    infoRow(t`RPNL`, {
      text: formatDeltaUsdParts(tradeAction.basePnlUsd),
      state: numberToState(tradeAction.basePnlUsd),
    }),
    infoRow(t`Net close fees / price impact`, {
      text: formatDeltaUsdParts(breakdown.totalUsd),
      state: numberToState(breakdown.totalUsd),
    }),
    walletReceived === undefined ? undefined : infoRow(getSettlementPayoutLabel(source), walletReceived)
  );
}

export function formatSettlementTokenAmount(token: TokenData, amount: bigint) {
  return formatTokenAmount(amount, token.decimals, token.symbol, {
    useCommas: true,
    displayDecimals: calculateDisplayDecimals(amount, token.decimals, undefined, token.isStable),
    isStable: token.isStable,
  });
}

/** What a decrease that swaps paid out, from its last swap leg; undefined when that can't be told */
export function getDecreaseSwapPayout({
  tradeAction,
  payoutUsd,
  swapLegsById,
  chainId,
}: {
  tradeAction: PositionTradeAction;
  payoutUsd: bigint;
  swapLegsById: Record<string, LifecycleSwapLeg>;
  chainId: number;
}): { token: TokenData; amount: bigint } | undefined {
  const { swapPath } = tradeAction;

  if (swapPath.length === 0) {
    return undefined;
  }

  const swapLeg = swapLegsById[getSwapLegId(tradeAction.orderKey, swapPath[swapPath.length - 1])];

  if (swapLeg) {
    return { token: tradeAction.targetCollateralToken, amount: swapLeg.amountOut };
  }

  // USDG closes either convert in full or pay USDG, so a missing last leg means the payout stayed in USDG
  if (!getIsUsdgToken(chainId, tradeAction.initialCollateralToken.address)) {
    return undefined;
  }

  return getCollateralTokenPayout(tradeAction, payoutUsd);
}

/** A payout that stayed in the collateral token, at the price the decrease settled at */
export function getCollateralTokenPayout(
  tradeAction: PositionTradeAction,
  payoutUsd: bigint
): { token: TokenData; amount: bigint } | undefined {
  const amount = convertToTokenAmount(
    payoutUsd,
    tradeAction.initialCollateralToken.decimals,
    tradeAction.collateralTokenPriceMin
  );

  return amount === undefined ? undefined : { token: tradeAction.initialCollateralToken, amount };
}

function getPriceImpactLines(tradeAction: PositionTradeAction) {
  const isV22Action = tradeAction.srcChainId !== undefined;
  const lines: Line[] = [];

  if (isLiquidationOrderType(tradeAction.orderType)) {
    if (isV22Action && tradeAction.totalImpactUsd !== undefined) {
      lines.push(getPriceImpactLine(t`Net price impact`, tradeAction.totalImpactUsd, tradeAction.sizeDeltaUsd));
    } else {
      lines.push(getPriceImpactLine(t`Price impact`, tradeAction.priceImpactUsd, tradeAction.sizeDeltaUsd));
    }

    return lines;
  }

  if (isIncreaseOrderType(tradeAction.orderType)) {
    if (isV22Action) {
      return [];
    }

    lines.push(getPriceImpactLine(t`Price impact`, tradeAction.priceImpactUsd, tradeAction.sizeDeltaUsd));
  }

  if (isDecreaseOrderType(tradeAction.orderType)) {
    if (isV22Action && tradeAction.totalImpactUsd !== undefined) {
      lines.push(getPriceImpactLine(t`Net price impact`, tradeAction.totalImpactUsd, tradeAction.sizeDeltaUsd));
    } else {
      lines.push(getPriceImpactLine(t`Price impact`, tradeAction.priceImpactUsd, tradeAction.sizeDeltaUsd));
    }
  }

  return lines;
}

function getPriceImpactLine(label: string, priceImpactUsd: bigint | undefined, sizeDeltaUsd: bigint): Line {
  const state = numberToState(priceImpactUsd);
  const usdLine = { text: formatDeltaUsdParts(priceImpactUsd), state };
  const bpsText = formatPriceImpactBps(priceImpactUsd, sizeDeltaUsd);

  return infoRow(label, bpsText ? [usdLine, " ", { text: `(${bpsText})`, state }] : usdLine);
}

function getSizeComment(tradeAction: PositionTradeAction): Line[] | undefined {
  if (tradeAction.eventName !== TradeActionType.OrderExecuted) {
    return undefined;
  }

  if (tradeAction.sizeDeltaUsd <= 0n || tradeAction.initialCollateralDeltaAmount === 0n) {
    return undefined;
  }

  if (isLiquidationOrderType(tradeAction.orderType)) {
    return undefined;
  }

  const collateralToken = getMarginDeltaCollateralToken(tradeAction);
  const signedMarginDelta =
    tradeAction.netCollateralDeltaAmount ??
    (isDecreaseOrderType(tradeAction.orderType)
      ? -tradeAction.initialCollateralDeltaAmount
      : tradeAction.initialCollateralDeltaAmount);
  const displayDecimals = calculateDisplayDecimals(
    tradeAction.initialCollateralDeltaAmount,
    collateralToken.decimals,
    undefined,
    collateralToken.isStable
  );

  if (roundsToZero(signedMarginDelta, collateralToken.decimals, displayDecimals)) {
    return undefined;
  }

  const formattedMarginDelta = formatTokenAmount(signedMarginDelta, collateralToken.decimals, collateralToken.symbol, {
    useCommas: true,
    displayPlus: true,
    displayDecimals,
    isStable: collateralToken.isStable,
  });

  if (!formattedMarginDelta) {
    return undefined;
  }

  return lines(
    infoRow(
      tradeAction.netCollateralDeltaAmount === undefined ? t`Margin delta` : t`Net margin change`,
      formattedMarginDelta
    )
  );
}

function getMarginDeltaCollateralToken(tradeAction: PositionTradeAction) {
  const isExecutedIncrease =
    tradeAction.eventName === TradeActionType.OrderExecuted && isIncreaseOrderType(tradeAction.orderType);

  return isExecutedIncrease ? tradeAction.targetCollateralToken : tradeAction.initialCollateralToken;
}

export function getTokenPriceByTradeAction(tradeAction: PositionTradeAction) {
  return getShouldUseMaxPrice(isIncreaseOrderType(tradeAction.orderType), tradeAction.isLong)
    ? tradeAction.indexTokenPriceMax
    : tradeAction.indexTokenPriceMin;
}

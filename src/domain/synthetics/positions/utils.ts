import { t } from "@lingui/macro";

import { hashedPositionKey } from "config/dataStore";
import { BASIS_POINTS_DIVISOR_BIGINT } from "config/factors";
import { isBoundaryAcceptablePrice } from "domain/prices";
import { CHART_PERIODS } from "lib/legacy";
import {
  applyFactor,
  calculateDisplayDecimals,
  expandDecimals,
  formatAmount,
  formatTokenAmount,
  formatUsdParts,
  formatUsdPriceParts,
  joinNumberParts,
  multiplierPart,
  NumberPart,
  numberParts,
} from "lib/numbers";
import { getTokenVisualMultiplier } from "sdk/configs/tokens";
import { bigMath } from "sdk/utils/bigmath";
import { getLiquidationPriceImpactDeltaUsd, getPositionKey } from "sdk/utils/positions";

import { getBorrowingFeeRateUsd, getFundingFeeRateUsd } from "../fees";
import { ContractPositionInfo, Position, PositionInfo, PositionInfoLoaded } from "./types";
import { OrderType } from "../orders/types";

export * from "sdk/utils/positions";

export function parseContractPositionInfo(positionInfo: ContractPositionInfo): Position {
  const { position, fees, basePnlUsd, positionValueInUsd } = positionInfo;
  const { addresses, numbers, flags } = position;
  const { account, market: marketAddress, collateralToken: collateralTokenAddress } = addresses;
  const realizedPnlNumbers = "realizedPnlUsd" in numbers ? numbers : undefined;

  return {
    key: getPositionKey(account, marketAddress, collateralTokenAddress, flags.isLong),
    contractKey: hashedPositionKey(account, marketAddress, collateralTokenAddress, flags.isLong),
    account,
    marketAddress,
    collateralTokenAddress,
    sizeInUsd: numbers.sizeInUsd,
    sizeInTokens: numbers.sizeInTokens,
    collateralAmount: numbers.collateralAmount,
    increasedAtTime: numbers.increasedAtTime,
    decreasedAtTime: numbers.decreasedAtTime,
    isLong: flags.isLong,
    pendingBorrowingFeesUsd: fees.borrowing.borrowingFeeUsd,
    fundingFeeAmount: fees.funding.fundingFeeAmount,
    claimableLongTokenAmount: fees.funding.claimableLongTokenAmount,
    claimableShortTokenAmount: fees.funding.claimableShortTokenAmount,
    pendingImpactAmount: numbers.pendingImpactAmount,
    realizedUncappedPnlUsd: realizedPnlNumbers?.realizedUncappedPnlUsd,
    realizedPnlUsd: realizedPnlNumbers?.realizedPnlUsd,
    cappedPnlPoolTokenAmount: realizedPnlNumbers?.cappedPnlPoolTokenAmount,
    cappedPnlAllowancePerPrice: realizedPnlNumbers?.cappedPnlAllowancePerPrice,
    pnl: basePnlUsd,
    positionFeeAmount: fees.positionFeeAmount,
    traderDiscountAmount: fees.referral.traderDiscountAmount,
    uiFeeAmount: fees.ui.uiFeeAmount,
    positionValueInUsd,
    data: "",
  };
}

/** An increase that opens a position has its whole size as the delta. A zero-size increase only adds margin. */
export function getIsPositionOpening(p: { sizeInUsd: bigint; sizeDeltaUsd: bigint }) {
  return p.sizeDeltaUsd > 0n && p.sizeInUsd === p.sizeDeltaUsd;
}

export function getPositionPendingFeesUsd(p: { pendingFundingFeesUsd: bigint; pendingBorrowingFeesUsd: bigint }) {
  const { pendingFundingFeesUsd, pendingBorrowingFeesUsd } = p;

  return pendingBorrowingFeesUsd + pendingFundingFeesUsd;
}

export function formatCloseSizeInTokens(
  position: Pick<PositionInfo, "sizeInTokens" | "sizeInUsd" | "indexToken"> | undefined,
  closeSizeUsd: bigint
) {
  if (!position || position.sizeInUsd === 0n) return "0";

  const { indexToken, sizeInUsd, sizeInTokens } = position;
  const multiplier = BigInt(indexToken.visualMultiplier ?? 1);
  const displayAmount = bigMath.mulDiv(closeSizeUsd, sizeInTokens, sizeInUsd * multiplier);
  const displaySymbol = `${getTokenVisualMultiplier(indexToken)}${indexToken.symbol}`;
  return formatTokenAmount(displayAmount, indexToken.decimals, displaySymbol);
}

export type FormatLiquidationPriceOptions = { displayDecimals?: number; visualMultiplier?: number };

export function formatLiquidationPriceParts(
  liquidationPrice?: bigint,
  opts: FormatLiquidationPriceOptions = {}
): NumberPart[] {
  if (liquidationPrice === undefined || liquidationPrice < 0) {
    return numberParts("NA");
  }
  const priceDecimalPlaces = calculateDisplayDecimals(liquidationPrice, undefined, opts.visualMultiplier);

  return formatUsdParts(liquidationPrice, {
    ...opts,
    displayDecimals: opts.displayDecimals ?? priceDecimalPlaces,
    maxThreshold: "1000000",
  })!;
}

export function formatLiquidationPrice(liquidationPrice?: bigint, opts: FormatLiquidationPriceOptions = {}) {
  return joinNumberParts(formatLiquidationPriceParts(liquidationPrice, opts));
}

export function formatAcceptablePriceParts(
  acceptablePrice?: bigint,
  opts: { visualMultiplier?: number } = {}
): NumberPart[] | undefined {
  if (acceptablePrice !== undefined && isBoundaryAcceptablePrice(acceptablePrice)) {
    return numberParts("NA");
  }

  return formatUsdPriceParts(acceptablePrice, {
    ...opts,
  });
}

export function formatAcceptablePrice(acceptablePrice?: bigint, opts: { visualMultiplier?: number } = {}) {
  const parts = formatAcceptablePriceParts(acceptablePrice, opts);

  return parts && joinNumberParts(parts);
}

export function getLeverage(p: {
  sizeInUsd: bigint;
  collateralUsd: bigint;
  pnl: bigint | undefined;
  pendingFundingFeesUsd: bigint;
  pendingBorrowingFeesUsd: bigint;
}) {
  const { pnl, sizeInUsd, collateralUsd, pendingBorrowingFeesUsd, pendingFundingFeesUsd } = p;

  const totalPendingFeesUsd = getPositionPendingFeesUsd({ pendingFundingFeesUsd, pendingBorrowingFeesUsd });

  const remainingCollateralUsd = collateralUsd + (pnl ?? 0n) - totalPendingFeesUsd;

  if (remainingCollateralUsd <= 0) {
    return undefined;
  }

  return bigMath.mulDiv(sizeInUsd, BASIS_POINTS_DIVISOR_BIGINT, remainingCollateralUsd);
}

export function formatLeverageParts(leverage?: bigint): NumberPart[] | undefined {
  if (leverage === undefined) return undefined;

  return numberParts(formatAmount(leverage, 4, 2), multiplierPart("x"));
}

export function formatLeverage(leverage?: bigint) {
  const parts = formatLeverageParts(leverage);

  return parts && joinNumberParts(parts);
}

export function getEstimatedLiquidationTimeInHours(
  position: PositionInfo,
  minCollateralUsd: bigint | undefined
): number | undefined {
  const { marketInfo, isLong, sizeInUsd, isOpening, netValue } = position;

  if (isOpening || minCollateralUsd === undefined || !marketInfo) return;

  let liquidationCollateralUsd = applyFactor(sizeInUsd, marketInfo.minCollateralFactorForLiquidation);
  if (liquidationCollateralUsd < minCollateralUsd) {
    liquidationCollateralUsd = minCollateralUsd;
  }
  const borrowFeePerHour = getBorrowingFeeRateUsd(marketInfo, isLong, sizeInUsd, BigInt(CHART_PERIODS["1h"]));
  const fundingFeePerHour = getFundingFeeRateUsd(marketInfo, isLong, sizeInUsd, BigInt(CHART_PERIODS["1h"]));

  const priceImpactDeltaUsd = getLiquidationPriceImpactDeltaUsd({
    marketInfo,
    sizeInUsd,
    sizeInTokens: position.sizeInTokens,
    pendingImpactAmount: position.pendingImpactAmount,
    isLong,
  });

  const totalFeesPerHour =
    bigMath.abs(borrowFeePerHour) + (fundingFeePerHour < 0 ? bigMath.abs(fundingFeePerHour) : 0n);

  if (totalFeesPerHour == 0n) return;

  const hours =
    ((netValue + priceImpactDeltaUsd - liquidationCollateralUsd) * BASIS_POINTS_DIVISOR_BIGINT) / totalFeesPerHour;

  return parseFloat(formatAmount(hours, 4, 2));
}

export function formatEstimatedLiquidationTime(hours?: number | undefined) {
  if (!hours) return;
  const days = Math.floor(hours / 24);

  if (hours < 1) {
    return `< 1 hour`;
  }

  if (days > 1000) {
    return "> 1000 days";
  }
  if (hours < 24) {
    const hoursInt = Math.floor(hours);
    return `${hoursInt} ${hoursInt === 1 ? "hour" : "hours"}`;
  }

  return `${days} days`;
}

export function getNameByOrderType(
  orderType: OrderType | undefined,
  isTwap: boolean,
  opts: { abbr?: boolean; lower?: boolean } = {}
) {
  const { abbr, lower } = opts;

  if (isTwap) {
    return t`TWAP`;
  }

  if (orderType === OrderType.LimitDecrease) {
    if (abbr) {
      return t`TP`;
    }

    if (lower) {
      return t`take-profit`;
    }

    return t`Take-Profit`;
  }

  if (orderType === OrderType.StopLossDecrease) {
    if (abbr) {
      return t`SL`;
    }

    if (lower) {
      return t`stop-loss`;
    }

    return t`Stop-Loss`;
  }

  if (orderType === OrderType.StopIncrease) {
    if (lower) {
      return t`stop market`;
    }

    return t`Stop Market`;
  }

  if (orderType === OrderType.LimitIncrease || orderType === OrderType.LimitSwap) {
    if (lower) {
      return t`limit`;
    }

    return t`Limit`;
  }

  if (
    orderType === OrderType.MarketSwap ||
    orderType === OrderType.MarketIncrease ||
    orderType === OrderType.MarketDecrease
  ) {
    if (lower) {
      return t`market`;
    }

    return t`Market`;
  }

  if (abbr) {
    return t`T`;
  }

  if (lower) {
    return t`trigger`;
  }

  return t`Trigger`;
}

function willPositionCollateralBeSufficient(
  collateralTokenMinPrice: bigint,
  collateralAmount: bigint,
  collateralDeltaAmount: bigint,
  collateralTokenDecimals: number,
  realizedPnlUsd: bigint,
  minCollateralFactor: bigint,
  sizeInUsd: bigint
) {
  let remainingCollateralUsd = bigMath.mulDiv(
    collateralAmount - collateralDeltaAmount,
    collateralTokenMinPrice,
    expandDecimals(1, collateralTokenDecimals)
  );

  if (realizedPnlUsd < 0) {
    remainingCollateralUsd = remainingCollateralUsd + realizedPnlUsd;
  }

  if (remainingCollateralUsd < 0) {
    return false;
  }

  const minCollateralUsdForLeverage = applyFactor(sizeInUsd, minCollateralFactor);

  return remainingCollateralUsd >= minCollateralUsdForLeverage;
}

export function willPositionCollateralBeSufficientForPosition(
  position: PositionInfo,
  collateralDeltaAmount: bigint,
  realizedPnlUsd: bigint,
  minCollateralFactor: bigint,
  sideDeltaUsd: bigint
) {
  return willPositionCollateralBeSufficient(
    position.collateralToken.prices.minPrice,
    position.collateralAmount,
    collateralDeltaAmount,
    position.collateralToken.decimals,
    realizedPnlUsd,
    minCollateralFactor,
    position.sizeInUsd + sideDeltaUsd
  );
}

export function getIsPositionInfoLoaded(pos: PositionInfo | PositionInfoLoaded | undefined): pos is PositionInfoLoaded {
  return Boolean(pos?.marketInfo);
}

// 1% slippage
export function substractMaxLeverageSlippage(number: bigint): bigint;
export function substractMaxLeverageSlippage(number: number): number;
export function substractMaxLeverageSlippage(number: bigint | number): bigint | number {
  if (typeof number === "number") {
    return Math.floor(number * 0.99);
  }
  return (number * 99n) / 100n;
}

// 1% slippage
export function addMinDepositSlippage(number: bigint): bigint {
  return (number * 101n) / 100n;
}

/**
 * The price moves the pnl of the whole position before the deposit executes, so for a small deposit the 1% above
 * isn't enough: 0.1% of the size is added on top.
 */
export function addMinDepositExecutionBuffer(minDepositUsd: bigint, sizeInUsd: bigint): bigint {
  return addMinDepositSlippage(minDepositUsd) + sizeInUsd / 1000n;
}

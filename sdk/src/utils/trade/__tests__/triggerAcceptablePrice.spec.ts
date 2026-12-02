import { describe, expect, it } from "vitest";

import { ARBITRUM } from "configs/chains";
import { mockMarketsInfoData, mockTokensData } from "test/mock";
import { getCappedPositionImpactUsd } from "utils/fees";
import { expandDecimals, USD_DECIMALS } from "utils/numbers";
import { OrderType } from "utils/orders/types";
import type { PositionInfoLoaded } from "utils/positions/types";
import { getDecreaseExecutionPrice, getIncreaseExecutionPrice } from "utils/prices";
import { getDecreasePositionAmounts } from "utils/trade/decrease";
import { getIncreasePositionAmounts } from "utils/trade/increase";

const usd = (value: number) => (BigInt(Math.round(value * 1e6)) * expandDecimals(1, USD_DECIMALS)) / 1_000_000n;

const MARK = 8.5;

// a market balanced in tokens, as on Arbitrum, so the impact in USD grows with the price: negative factor 1.5e-5,
// exponent 1.5804, 12k tokens long and 16k short
function getMarketInfo(price: number) {
  const tokensData = mockTokensData({ ETH: { prices: { minPrice: usd(price), maxPrice: usd(price) } } });

  return mockMarketsInfoData(tokensData, ["ETH-ETH-USDC"], {
    "ETH-ETH-USDC": {
      useOpenInterestInTokensForBalance: true,
      longInterestInTokens: expandDecimals(12_000, 18),
      shortInterestInTokens: expandDecimals(16_000, 18),
      longInterestUsd: usd(12_000 * price),
      shortInterestUsd: usd(16_000 * price),
      positionImpactFactorNegative: expandDecimals(15, 24),
      positionImpactFactorPositive: expandDecimals(15, 24),
      positionImpactExponentFactorNegative: expandDecimals(15804, 26),
      positionImpactExponentFactorPositive: expandDecimals(15804, 26),
      maxPositionImpactFactorNegative: expandDecimals(1, 28),
      maxPositionImpactFactorPositive: expandDecimals(1, 28),
    },
  })["ETH-ETH-USDC"];
}

// the contract at an oracle price equal to the trigger: the impact valued there, then the execution price formula
function getContractImpactAtTrigger(p: {
  trigger: number;
  sizeDeltaUsd: bigint;
  tokens: bigint;
  isLong: boolean;
  isIncrease: boolean;
}) {
  return getCappedPositionImpactUsd(getMarketInfo(p.trigger), p.sizeDeltaUsd, p.isLong, p.isIncrease, {
    fallbackToZero: true,
    shouldCapNegativeImpact: false,
    sizeDeltaInTokens: p.tokens,
  }).priceImpactDeltaUsd;
}

const BUFFER_BPS = 30n;

function getBpsFromTrigger(price: bigint, trigger: number) {
  const diff = price - usd(trigger);

  return ((diff < 0n ? -diff : diff) * 10_000n) / usd(trigger);
}

function getTpAmounts(p: {
  isLong: boolean;
  entry: number;
  size: number;
  trigger: number;
  fixedAcceptablePriceImpactBps?: bigint;
}) {
  const marketInfo = getMarketInfo(MARK);
  const sizeInUsd = usd(p.size);
  const sizeInTokens = (sizeInUsd * expandDecimals(1, 18)) / usd(p.entry);
  const position = {
    marketInfo,
    isLong: p.isLong,
    sizeInUsd,
    sizeInTokens,
    collateralToken: marketInfo.shortToken,
    collateralAmount: expandDecimals(p.size / 5, 6),
    collateralUsd: usd(p.size / 5),
    pendingBorrowingFeesUsd: 0n,
    pendingFundingFeesUsd: 0n,
    fundingFeeAmount: 0n,
    pendingImpactAmount: 0n,
    pendingImpactUsd: 0n,
  } as unknown as PositionInfoLoaded;

  const amounts = getDecreasePositionAmounts({
    marketInfo,
    collateralToken: marketInfo.shortToken,
    isLong: p.isLong,
    position,
    closeSizeUsd: sizeInUsd,
    keepLeverage: false,
    triggerPrice: usd(p.trigger),
    triggerOrderType: OrderType.LimitDecrease,
    userReferralInfo: undefined,
    minCollateralUsd: usd(1),
    minPositionSizeUsd: usd(1),
    uiFeeFactor: 0n,
    isSetAcceptablePriceImpactEnabled: true,
    fixedAcceptablePriceImpactBps: p.fixedAcceptablePriceImpactBps,
  });

  return { amounts, sizeInUsd, sizeInTokens };
}

function getLimitAmounts(p: {
  isLong: boolean;
  size: number;
  trigger: number;
  fixedAcceptablePriceImpactBps?: bigint;
}) {
  const marketInfo = getMarketInfo(MARK);

  return getIncreasePositionAmounts({
    marketInfo,
    indexToken: marketInfo.indexToken,
    initialCollateralToken: marketInfo.shortToken,
    collateralToken: marketInfo.shortToken,
    isLong: p.isLong,
    initialCollateralAmount: expandDecimals(p.size / 5, 6),
    position: undefined,
    externalSwapQuote: undefined,
    indexTokenAmount: (usd(p.size) * expandDecimals(1, 18)) / usd(p.trigger),
    triggerPrice: usd(p.trigger),
    limitOrderType: OrderType.LimitIncrease,
    userReferralInfo: undefined,
    strategy: "independent",
    findSwapPath: () => undefined,
    uiFeeFactor: 0n,
    marketsInfoData: undefined,
    chainId: ARBITRUM,
    externalSwapQuoteParams: undefined,
    isSetAcceptablePriceImpactEnabled: true,
    fixedAcceptablePriceImpactBps: p.fixedAcceptablePriceImpactBps,
  });
}

describe("acceptable price of trigger and limit orders away from the mark", () => {
  it.each([
    { name: "long TP above the mark", isLong: true, entry: 8.5, size: 20_000, trigger: 11.05 },
    { name: "long TP above the mark, entry below it", isLong: true, entry: 7, size: 30_000, trigger: 10.2 },
    { name: "short TP below the mark", isLong: false, entry: 8.5, size: 20_000, trigger: 6.5 },
  ])("$name fills at the trigger", ({ isLong, entry, size, trigger }) => {
    const { amounts, sizeInUsd, sizeInTokens } = getTpAmounts({ isLong, entry, size, trigger });

    const executionPrice = getDecreaseExecutionPrice({
      marketInfo: getMarketInfo(trigger),
      isLong,
      indexPrice: usd(trigger),
      sizeDeltaUsd: sizeInUsd,
      positionSizeInUsd: sizeInUsd,
      positionSizeInTokens: sizeInTokens,
      priceImpactDeltaUsd: getContractImpactAtTrigger({
        trigger,
        sizeDeltaUsd: sizeInUsd,
        tokens: sizeInTokens,
        isLong,
        isIncrease: false,
      }),
    })!;

    expect(isLong ? executionPrice >= amounts.acceptablePrice : executionPrice <= amounts.acceptablePrice).toBe(true);
    // the buffer, plus a basis point for rounding the move up
    expect(
      getBpsFromTrigger(amounts.acceptablePrice, trigger) - getBpsFromTrigger(executionPrice, trigger)
    ).toBeLessThanOrEqual(BUFFER_BPS + 1n);
  });

  it.each([
    { name: "short limit above the mark", isLong: false, size: 20_000, trigger: 11.05 },
    { name: "long limit below the mark", isLong: true, size: 20_000, trigger: 6.5 },
  ])("$name fills at the trigger", ({ isLong, size, trigger }) => {
    const amounts = getLimitAmounts({ isLong, size, trigger });

    const executionPrice = getIncreaseExecutionPrice({
      marketInfo: getMarketInfo(trigger),
      isLimit: true,
      isLong,
      indexPrice: usd(trigger),
      sizeDeltaUsd: amounts.sizeDeltaUsd,
      sizeDeltaInTokens: amounts.sizeDeltaInTokens,
      priceImpactDeltaUsd: getContractImpactAtTrigger({
        trigger,
        sizeDeltaUsd: amounts.sizeDeltaUsd,
        tokens: amounts.sizeDeltaInTokens,
        isLong,
        isIncrease: true,
      }),
    })!;

    expect(isLong ? executionPrice <= amounts.acceptablePrice : executionPrice >= amounts.acceptablePrice).toBe(true);
    expect(
      getBpsFromTrigger(amounts.acceptablePrice, trigger) - getBpsFromTrigger(executionPrice, trigger)
    ).toBeLessThanOrEqual(BUFFER_BPS + 1n);
  });

  // the market's shorts outweigh its longs, so closing a long or opening a short pays impact and the other two get it
  it.each([
    { name: "long TP paying impact", isIncrease: false, isLong: true, entry: 8.5, size: 20_000, trigger: 11.05 },
    { name: "short TP getting impact", isIncrease: false, isLong: false, entry: 8.5, size: 20_000, trigger: 6.5 },
    { name: "short limit paying impact", isIncrease: true, isLong: false, entry: 0, size: 20_000, trigger: 11.05 },
    { name: "long limit getting impact", isIncrease: true, isLong: true, entry: 0, size: 20_000, trigger: 6.5 },
  ])("$name signs its trigger price with an explicit 0% acceptable price impact", (c) => {
    const amounts = c.isIncrease
      ? getLimitAmounts({ ...c, fixedAcceptablePriceImpactBps: 0n })
      : getTpAmounts({ ...c, fixedAcceptablePriceImpactBps: 0n }).amounts;

    expect(amounts.acceptablePrice).toBe(usd(c.trigger));
  });
});

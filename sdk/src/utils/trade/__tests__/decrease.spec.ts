import { describe, expect, it } from "vitest";

import { USD_DECIMALS } from "configs/factors";
import { mockMarginCheckMarketInfo, mockTokensData } from "test/mock";
import { bigMath } from "utils/bigmath";
import { expandDecimals } from "utils/numbers";
import { DecreasePositionSwapType } from "utils/orders/types";
import { PositionInfoLoaded } from "utils/positions/types";
import { convertToTokenAmount } from "utils/tokens";
import { getDecreasePositionAmounts, getNextPositionValuesForDecreaseTrade } from "utils/trade/decrease";
import { getDecreaseReceiveOutputs, getIsSplitReceiveAvailable } from "utils/trade/decreaseOutputs";

const tokensData = mockTokensData();
const usdc = tokensData.USDC;
const btc = tokensData.BTC;

// 0.05% position fee and no price impact: closing 50 000 pays 25 of position fees
const marketInfo = mockMarginCheckMarketInfo(tokensData, {
  positionFeeFactorForBalanceWasImproved: expandDecimals(5, 26),
  positionFeeFactorForBalanceWasNotImproved: expandDecimals(5, 26),
});

function usd(value: number) {
  return (BigInt(Math.round(value * 100)) * expandDecimals(1, USD_DECIMALS)) / 100n;
}

// a 100 000 short with 6 666.67 USDC of collateral (15x)
function shortPosition({ pnl, borrowing, funding }: { pnl: number; borrowing: number; funding: number }) {
  return {
    marketInfo,
    isLong: false,
    sizeInUsd: usd(100_000),
    sizeInTokens: convertToTokenAmount(usd(100_000 - pnl), btc.decimals, btc.prices.maxPrice)!,
    collateralAmount: convertToTokenAmount(usd(6_666.67), usdc.decimals, usdc.prices.minPrice)!,
    pendingBorrowingFeesUsd: usd(borrowing),
    pendingFundingFeesUsd: usd(funding),
    pendingImpactAmount: 0n,
  } as PositionInfoLoaded;
}

it("values a partial close using remaining pending impact and market balance after the close", () => {
  const existingPosition = {
    ...shortPosition({ pnl: 0, borrowing: 0, funding: 0 }),
    collateralUsd: usd(10_000),
    collateralAmount: expandDecimals(10_000, usdc.decimals),
    pendingImpactAmount: -10_000_000n,
  };

  // the contract values the remaining -0.05 BTC of pending impact at the liquidation price, so the price solves
  // collateral + size + exit impact - fees - threshold (59 700 or 59 250) = (2.5 BTC + 0.05 BTC) * price
  for (const [longInterest, valueAtLiquidationUsd] of [
    [0, 59_700],
    [40_000, 59_250],
  ]) {
    const marketInfo = mockMarginCheckMarketInfo(tokensData, {
      useV221LiquidationImpact: true,
      useOpenInterestInTokensForBalance: false,
      shortInterestUsd: usd(100_000),
      longInterestUsd: usd(longInterest),
      maxPositionImpactFactorNegative: usd(0.1),
      positionFeeFactorForBalanceWasImproved: expandDecimals(1, 27),
      positionFeeFactorForBalanceWasNotImproved: expandDecimals(1, 28),
    });
    const preview = getNextPositionValuesForDecreaseTrade({
      existingPosition,
      marketInfo,
      collateralToken: usdc,
      sizeDeltaUsd: usd(50_000),
      sizeDeltaInTokens: existingPosition.sizeInTokens / 2n,
      estimatedPnl: 0n,
      realizedPnl: 0n,
      collateralDeltaUsd: 0n,
      collateralDeltaAmount: 0n,
      payedRemainingCollateralUsd: 0n,
      payedRemainingCollateralAmount: 0n,
      proportionalPendingImpactDeltaUsd: -usd(1_000),
      showPnlInLeverage: false,
      isLong: false,
      minCollateralUsd: usd(1),
      userReferralInfo: undefined,
    });
    const expectedPrice = (usd(valueAtLiquidationUsd) * 100n) / 255n;
    expect(bigMath.abs(preview.nextLiqPrice! - expectedPrice) * 10n ** 9n).toBeLessThanOrEqual(expectedPrice);
  }
});

describe("getDecreasePositionAmounts, partial close with Keep leverage", () => {
  // the contract keeps a withdrawal only if the collateral left with it, less the realized loss, covers 1% of the size
  // left (1% per 500 USD of the open interest left, if that is more) and is at least 1 USD together with the remaining
  // PnL. It closes the whole position only if less than 1 USD is left without the withdrawal too, or if less than 1 USD
  // of size is left
  it.each([
    { size: 230, margin: 2.5, pnl: -0.6, close: 160, closed: 160, withdrawn: 0 },
    { size: 1_000, margin: 9, pnl: 0, close: 500, closed: 500, withdrawn: 0 },
    { size: 1_000, margin: 25, pnl: 0, close: 500, closed: 500, withdrawn: 0, openInterest: 2_000 },
    { size: 1_000, margin: 32, pnl: 0, close: 500, closed: 500, withdrawn: 15.75, openInterest: 2_000 },
    { size: 1_000, margin: 10, pnl: 20, close: 990, closed: 990, withdrawn: 0 },
    { size: 1_000, margin: 10, pnl: 10, close: 950, closed: 950, withdrawn: 9.5 },
    { size: 1_000, margin: 200, pnl: -0.1, close: 996, closed: 996, withdrawn: 198.6024 },
    { size: 1_000, margin: 200, pnl: -0.1, close: 999.5, closed: 1_000, withdrawn: 200 },
    { size: 230, margin: 1.8, pnl: -2, close: 46, closed: 230, withdrawn: 1.8 },
  ])(
    "closes $closed and withdraws $withdrawn for $close typed on $size with $margin of margin and $pnl of PnL TRD-445",
    ({ size, margin, pnl, close, closed, withdrawn, openInterest = 0 }) => {
      const market = {
        ...marketInfo,
        longInterestUsd: usd(openInterest),
        shortInterestUsd: usd(openInterest),
        minCollateralFactorForOpenInterestLong: expandDecimals(2, 25),
        minCollateralFactorForOpenInterestShort: expandDecimals(2, 25),
      };
      for (const isLong of [true, false]) {
        const amounts = getDecreasePositionAmounts({
          marketInfo: market,
          collateralToken: usdc,
          isLong,
          position: {
            marketInfo: market,
            isLong,
            sizeInUsd: usd(size),
            sizeInTokens: convertToTokenAmount(
              usd(isLong ? size + pnl : size - pnl),
              btc.decimals,
              btc.prices.minPrice
            )!,
            collateralAmount: convertToTokenAmount(usd(margin), usdc.decimals, usdc.prices.minPrice)!,
            pendingBorrowingFeesUsd: 0n,
            pendingFundingFeesUsd: 0n,
            pendingImpactAmount: 0n,
          } as PositionInfoLoaded,
          closeSizeUsd: usd(close),
          keepLeverage: true,
          userReferralInfo: undefined,
          minCollateralUsd: usd(1),
          minPositionSizeUsd: usd(1),
          uiFeeFactor: 0n,
          isSetAcceptablePriceImpactEnabled: true,
        });

        expect(amounts).toMatchObject({
          isFullClose: closed === size,
          sizeDeltaUsd: usd(closed),
          collateralDeltaAmount: BigInt(Math.round(withdrawn * 10 ** usdc.decimals)),
        });
      }
    }
  );
});

describe("getDecreasePositionAmounts, TWAP close", () => {
  // closing 50 000 realizes half of the PnL, an equal share per part; the contract charges every pending
  // fee to the first part and pays a part's costs from its profit first, then from the collateral
  it.each([
    { pnl: 3_000, borrowing: 1_320, funding: 0, keep: true, parts: 5, receive: 1_180, fromCollateral: 1_025 },
    { pnl: 3_000, borrowing: 1_320, funding: 0, keep: false, parts: 5, receive: 1_180, fromCollateral: 1_025 },
    { pnl: 3_000, borrowing: 1_000, funding: 320, keep: true, parts: 5, receive: 1_180, fromCollateral: 1_025 },
    { pnl: 3_000, borrowing: 1_320, funding: 0, keep: true, parts: 2, receive: 737.5, fromCollateral: 582.5 },
    { pnl: 3_000, borrowing: 100, funding: 0, keep: true, parts: 5, receive: 1_375, fromCollateral: 0 },
    { pnl: 3_000, borrowing: 2_000, funding: 0, keep: true, parts: 5, receive: 1_180, fromCollateral: 1_705 },
    { pnl: -1_000, borrowing: 1_320, funding: 0, keep: true, parts: 5, receive: 0, fromCollateral: 1_845 },
    // the parts field is empty while the user types: the estimate falls back to one order
    { pnl: 3_000, borrowing: 1_320, funding: 0, keep: true, parts: 0, receive: 155, fromCollateral: 0 },
  ])(
    "withdraws no collateral on a partial close and charges the pending fees to part 1 TRD-42: pnl $pnl, borrowing $borrowing, funding $funding, $parts parts, keep leverage $keep",
    ({ pnl, borrowing, funding, keep, parts, receive, fromCollateral }) => {
      const amounts = getDecreasePositionAmounts({
        marketInfo,
        collateralToken: usdc,
        isLong: false,
        position: shortPosition({ pnl, borrowing, funding }),
        closeSizeUsd: usd(50_000),
        keepLeverage: keep,
        userReferralInfo: undefined,
        minCollateralUsd: usd(1),
        minPositionSizeUsd: usd(1),
        uiFeeFactor: 0n,
        isSetAcceptablePriceImpactEnabled: true,
        isTwap: true,
        numberOfParts: parts,
      });

      expect(amounts.collateralDeltaAmount).toBe(0n);
      expect(amounts.receiveUsd).toBe(usd(receive));
      expect(amounts.payedRemainingCollateralUsd).toBe(usd(fromCollateral));
    }
  );

  // with split receive the profit leaves in BTC unswapped, so the contract pays every cost from the collateral
  it("offers split receive on a partial close and pays its costs from the collateral TRD-42", () => {
    const position = {
      marketInfo,
      isLong: true,
      sizeInUsd: usd(100_000),
      sizeInTokens: convertToTokenAmount(usd(103_000), btc.decimals, btc.prices.minPrice)!,
      collateralToken: usdc,
      collateralAmount: convertToTokenAmount(usd(6_666.67), usdc.decimals, usdc.prices.minPrice)!,
      pnlToken: btc,
      pendingBorrowingFeesUsd: usd(1_320),
      pendingFundingFeesUsd: 0n,
      pendingImpactAmount: 0n,
    } as PositionInfoLoaded;

    const amounts = getDecreasePositionAmounts({
      marketInfo,
      collateralToken: usdc,
      isLong: true,
      position,
      closeSizeUsd: usd(50_000),
      keepLeverage: true,
      userReferralInfo: undefined,
      minCollateralUsd: usd(1),
      minPositionSizeUsd: usd(1),
      uiFeeFactor: 0n,
      isSetAcceptablePriceImpactEnabled: true,
      isTwap: true,
      numberOfParts: 5,
      forceDecreaseSwapType: DecreasePositionSwapType.NoSwap,
    });
    const outputs = getDecreaseReceiveOutputs({ decreaseAmounts: amounts, tokensData });

    expect(amounts.collateralDeltaAmount).toBe(0n);
    expect(amounts.payedRemainingCollateralUsd).toBe(usd(1_345));
    expect(outputs).toEqual([
      {
        type: "primary",
        token: btc,
        amount: convertToTokenAmount(usd(1_500), btc.decimals, btc.prices.minPrice),
        usd: usd(1_500),
      },
    ]);
    expect(getIsSplitReceiveAvailable(position, outputs, { isTwap: true })).toBe(true);
  });
});

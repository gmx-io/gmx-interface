// @vitest-shared-worker
import { describe, expect, it } from "vitest";

import { getExternalSwapRequestKey } from "domain/synthetics/externalSwaps/utils";
import { mockExternalSwapQuote } from "domain/synthetics/testUtils/mocks";
import { MOCK_POSITIONS_CONSTANTS } from "domain/testUtils/mockChainData";
import { createMockMarketInfo } from "domain/testUtils/mockMarketInfo";
import { createMockSyntheticsState, MockSyntheticsStateOverrides } from "domain/testUtils/mockSyntheticsState";
import { BTC_ADDRESS, BTC_TOKEN, ETH_ADDRESS, ETH_TOKEN, USDC_ADDRESS, USDC_TOKEN } from "domain/testUtils/mockTokens";
import { expandDecimals, formatAmountFree } from "lib/numbers";
import { bigMath } from "sdk/utils/bigmath";
import { convertToTokenAmount } from "sdk/utils/tokens";
import { TradeMode, TradeType } from "sdk/utils/trade/types";

import {
  selectExternalSwapInputs,
  selectExternalSwapIsLoading,
  selectExternalSwapRequestInputsKey,
  selectTradeboxIncreasePositionAmounts,
} from "../tradeboxSelectors";

const tickedBtc = {
  ...BTC_TOKEN,
  prices: {
    minPrice: (BTC_TOKEN.prices.minPrice * 1001n) / 1000n,
    maxPrice: (BTC_TOKEN.prices.maxPrice * 1001n) / 1000n,
  },
};

/**
 * The tradebox with the leverage slider on, a limit resting below the market, ETH paid into a USDC
 * collateral — the one sizing path where the deposit used to be converted at the current price.
 */
describe("tradebox — size-driven limit increase paid through a swap", () => {
  const marketInfo = createMockMarketInfo();
  const ETH_PRICE = expandDecimals(2000, 30);
  const TRIGGER_PRICE = expandDecimals(1800, 30);

  function amountsFor(overrides: MockSyntheticsStateOverrides) {
    return selectTradeboxIncreasePositionAmounts(
      createMockSyntheticsState({
        marketInfo,
        isLeverageSliderEnabled: true,
        leverageOption: 2,
        tradeMode: TradeMode.Limit,
        triggerPriceInputValue: "1800",
        fromTokenAddress: ETH_ADDRESS,
        collateralAddress: USDC_ADDRESS,
        positionsConstants: MOCK_POSITIONS_CONSTANTS,
        ...overrides,
      })
    );
  }

  it("fills the margin with the deposit that reaches the slider leverage at the trigger", () => {
    // ETH is mocked at 2 000, the slider at 2×, the size is 1 ETH at the 1 800 trigger
    const bySize = amountsFor({ focusedInput: "to", toTokenInputValue: "1", fromTokenInputValue: "0.1" })!;

    expect(bySize.sizeDeltaUsd).toBe(TRIGGER_PRICE);
    expect(bySize.swapStrategy.type).toBe("internalSwap");

    const targetCollateralUsd = bySize.sizeDeltaUsd / 2n;

    expect(bigMath.abs(bySize.collateralDeltaUsd - targetCollateralUsd)).toBeLessThanOrEqual(
      targetCollateralUsd / 10_000n
    );
    // more ETH than the current price would ask for: the swap happens at the trigger, not now
    expect(bySize.initialCollateralAmount).toBeGreaterThan(convertToTokenAmount(targetCollateralUsd, 18, ETH_PRICE)!);
  });

  it("sizes the same order back when that deposit is typed into the margin field", () => {
    const bySize = amountsFor({ focusedInput: "to", toTokenInputValue: "1", fromTokenInputValue: "0.1" })!;
    const byCollateral = amountsFor({
      focusedInput: "from",
      fromTokenInputValue: formatAmountFree(bySize.initialCollateralAmount, 18),
      toTokenInputValue: "",
    })!;

    expect(bigMath.abs(byCollateral.sizeDeltaUsd - bySize.sizeDeltaUsd)).toBeLessThanOrEqual(
      bySize.sizeDeltaUsd / 10_000n
    );
  });
});

describe("tradebox — size-driven limit increase paid through an external swap", () => {
  // 100 ETH of shorts open: a 1 ETH long improves the balance (0.005% fee), a short worsens it (0.007%)
  const marketInfo = createMockMarketInfo(ETH_TOKEN, {
    shortInterestInTokens: expandDecimals(100, 18),
    shortInterestUsd: expandDecimals(200_000, 30),
  });
  const tokensData = { [USDC_ADDRESS]: USDC_TOKEN, [ETH_ADDRESS]: ETH_TOKEN, [BTC_ADDRESS]: BTC_TOKEN };

  // BTC has no pool in the mocked ETH market, so the BTC -> USDC margin can only come from the aggregator
  function stateFor(overrides: MockSyntheticsStateOverrides) {
    const state = createMockSyntheticsState({
      marketInfo,
      tokensData,
      isLeverageSliderEnabled: true,
      leverageOption: 10,
      tradeMode: TradeMode.Limit,
      fromTokenAddress: BTC_ADDRESS,
      collateralAddress: USDC_ADDRESS,
      focusedInput: "to",
      toTokenInputValue: "1",
      positionsConstants: MOCK_POSITIONS_CONSTANTS,
      ...overrides,
    });
    state.externalSwap.shouldForceExternalSwap = true;
    return state;
  }

  // 1 ETH at the trigger and 10x: a tenth of the trigger in USDC plus the position fee the order will pay
  it.each([
    { name: "short above the mark", tradeType: TradeType.Short, trigger: "2200", marginUsd: "220.154" },
    { name: "long below the mark", tradeType: TradeType.Long, trigger: "1800", marginUsd: "180.09" },
    {
      name: "long below the mark with a 25% pro discount",
      tradeType: TradeType.Long,
      trigger: "1800",
      proDiscountFactor: expandDecimals(25, 28),
      marginUsd: "180.0675",
    },
  ])(
    "swaps the margin the trigger-priced order needs for a $name TRD-202",
    ({ tradeType, trigger, proDiscountFactor, marginUsd }) => {
      const inputs = selectExternalSwapInputs(
        stateFor({ tradeType, triggerPriceInputValue: trigger, proDiscountFactor })
      )!;

      expect(formatAmountFree(inputs.usdOut, 30, 6)).toBe(marginUsd);
    }
  );

  it.each([
    { name: "a BTC price tick", change: { tokensData: { ...tokensData, [BTC_ADDRESS]: tickedBtc } }, isLoading: false },
    {
      name: "a mark tick under a typed USD size",
      base: { tradeMode: TradeMode.Market, typedSizeUsd: { sizeInputValue: "2000", toTokenInputValue: "1" } },
      change: { typedSizeUsd: { sizeInputValue: "2000", toTokenInputValue: "0.999" }, toTokenInputValue: "0.999" },
      isLoading: false,
    },
    { name: "a trigger edit", change: { triggerPriceInputValue: "2201" }, isLoading: true },
    { name: "a size edit", change: { toTokenInputValue: "1.001" }, isLoading: true },
    { name: "a leverage edit", change: { leverageOption: 10.01 }, isLoading: true },
    { name: "a flip to long", change: { tradeType: TradeType.Long }, isLoading: true },
  ])("refetches the aggregator quote only after a user edit: $name TRD-202", ({ base, change, isLoading }) => {
    const before = stateFor({ tradeType: TradeType.Short, triggerPriceInputValue: "2200", ...base });
    const inputs = selectExternalSwapInputs(before)!;
    const key = getExternalSwapRequestKey({
      fromTokenAddress: BTC_ADDRESS,
      toTokenAddress: USDC_ADDRESS,
      strategy: inputs.strategy,
      amountIn: inputs.amountIn,
      desiredAmountOut: inputs.desiredAmountOut,
      slippage: before.tradebox.allowedSlippage,
      inputsKey: selectExternalSwapRequestInputsKey(before),
    })!;

    const after = stateFor({ tradeType: TradeType.Short, triggerPriceInputValue: "2200", ...base, ...change });
    after.externalSwap.requestResult = { status: "success", key, quote: mockExternalSwapQuote() };

    expect(selectExternalSwapIsLoading(after)).toBe(isLoading);
  });
});

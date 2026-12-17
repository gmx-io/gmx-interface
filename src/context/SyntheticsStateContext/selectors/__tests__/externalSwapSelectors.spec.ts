import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AVALANCHE } from "config/chains";
import { getSwapPriceImpactForExternalSwapThresholdBps } from "config/externalSwaps";
import { ExternalSwapRequestResult } from "domain/synthetics/externalSwaps/types";
import { getExternalSwapRequestKey } from "domain/synthetics/externalSwaps/utils";
import { mockExternalSwapQuote } from "domain/synthetics/testUtils/mocks";
import { FindSwapPath } from "domain/synthetics/trade";
import { expandDecimals } from "lib/numbers";
import { DeepPartial } from "lib/types";
import { mockMarketsInfoData, mockTokensData } from "sdk/test/mock";
import { bigMath } from "sdk/utils/bigmath";
import { ExternalSwapQuote, SwapPathStats, TradeMode, TradeType } from "sdk/utils/trade/types";

import { SyntheticsState } from "../../SyntheticsStateContextProvider";
import {
  selectExternalSwapBlockReason,
  selectExternalSwapDesirability,
  selectExternalSwapIsLoading,
  selectExternalSwapInputs,
  selectIsExternalSwapDisabledByExpressSchema,
  selectIsWaitingForExternalSwapQuote,
  selectExternalSwapQuote,
  selectExternalSwapRequestInputsKey,
  selectRawExternalSwapDesirability,
  selectShouldRequestExternalSwapQuote,
} from "../tradeboxSelectors";
import * as tradeSelectors from "../tradeSelectors";

const marketKey = "ETH-ETH-USDC";
const tokensData = mockTokensData();
const marketsInfoData = mockMarketsInfoData(tokensData, [marketKey]);

const swapPriceImpactForExternalSwapThresholdBps = getSwapPriceImpactForExternalSwapThresholdBps();

let mockBaseSwapQuote: ExternalSwapQuote;
let mockSwapPathStats: SwapPathStats;
let defaultState: DeepPartial<SyntheticsState>;

const createMockState = (overrides: DeepPartial<SyntheticsState> = {}): SyntheticsState =>
  ({
    ...defaultState,
    ...overrides,
  }) as SyntheticsState;

function buildSuccessResult(
  quote: ExternalSwapQuote,
  fromTokenAmount: bigint,
  slippage: number
): ExternalSwapRequestResult {
  const key = getExternalSwapRequestKey({
    fromTokenAddress: quote.inTokenAddress,
    toTokenAddress: quote.outTokenAddress,
    strategy: "byFromValue",
    amountIn: fromTokenAmount,
    desiredAmountOut: undefined,
    slippage,
  })!;
  return { status: "success", key, quote };
}

const DEFAULT_SLIPPAGE = 50;

describe("externalSwapSelectors", () => {
  let findSwapPathFn: FindSwapPath;

  beforeEach(() => {
    mockBaseSwapQuote = mockExternalSwapQuote({
      inTokenAddress: tokensData.ETH.address,
      outTokenAddress: tokensData.USDC.address,
      amountIn: expandDecimals(1, 18), // 1 ETH
      amountOut: expandDecimals(1195, 6), // 1195 USDC
      usdIn: expandDecimals(1200, 30),
      usdOut: expandDecimals(1195, 30),
      priceIn: expandDecimals(1200, 30),
      priceOut: expandDecimals(1, 30),
      feesUsd: expandDecimals(5, 30),
    });

    mockSwapPathStats = {
      swapPath: [],
      swapSteps: [],
      tokenInAddress: tokensData.ETH.address,
      tokenOutAddress: tokensData.USDC.address,
      totalSwapFeeUsd: expandDecimals(-1, 30),
      totalSwapPriceImpactDeltaUsd: expandDecimals(-1, 29),
      totalFeesDeltaUsd: expandDecimals(-11, 29),
      usdOut: expandDecimals(1195, 30),
      amountOut: expandDecimals(1195, 6),
    };

    defaultState = {
      pageType: "trade",
      globals: {
        chainId: AVALANCHE,
        marketsInfo: {
          marketsInfoData,
        },
        tokensDataResult: {
          tokensData,
        },
        positionsInfo: {
          positionsInfoData: {},
        },
        uiFeeFactor: 0n,
      },
      tradebox: {
        tradeType: TradeType.Long,
        tradeMode: TradeMode.Market,
        fromTokenAddress: tokensData.ETH.address,
        toTokenAddress: tokensData.USDC.address,
        marketAddress: marketsInfoData[marketKey].marketTokenAddress,
        marketInfo: marketsInfoData[marketKey],
        collateralAddress: tokensData.USDC.address,
        collateralToken: tokensData.USDC,
        fromTokenInputValue: "1",
        toTokenInputValue: "1800",
        focusedInput: "from",
        leverageOption: 2,
        allowedSlippage: DEFAULT_SLIPPAGE,
      },
      externalSwap: {
        requestResult: buildSuccessResult(mockBaseSwapQuote, expandDecimals(1, 18), DEFAULT_SLIPPAGE),
        setRequestResult: () => undefined,
        shouldFallbackToInternalSwap: false,
        shouldForceExternalSwap: false,
        setShouldFallbackToInternalSwap: () => undefined,
        setShouldForceExternalSwap: () => undefined,
      },
      settings: {
        showDebugValues: false,
        externalSwapsEnabled: true,
        isLeverageSliderEnabled: true,
      },
      subaccountState: { subaccount: undefined },
      tokenPermitsState: { tokenPermits: [] },
      features: { relayRouterEnabled: false, subaccountRelayRouterEnabled: false },
    };

    findSwapPathFn = vi.fn().mockReturnValue(mockSwapPathStats);

    vi.spyOn(tradeSelectors, "makeSelectFindSwapPath").mockImplementation(() => () => findSwapPathFn);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("selectExternalSwapQuote", () => {
    it("should return undefined when required inputs are missing", () => {
      const state = createMockState({
        externalSwap: {
          ...defaultState.externalSwap,
          requestResult: undefined,
        },
      });

      const result = selectExternalSwapQuote(state as SyntheticsState);
      expect(result).toBeUndefined();
    });

    it("should return undefined shouldFallbackToInternalSwap is true ", () => {
      const state = createMockState({
        externalSwap: {
          ...defaultState.externalSwap,
          shouldFallbackToInternalSwap: true,
        },
      });
      const result = selectExternalSwapQuote(state as SyntheticsState);
      expect(result).toEqual(undefined);
    });

    it("should return undefined when internal swap fees is better ", () => {
      const state = createMockState();
      const inputs = selectExternalSwapInputs(state as SyntheticsState);
      const result = selectExternalSwapQuote(state as SyntheticsState);

      expect(inputs?.internalSwapTotalFeesDeltaUsd).toBeLessThan(mockBaseSwapQuote.feesUsd);
      expect(inputs?.internalSwapTotalFeesDeltaUsd).toEqual(mockSwapPathStats.totalFeesDeltaUsd);
      expect(result).toEqual(undefined);
    });

    it("should calculate quote correctly with base output", () => {
      const state = createMockState();

      mockSwapPathStats.totalFeesDeltaUsd = -expandDecimals(10, 30);

      const result = selectExternalSwapQuote(state as SyntheticsState);
      expect(result).toEqual(mockBaseSwapQuote);
    });

    it("keeps the quoted amountIn for leverageBySize so the pay amount matches the swap calldata TRD-202", () => {
      mockSwapPathStats.totalFeesDeltaUsd = -expandDecimals(10, 30);

      const inputsState = createMockState({
        tradebox: {
          ...defaultState.tradebox,
          focusedInput: "to",
        },
      });
      const inputs = selectExternalSwapInputs(inputsState as SyntheticsState);
      expect(inputs?.strategy).toBe("leverageBySize");

      // Align baseOutput.amountIn with the strategy's required amountIn so the quote is not filtered as stale,
      // while inputs.usdOut still diverges from baseOutput.usdOut (oracle vs KyberSwap price).
      mockBaseSwapQuote.amountIn = inputs!.amountIn;
      mockBaseSwapQuote.usdIn = bigMath.mulDiv(inputs!.amountIn, mockBaseSwapQuote.priceIn, expandDecimals(1, 18));

      const key = getExternalSwapRequestKey({
        fromTokenAddress: mockBaseSwapQuote.inTokenAddress,
        toTokenAddress: mockBaseSwapQuote.outTokenAddress,
        strategy: "leverageBySize",
        amountIn: inputs!.amountIn,
        desiredAmountOut: undefined,
        slippage: DEFAULT_SLIPPAGE,
        inputsKey: selectExternalSwapRequestInputsKey(inputsState as SyntheticsState),
      })!;

      const state = createMockState({
        tradebox: {
          ...defaultState.tradebox,
          focusedInput: "to",
        },
        externalSwap: {
          ...defaultState.externalSwap,
          requestResult: { status: "success", key, quote: mockBaseSwapQuote },
        },
      });

      const result = selectExternalSwapQuote(state as SyntheticsState);

      expect(result?.amountIn).toBe(mockBaseSwapQuote.amountIn);
      expect(result?.usdIn).toBe(
        bigMath.mulDiv(mockBaseSwapQuote.amountIn, tokensData.ETH.prices.minPrice, expandDecimals(1, 18))
      );
    });
  });

  describe("selectShouldRequestExternalSwapQuote", () => {
    it("should return false if internal swap fees are less than threshold", () => {
      const state = createMockState();
      const result = selectShouldRequestExternalSwapQuote(state);
      const inputs = selectExternalSwapInputs(state);
      // negative bps should be greater than threshold
      expect(inputs?.internalSwapTotalFeeItem?.bps).toBeGreaterThan(swapPriceImpactForExternalSwapThresholdBps);
      expect(inputs?.internalSwapTotalFeeItem?.bps).toEqual(-9n);
      expect(result).toBe(false);
    });

    it("should return false when external swaps are disabled", () => {
      const state = createMockState({
        settings: {
          ...defaultState.settings,
          externalSwapsEnabled: false,
        },
      });
      const result = selectShouldRequestExternalSwapQuote(state);
      expect(result).toBe(false);
    });

    it("should return true when external swaps are enabled and conditions are met", () => {
      const state = createMockState();
      mockSwapPathStats.totalFeesDeltaUsd = -expandDecimals(10, 30);

      const result = selectShouldRequestExternalSwapQuote(state);
      const inputs = selectExternalSwapInputs(state);

      // negative bps should be less than threshold
      expect(inputs?.internalSwapTotalFeeItem?.bps).toBeLessThan(swapPriceImpactForExternalSwapThresholdBps);
      expect(inputs?.internalSwapTotalFeeItem?.bps).toEqual(-83n);
      expect(result).toBe(true);
    });
  });

  describe("selectExternalSwapDesirability", () => {
    it("returns required when there is no internal swap route", () => {
      findSwapPathFn = vi.fn().mockReturnValue(undefined);

      const state = createMockState();

      expect(selectExternalSwapDesirability(state)).toBe("required");
    });

    it("returns optional when internal swap is available but below the threshold", () => {
      mockSwapPathStats.totalFeesDeltaUsd = -expandDecimals(10, 30);

      const state = createMockState();

      expect(selectExternalSwapDesirability(state)).toBe("optional");
    });

    it("returns not_wanted when internal swap is available and not better than the threshold", () => {
      const state = createMockState();

      expect(selectExternalSwapDesirability(state)).toBe("not_wanted");
    });
  });

  describe("selectIsExternalSwapDisabledByExpressSchema", () => {
    it("blocks external swap when express gas token conflicts with the swap to-token", () => {
      findSwapPathFn = vi.fn().mockReturnValue(undefined);

      const state = createMockState({
        settings: {
          ...defaultState.settings,
          expressOrdersEnabled: true,
          gasPaymentTokenAddress: tokensData.USDC.address,
        },
        features: {
          relayRouterEnabled: true,
          subaccountRelayRouterEnabled: true,
        },
      });

      expect(selectExternalSwapDesirability(state)).toBe("required");
      expect(selectIsExternalSwapDisabledByExpressSchema(state)).toBe(true);
      // a quote stored before the conflict appeared is not used
      expect(selectExternalSwapQuote(state)).toBeUndefined();
    });
  });

  describe("selectExternalSwapInputs", () => {
    it("should return undefined when swap is not needed", () => {
      const state = createMockState({
        tradebox: {
          ...defaultState.tradebox,
          fromTokenAddress: tokensData.USDC.address,
        },
      });
      const result = selectExternalSwapInputs(state);
      expect(result).toBeUndefined();
      expect(findSwapPathFn).not.toHaveBeenCalled();
    });

    it("should calculate swap inputs correctly", () => {
      const state = createMockState();
      const result = selectExternalSwapInputs(state);

      expect(result).toBeDefined();
      expect(result?.strategy).toBe("byFromValue");
      expect(result?.internalSwapTotalFeesDeltaUsd).toBe(mockSwapPathStats.totalFeesDeltaUsd);
      expect(findSwapPathFn).toHaveBeenCalled();

      expect(vi.mocked(tradeSelectors.makeSelectFindSwapPath)).toHaveBeenCalledWith(
        tokensData.ETH.address,
        tokensData.USDC.address
      );
    });

    it("uses byToValue strategy on swap tab when focusedInput is 'to'", () => {
      const state = createMockState({
        tradebox: {
          ...defaultState.tradebox,
          tradeType: TradeType.Swap,
          focusedInput: "to",
        },
      });
      const result = selectExternalSwapInputs(state);
      expect(result?.strategy).toBe("byToValue");
    });

    it("uses byFromValue on swap tab when focusedInput is 'from'", () => {
      const state = createMockState({
        tradebox: {
          ...defaultState.tradebox,
          tradeType: TradeType.Swap,
          focusedInput: "from",
        },
      });
      const result = selectExternalSwapInputs(state);
      expect(result?.strategy).toBe("byFromValue");
    });
  });

  describe("selectShouldRequestExternalSwapQuote — gates", () => {
    it("returns true for limit increase", () => {
      const state = createMockState({
        tradebox: { ...defaultState.tradebox, tradeMode: TradeMode.Limit },
      });
      mockSwapPathStats.totalFeesDeltaUsd = -expandDecimals(10, 30);
      expect(selectShouldRequestExternalSwapQuote(state)).toBe(true);
    });

    it("returns false for limit swap", () => {
      const state = createMockState({
        tradebox: { ...defaultState.tradebox, tradeType: TradeType.Swap, tradeMode: TradeMode.Limit },
      });
      mockSwapPathStats.totalFeesDeltaUsd = -expandDecimals(10, 30);
      expect(selectShouldRequestExternalSwapQuote(state)).toBe(false);
    });

    it("returns false when tradeMode is TWAP", () => {
      const state = createMockState({
        tradebox: { ...defaultState.tradebox, tradeMode: TradeMode.Twap },
      });
      mockSwapPathStats.totalFeesDeltaUsd = -expandDecimals(10, 30);
      expect(selectShouldRequestExternalSwapQuote(state)).toBe(false);
    });

    // NOTE: subaccount and express-schema gates require deeper state plumbing (subaccountState
    // structure, features flags) and createSelector-based selectors
    // can't be cleanly mocked with vi.spyOn — they're exercised in higher-level integration tests.
  });

  describe("selectExternalSwapIsLoading", () => {
    it("returns false when shouldRequest is false (e.g. no inputs)", () => {
      mockSwapPathStats.totalFeesDeltaUsd = -expandDecimals(10, 30);
      const state = createMockState({
        tradebox: { ...defaultState.tradebox, fromTokenInputValue: "0", toTokenInputValue: "0" },
      });
      expect(selectExternalSwapIsLoading(state as SyntheticsState)).toBe(false);
    });

    it("returns true when stored result key does not match current input (stale)", () => {
      mockSwapPathStats.totalFeesDeltaUsd = -expandDecimals(10, 30);

      const state = createMockState({
        externalSwap: {
          ...defaultState.externalSwap,
          requestResult: {
            status: "success",
            key: { structuralKey: "stale-key", amount: 1n },
            quote: mockBaseSwapQuote,
          },
        },
      });
      expect(selectExternalSwapIsLoading(state as SyntheticsState)).toBe(true);
    });

    it("returns true when no stored result at all", () => {
      mockSwapPathStats.totalFeesDeltaUsd = -expandDecimals(10, 30);
      const state = createMockState({
        externalSwap: { ...defaultState.externalSwap, requestResult: undefined },
      });
      expect(selectExternalSwapIsLoading(state as SyntheticsState)).toBe(true);
    });

    it("returns false when stored success result matches current input", () => {
      mockSwapPathStats.totalFeesDeltaUsd = -expandDecimals(10, 30);
      const state = createMockState();
      expect(selectExternalSwapIsLoading(state as SyntheticsState)).toBe(false);
    });

    it("returns false when stored failed result matches current input (no infinite loading)", () => {
      mockSwapPathStats.totalFeesDeltaUsd = -expandDecimals(10, 30);
      const inputs = selectExternalSwapInputs(createMockState()) as NonNullable<
        ReturnType<typeof selectExternalSwapInputs>
      >;
      const key = getExternalSwapRequestKey({
        fromTokenAddress: tokensData.ETH.address,
        toTokenAddress: tokensData.USDC.address,
        strategy: inputs.strategy,
        amountIn: inputs.amountIn,
        desiredAmountOut: undefined,
        slippage: DEFAULT_SLIPPAGE,
      })!;

      const state = createMockState({
        externalSwap: {
          ...defaultState.externalSwap,
          requestResult: { status: "failed", key },
        },
      });
      expect(selectExternalSwapIsLoading(state as SyntheticsState)).toBe(false);
    });
  });

  describe("selectIsWaitingForExternalSwapQuote", () => {
    it("returns false for optional external routing even when the quote is still loading", () => {
      mockSwapPathStats.totalFeesDeltaUsd = -expandDecimals(10, 30);

      const state = createMockState({
        externalSwap: {
          ...defaultState.externalSwap,
          requestResult: {
            status: "success",
            key: { structuralKey: "stale-key", amount: 1n },
            quote: mockBaseSwapQuote,
          },
        },
      });

      expect(selectExternalSwapDesirability(state)).toBe("optional");
      expect(selectExternalSwapIsLoading(state)).toBe(true);
      expect(selectIsWaitingForExternalSwapQuote(state)).toBe(false);
    });

    // the quote costs 5 of 1 200 USD (~42 bps); "optional" needs internal costs above 15 bps
    it.each([
      {
        name: "a size edit makes the quote in use stale",
        internalFeeBps: 100n,
        change: { toTokenInputValue: "1801" },
        desirability: "optional",
        isWaiting: true,
      },
      {
        name: "a size edit makes a quote the internal route beats stale",
        internalFeeBps: 30n,
        change: { toTokenInputValue: "1801" },
        desirability: "optional",
        isWaiting: false,
      },
      {
        name: "a slippage edit makes the quote in use stale",
        internalFeeBps: 100n,
        change: { allowedSlippage: 150 },
        desirability: "optional",
        isWaiting: true,
      },
    ])("waits for the aggregator quote when $name TRD-202", ({ internalFeeBps, change, desirability, isWaiting }) => {
      const before = createMockState({ tradebox: { ...defaultState.tradebox, focusedInput: "to" } });
      const inputs = selectExternalSwapInputs(before)!;
      mockSwapPathStats.totalFeesDeltaUsd = -(inputs.internalSwapAmounts.usdIn * internalFeeBps) / 10_000n;

      const key = getExternalSwapRequestKey({
        fromTokenAddress: tokensData.ETH.address,
        toTokenAddress: tokensData.USDC.address,
        strategy: inputs.strategy,
        amountIn: inputs.amountIn,
        desiredAmountOut: undefined,
        slippage: DEFAULT_SLIPPAGE,
        inputsKey: selectExternalSwapRequestInputsKey(before),
      })!;

      const after = createMockState({
        tradebox: { ...defaultState.tradebox, focusedInput: "to", ...change },
        externalSwap: {
          ...defaultState.externalSwap,
          requestResult: { status: "success", key, quote: mockBaseSwapQuote },
        },
      });

      expect(selectExternalSwapDesirability(after)).toBe(desirability);
      expect(selectIsWaitingForExternalSwapQuote(after)).toBe(isWaiting);
    });

    it("returns true when external routing is required and the quote is still loading", () => {
      findSwapPathFn = vi.fn().mockReturnValue(undefined);

      const state = createMockState({
        externalSwap: {
          ...defaultState.externalSwap,
          requestResult: undefined,
        },
      });

      expect(selectExternalSwapDesirability(state)).toBe("required");
      expect(selectIsWaitingForExternalSwapQuote(state)).toBe(true);
    });
  });

  describe("selectExternalSwapQuote — gates", () => {
    beforeEach(() => {
      mockSwapPathStats.totalFeesDeltaUsd = -expandDecimals(10, 30);
    });

    it("returns undefined when stored result is failed (even with matching key)", () => {
      const inputs = selectExternalSwapInputs(createMockState()) as NonNullable<
        ReturnType<typeof selectExternalSwapInputs>
      >;
      const key = getExternalSwapRequestKey({
        fromTokenAddress: tokensData.ETH.address,
        toTokenAddress: tokensData.USDC.address,
        strategy: inputs.strategy,
        amountIn: inputs.amountIn,
        desiredAmountOut: undefined,
        slippage: DEFAULT_SLIPPAGE,
      })!;

      const state = createMockState({
        externalSwap: {
          ...defaultState.externalSwap,
          requestResult: { status: "failed", key },
        },
      });
      expect(selectExternalSwapQuote(state as SyntheticsState)).toBeUndefined();
    });

    it("returns undefined when stored success result key is stale", () => {
      const state = createMockState({
        externalSwap: {
          ...defaultState.externalSwap,
          requestResult: {
            status: "success",
            key: { structuralKey: "stale-key", amount: 1n },
            quote: mockBaseSwapQuote,
          },
        },
      });
      expect(selectExternalSwapQuote(state as SyntheticsState)).toBeUndefined();
    });
  });

  describe("fallback latch with required external route", () => {
    it("keeps desirability required when the latch is set but there is no internal route", () => {
      findSwapPathFn = vi.fn().mockReturnValue(undefined);

      const state = createMockState({
        externalSwap: { ...defaultState.externalSwap, shouldFallbackToInternalSwap: true },
      });

      expect(selectExternalSwapDesirability(state)).toBe("required");
    });

    it("downgrades optional desirability to not_wanted when the latch is set", () => {
      mockSwapPathStats.totalFeesDeltaUsd = -expandDecimals(10, 30);

      const state = createMockState({
        externalSwap: { ...defaultState.externalSwap, shouldFallbackToInternalSwap: true },
      });

      expect(selectExternalSwapDesirability(state)).toBe("not_wanted");
    });

    it("keeps requesting quotes for a required route when the latch is set", () => {
      findSwapPathFn = vi.fn().mockReturnValue(undefined);

      const state = createMockState({
        externalSwap: { ...defaultState.externalSwap, shouldFallbackToInternalSwap: true },
      });

      expect(selectShouldRequestExternalSwapQuote(state)).toBe(true);
    });

    it("returns the quote for a required route when the latch is set", () => {
      findSwapPathFn = vi.fn().mockReturnValue(undefined);

      const state = createMockState({
        externalSwap: { ...defaultState.externalSwap, shouldFallbackToInternalSwap: true },
      });

      expect(selectExternalSwapQuote(state as SyntheticsState)).toEqual(mockBaseSwapQuote);
    });
  });

  describe("selectRawExternalSwapDesirability", () => {
    it("ignores the trade mode gate: returns required for Limit when there is no internal route", () => {
      findSwapPathFn = vi.fn().mockReturnValue(undefined);

      const state = createMockState({
        tradebox: { ...defaultState.tradebox, tradeMode: TradeMode.Limit },
      });

      expect(selectRawExternalSwapDesirability(state)).toBe("required");
      expect(selectExternalSwapDesirability(state)).toBe("required");
    });

    it("keeps the trade mode gate for limit swaps", () => {
      findSwapPathFn = vi.fn().mockReturnValue(undefined);

      const state = createMockState({
        tradebox: { ...defaultState.tradebox, tradeType: TradeType.Swap, tradeMode: TradeMode.Limit },
      });

      expect(selectExternalSwapDesirability(state)).toBe("not_wanted");
    });
  });

  describe("selectExternalSwapBlockReason", () => {
    it("returns undefined when an external swap is not wanted at all", () => {
      const state = createMockState();

      expect(selectRawExternalSwapDesirability(state)).toBe("not_wanted");
      expect(selectExternalSwapBlockReason(state)).toBeUndefined();
    });

    it("returns undefined when external swaps are disabled by the dev setting", () => {
      findSwapPathFn = vi.fn().mockReturnValue(undefined);

      const state = createMockState({
        settings: { ...defaultState.settings, externalSwapsEnabled: false },
      });

      expect(selectExternalSwapBlockReason(state)).toBeUndefined();
    });

    it("returns orderTypeNotSupported for TWAP when the external route is required", () => {
      findSwapPathFn = vi.fn().mockReturnValue(undefined);

      const state = createMockState({
        tradebox: { ...defaultState.tradebox, tradeMode: TradeMode.Twap },
      });

      expect(selectExternalSwapBlockReason(state)).toBe("orderTypeNotSupported");
    });

    it("does not block limit increase by order type even when the failure latch is set", () => {
      findSwapPathFn = vi.fn().mockReturnValue(undefined);

      const state = createMockState({
        tradebox: { ...defaultState.tradebox, tradeMode: TradeMode.Limit },
        externalSwap: { ...defaultState.externalSwap, shouldFallbackToInternalSwap: true },
      });

      expect(selectExternalSwapBlockReason(state)).toBeUndefined();
    });

    it("returns orderTypeNotSupported for limit swaps", () => {
      findSwapPathFn = vi.fn().mockReturnValue(undefined);

      const state = createMockState({
        tradebox: { ...defaultState.tradebox, tradeType: TradeType.Swap, tradeMode: TradeMode.Limit },
      });

      expect(selectExternalSwapBlockReason(state)).toBe("orderTypeNotSupported");
    });

    it("returns gasTokenConflict when the express gas token matches the swap to-token", () => {
      findSwapPathFn = vi.fn().mockReturnValue(undefined);

      const state = createMockState({
        settings: {
          ...defaultState.settings,
          expressOrdersEnabled: true,
          gasPaymentTokenAddress: tokensData.USDC.address,
        },
        features: {
          relayRouterEnabled: true,
          subaccountRelayRouterEnabled: true,
        },
      });

      expect(selectExternalSwapBlockReason(state)).toBe("gasTokenConflict");
    });

    it("prioritizes gasTokenConflict over the failure latch", () => {
      findSwapPathFn = vi.fn().mockReturnValue(undefined);

      const state = createMockState({
        settings: {
          ...defaultState.settings,
          expressOrdersEnabled: true,
          gasPaymentTokenAddress: tokensData.USDC.address,
        },
        features: {
          relayRouterEnabled: true,
          subaccountRelayRouterEnabled: true,
        },
        externalSwap: { ...defaultState.externalSwap, shouldFallbackToInternalSwap: true },
      });

      expect(selectExternalSwapBlockReason(state)).toBe("gasTokenConflict");
    });

    it("returns temporarilyDisabledByFailure for an optional route paused by the latch", () => {
      mockSwapPathStats.totalFeesDeltaUsd = -expandDecimals(10, 30);

      const state = createMockState({
        externalSwap: { ...defaultState.externalSwap, shouldFallbackToInternalSwap: true },
      });

      expect(selectRawExternalSwapDesirability(state)).toBe("optional");
      expect(selectExternalSwapBlockReason(state)).toBe("temporarilyDisabledByFailure");
    });

    it("returns noRouteFound when the aggregator request failed for the current inputs", () => {
      findSwapPathFn = vi.fn().mockReturnValue(undefined);

      const inputs = selectExternalSwapInputs(createMockState()) as NonNullable<
        ReturnType<typeof selectExternalSwapInputs>
      >;
      const key = getExternalSwapRequestKey({
        fromTokenAddress: tokensData.ETH.address,
        toTokenAddress: tokensData.USDC.address,
        strategy: inputs.strategy,
        amountIn: inputs.amountIn,
        desiredAmountOut: undefined,
        slippage: DEFAULT_SLIPPAGE,
      })!;

      const state = createMockState({
        externalSwap: { ...defaultState.externalSwap, requestResult: { status: "failed", key } },
      });

      expect(selectExternalSwapBlockReason(state)).toBe("noRouteFound");
    });

    it("returns noRouteFound (not temporarilyDisabledByFailure) for a required route with the latch set", () => {
      findSwapPathFn = vi.fn().mockReturnValue(undefined);

      const inputs = selectExternalSwapInputs(createMockState()) as NonNullable<
        ReturnType<typeof selectExternalSwapInputs>
      >;
      const key = getExternalSwapRequestKey({
        fromTokenAddress: tokensData.ETH.address,
        toTokenAddress: tokensData.USDC.address,
        strategy: inputs.strategy,
        amountIn: inputs.amountIn,
        desiredAmountOut: undefined,
        slippage: DEFAULT_SLIPPAGE,
      })!;

      const state = createMockState({
        externalSwap: {
          ...defaultState.externalSwap,
          shouldFallbackToInternalSwap: true,
          requestResult: { status: "failed", key },
        },
      });

      expect(selectRawExternalSwapDesirability(state)).toBe("required");
      expect(selectExternalSwapBlockReason(state)).toBe("noRouteFound");
    });

    it("returns undefined for a required route with the latch set while the quote is usable", () => {
      findSwapPathFn = vi.fn().mockReturnValue(undefined);

      const state = createMockState({
        externalSwap: { ...defaultState.externalSwap, shouldFallbackToInternalSwap: true },
      });

      expect(selectExternalSwapQuote(state as SyntheticsState)).toEqual(mockBaseSwapQuote);
      expect(selectExternalSwapBlockReason(state)).toBeUndefined();
    });

    it("returns undefined while the required quote is still loading", () => {
      findSwapPathFn = vi.fn().mockReturnValue(undefined);

      const state = createMockState({
        externalSwap: { ...defaultState.externalSwap, requestResult: undefined },
      });

      expect(selectExternalSwapBlockReason(state)).toBeUndefined();
    });

    it("returns undefined when a usable quote is available", () => {
      findSwapPathFn = vi.fn().mockReturnValue(undefined);

      const state = createMockState();

      expect(selectExternalSwapQuote(state as SyntheticsState)).toEqual(mockBaseSwapQuote);
      expect(selectExternalSwapBlockReason(state)).toBeUndefined();
    });
  });
});

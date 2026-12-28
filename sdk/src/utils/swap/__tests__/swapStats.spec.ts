import { describe, expect, it } from "vitest";

import { USD_DECIMALS } from "configs/factors";
import { NATIVE_TOKEN_ADDRESS } from "configs/tokens";
import { mockMarketsInfoData as createMockMarketsInfoData, mockTokensData, usdToToken } from "test/mock";
import type { MarketInfo, MarketsInfoData } from "utils/markets/types";
import { expandDecimals } from "utils/numbers";
import { SwapPricingType } from "utils/orders/types";
import {
  getIsMaxPnlFactorExceededForSwap,
  getSwapPathOutputAddresses,
  getSwapPathStats,
  getSwapStats,
} from "utils/swap/swapStats";

const someWrappedToken = "0x0000000000000000000000000000000000000001";
const someNativeToken = "0x0000000000000000000000000000000000000000";
const unrelatedToken = "0x0000000000000000000000000000000000000002";

const marketA = "0x0000000000000000000000000000000000000003";
const marketB = "0x0000000000000000000000000000000000000004";

const mockMarketsInfoData = {
  [marketA]: {
    longToken: {
      address: someWrappedToken,
    },
    shortToken: {
      address: unrelatedToken,
    },
  },
  [marketB]: {
    longToken: {
      address: unrelatedToken,
    },
    shortToken: {
      address: someWrappedToken,
    },
  },
} as unknown as MarketsInfoData;

describe("getSwapPathOutputAddresses", () => {
  type Input = Parameters<typeof getSwapPathOutputAddresses>[0];

  it("increase, pay native, collateral wrapped, swap empty", () => {
    const input: Input = {
      marketsInfoData: mockMarketsInfoData,
      swapPath: [],
      initialCollateralAddress: someWrappedToken,
      isIncrease: true,
      shouldUnwrapNativeToken: true,
      wrappedNativeTokenAddress: someWrappedToken,
    };

    const result = getSwapPathOutputAddresses(input);

    expect(result).toEqual({
      outTokenAddress: someWrappedToken,
      outMarketAddress: undefined,
    });
  });

  it("increase, pay native, collateral unrelated", () => {
    const input: Input = {
      marketsInfoData: mockMarketsInfoData,
      swapPath: [marketA],
      initialCollateralAddress: someWrappedToken,
      isIncrease: true,
      shouldUnwrapNativeToken: true,
      wrappedNativeTokenAddress: someWrappedToken,
    };

    const result = getSwapPathOutputAddresses(input);

    expect(result).toEqual({
      outTokenAddress: unrelatedToken,
      outMarketAddress: undefined,
    });
  });

  it("increase, pay wrapped, collateral wrapped, swap empty", () => {
    const input: Input = {
      marketsInfoData: mockMarketsInfoData,
      swapPath: [],
      initialCollateralAddress: someWrappedToken,
      isIncrease: true,
      shouldUnwrapNativeToken: false,
      wrappedNativeTokenAddress: someWrappedToken,
    };

    const result = getSwapPathOutputAddresses(input);

    expect(result).toEqual({
      outTokenAddress: someWrappedToken,
      outMarketAddress: undefined,
    });
  });

  it("increase, pay wrapped, collateral unrelated", () => {
    const input: Input = {
      marketsInfoData: mockMarketsInfoData,
      swapPath: [marketA],
      initialCollateralAddress: someWrappedToken,
      isIncrease: true,
      shouldUnwrapNativeToken: false,
      wrappedNativeTokenAddress: someWrappedToken,
    };

    const result = getSwapPathOutputAddresses(input);

    expect(result).toEqual({
      outTokenAddress: unrelatedToken,
      outMarketAddress: undefined,
    });
  });

  it("increase, pay unrelated, collateral unrelated, swap empty", () => {
    const input: Input = {
      marketsInfoData: mockMarketsInfoData,
      swapPath: [],
      initialCollateralAddress: unrelatedToken,
      isIncrease: true,
      shouldUnwrapNativeToken: false,
      wrappedNativeTokenAddress: someWrappedToken,
    };

    const result = getSwapPathOutputAddresses(input);

    expect(result).toEqual({
      outTokenAddress: unrelatedToken,
      outMarketAddress: undefined,
    });
  });

  it("increase, pay native, collateral wrapped, swap NOT empty", () => {
    const input: Input = {
      marketsInfoData: mockMarketsInfoData,
      swapPath: [marketB, marketA],
      initialCollateralAddress: someWrappedToken,
      isIncrease: true,
      shouldUnwrapNativeToken: true,
      wrappedNativeTokenAddress: someWrappedToken,
    };

    const result = getSwapPathOutputAddresses(input);

    expect(result).toEqual({
      outTokenAddress: someWrappedToken,
      outMarketAddress: undefined,
    });
  });

  it("decrease, pay native, collateral wrapped, swap empty", () => {
    const input: Input = {
      marketsInfoData: mockMarketsInfoData,
      swapPath: [],
      initialCollateralAddress: someWrappedToken,
      isIncrease: false,
      shouldUnwrapNativeToken: true,
      wrappedNativeTokenAddress: someWrappedToken,
    };

    const result = getSwapPathOutputAddresses(input);

    expect(result).toEqual({
      outTokenAddress: someNativeToken,
      outMarketAddress: undefined,
    });
  });

  it("decrease, pay native, collateral unrelated", () => {
    const input: Input = {
      marketsInfoData: mockMarketsInfoData,
      swapPath: [marketA],
      initialCollateralAddress: someWrappedToken,
      isIncrease: false,
      shouldUnwrapNativeToken: true,
      wrappedNativeTokenAddress: someWrappedToken,
    };

    const result = getSwapPathOutputAddresses(input);

    expect(result).toEqual({
      outTokenAddress: unrelatedToken,
      outMarketAddress: undefined,
    });
  });

  it("decrease, pay wrapped, collateral wrapped, swap empty", () => {
    const input: Input = {
      marketsInfoData: mockMarketsInfoData,
      swapPath: [],
      initialCollateralAddress: someWrappedToken,
      isIncrease: false,
      shouldUnwrapNativeToken: false,
      wrappedNativeTokenAddress: someWrappedToken,
    };

    const result = getSwapPathOutputAddresses(input);

    expect(result).toEqual({
      outTokenAddress: someWrappedToken,
      outMarketAddress: undefined,
    });
  });

  it("decrease, pay wrapped, collateral unrelated", () => {
    const input: Input = {
      marketsInfoData: mockMarketsInfoData,
      swapPath: [marketA],
      initialCollateralAddress: someWrappedToken,
      isIncrease: false,
      shouldUnwrapNativeToken: false,
      wrappedNativeTokenAddress: someWrappedToken,
    };

    const result = getSwapPathOutputAddresses(input);

    expect(result).toEqual({
      outTokenAddress: unrelatedToken,
      outMarketAddress: undefined,
    });
  });

  it("decrease, pay unrelated, collateral unrelated, swap empty", () => {
    const input: Input = {
      marketsInfoData: mockMarketsInfoData,
      swapPath: [],
      initialCollateralAddress: unrelatedToken,
      isIncrease: false,
      shouldUnwrapNativeToken: false,
      wrappedNativeTokenAddress: someWrappedToken,
    };

    const result = getSwapPathOutputAddresses(input);

    expect(result).toEqual({
      outTokenAddress: unrelatedToken,
      outMarketAddress: undefined,
    });
  });

  it("decreases, pay native, collateral wrapped, swap NOT empty", () => {
    const input: Input = {
      marketsInfoData: mockMarketsInfoData,
      swapPath: [marketB, marketA],
      initialCollateralAddress: someWrappedToken,
      isIncrease: false,
      shouldUnwrapNativeToken: true,
      wrappedNativeTokenAddress: someWrappedToken,
    };

    const result = getSwapPathOutputAddresses(input);

    expect(result).toEqual({
      outTokenAddress: someNativeToken,
      outMarketAddress: undefined,
    });
  });
});

describe("getSwapPathStats", () => {
  const marketKeys = ["ETH-WETH-USDC", "BTC-BTC-USDC", "BTC-BTC-WETH"];
  const tokensData = mockTokensData({
    ETH: {
      isNative: true,
      wrappedAddress: "WETH",
    },
    WETH: {
      ...mockTokensData().ETH,
      wrappedAddress: undefined,
      address: "WETH",
      isWrapped: true,
      isNative: false,
    },
    USDC: {
      isNative: false,
    },
    BTC: {
      isNative: false,
    },
  });
  const testMarketsInfoData = createMockMarketsInfoData(tokensData, marketKeys, {
    "ETH-WETH-USDC": {
      longPoolAmount: usdToToken(100_000, tokensData.WETH),
      shortPoolAmount: usdToToken(100_000, tokensData.USDC),
    },
    "BTC-BTC-USDC": {
      longPoolAmount: usdToToken(100_000, tokensData.BTC),
      shortPoolAmount: usdToToken(100_000, tokensData.USDC),
    },
    "BTC-BTC-WETH": {
      longPoolAmount: usdToToken(100_000, tokensData.BTC),
      shortPoolAmount: usdToToken(100_000, tokensData.WETH),
    },
  });

  const dollar = 10n ** BigInt(USD_DECIMALS);

  it("returns undefined for empty swap path", () => {
    const result = getSwapPathStats({
      marketsInfoData: testMarketsInfoData,
      swapPath: [],
      initialCollateralAddress: tokensData.ETH.address,
      wrappedNativeTokenAddress: tokensData.WETH.address,
      usdIn: 100n * dollar,
      shouldUnwrapNativeToken: false,
      shouldApplyPriceImpact: true,
      swapPricingType: SwapPricingType.Swap,
    });

    expect(result).toBeUndefined();
  });

  it("calculates stats for single-hop swap", () => {
    const result = getSwapPathStats({
      marketsInfoData: testMarketsInfoData,
      swapPath: ["ETH-WETH-USDC"],
      initialCollateralAddress: tokensData.ETH.wrappedAddress!,
      wrappedNativeTokenAddress: tokensData.WETH.address,
      usdIn: 100n * dollar,
      shouldUnwrapNativeToken: false,
      shouldApplyPriceImpact: true,
      swapPricingType: SwapPricingType.Swap,
    });

    expect(result).toBeDefined();
    expect(result?.swapPath).toEqual(["ETH-WETH-USDC"]);
    expect(result?.swapSteps).toHaveLength(1);
    expect(result?.tokenInAddress).toBe(tokensData.ETH.wrappedAddress!);
    expect(result?.tokenOutAddress).toBe(tokensData.USDC.address);
    expect(result?.targetMarketAddress).toBe("ETH-WETH-USDC");
    expect(result?.usdOut).toBeLessThan(100n * dollar); // Due to fees and price impact
    expect(result?.totalSwapFeeUsd).toBeGreaterThan(0n);
    expect(result?.totalSwapPriceImpactDeltaUsd).toBeLessThan(0n); // Negative impact
    expect(result?.totalFeesDeltaUsd).toBeLessThan(0n); // Total fees are negative
  });

  it("calculates stats for multi-hop swap", () => {
    const result = getSwapPathStats({
      marketsInfoData: testMarketsInfoData,
      swapPath: ["BTC-BTC-WETH", "BTC-BTC-USDC"],
      initialCollateralAddress: tokensData.ETH.wrappedAddress!,
      wrappedNativeTokenAddress: tokensData.WETH.address,
      usdIn: 100n * dollar,
      shouldUnwrapNativeToken: false,
      shouldApplyPriceImpact: true,
      swapPricingType: SwapPricingType.Swap,
    });

    expect(result).toBeDefined();
    expect(result?.swapPath).toEqual(["BTC-BTC-WETH", "BTC-BTC-USDC"]);
    expect(result?.swapSteps).toHaveLength(2);
    expect(result?.tokenInAddress).toBe(tokensData.ETH.wrappedAddress!);
    expect(result?.tokenOutAddress).toBe(tokensData.USDC.address);
    expect(result?.targetMarketAddress).toBe("BTC-BTC-USDC");
    expect(result?.usdOut).toBeLessThan(100n * dollar); // Due to fees and price impact
    expect(result?.totalSwapFeeUsd).toBeGreaterThan(0n);
    expect(result?.totalSwapPriceImpactDeltaUsd).toBeLessThan(0n); // Negative impact
    expect(result?.totalFeesDeltaUsd).toBeLessThan(0n); // Total fees are negative
  });

  it("handles native token unwrapping", () => {
    const result = getSwapPathStats({
      marketsInfoData: testMarketsInfoData,
      swapPath: ["ETH-WETH-USDC"],
      initialCollateralAddress: tokensData.USDC.address,
      wrappedNativeTokenAddress: tokensData.WETH.address,
      usdIn: 100n * dollar,
      shouldUnwrapNativeToken: true,
      shouldApplyPriceImpact: true,
      swapPricingType: SwapPricingType.Swap,
    });

    expect(result).toBeDefined();
    expect(result?.tokenOutAddress).toBe(NATIVE_TOKEN_ADDRESS);
  });

  it("handles non-existent market in path", () => {
    const result = getSwapPathStats({
      marketsInfoData: testMarketsInfoData,
      swapPath: ["NONEXISTENT-MARKET"],
      initialCollateralAddress: tokensData.ETH.address,
      wrappedNativeTokenAddress: tokensData.WETH.address,
      usdIn: 100n * dollar,
      shouldUnwrapNativeToken: false,
      shouldApplyPriceImpact: true,
      swapPricingType: SwapPricingType.Swap,
    });

    expect(result).toBeUndefined();
  });

  it("applies price impact when shouldApplyPriceImpact is true", () => {
    const resultWithImpact = getSwapPathStats({
      marketsInfoData: testMarketsInfoData,
      swapPath: ["ETH-WETH-USDC"],
      initialCollateralAddress: tokensData.ETH.wrappedAddress!,
      wrappedNativeTokenAddress: tokensData.WETH.address,
      usdIn: 100n * dollar,
      shouldUnwrapNativeToken: false,
      shouldApplyPriceImpact: true,
      swapPricingType: SwapPricingType.Swap,
    });

    const resultWithoutImpact = getSwapPathStats({
      marketsInfoData: testMarketsInfoData,
      swapPath: ["ETH-WETH-USDC"],
      initialCollateralAddress: tokensData.ETH.wrappedAddress!,
      wrappedNativeTokenAddress: tokensData.WETH.address,
      usdIn: 100n * dollar,
      shouldUnwrapNativeToken: false,
      shouldApplyPriceImpact: false,
      swapPricingType: SwapPricingType.Swap,
    });

    if (!resultWithImpact || !resultWithoutImpact) {
      throw new Error("Results should be defined");
    }

    expect(resultWithImpact.usdOut).toBeLessThan(resultWithoutImpact.usdOut);
  });

  it("accumulates fees and price impact across multiple hops", () => {
    const result = getSwapPathStats({
      marketsInfoData: testMarketsInfoData,
      swapPath: ["BTC-BTC-WETH", "BTC-BTC-USDC"],
      initialCollateralAddress: tokensData.ETH.wrappedAddress!,
      wrappedNativeTokenAddress: tokensData.WETH.address,
      usdIn: 100n * dollar,
      shouldUnwrapNativeToken: false,
      shouldApplyPriceImpact: true,
      swapPricingType: SwapPricingType.Swap,
    });

    expect(result).toBeDefined();
    expect(result?.swapSteps).toHaveLength(2);

    if (!result) {
      throw new Error("Result should be defined");
    }

    // Total fees should be sum of individual step fees
    const totalFeesFromSteps = result.swapSteps.reduce((sum, step) => sum + step.swapFeeUsd, 0n);
    expect(result.totalSwapFeeUsd).toBe(totalFeesFromSteps);

    // Total price impact should be sum of individual step impacts
    const totalImpactFromSteps = result.swapSteps.reduce((sum, step) => sum + step.priceImpactDeltaUsd, 0n);
    expect(result.totalSwapPriceImpactDeltaUsd).toBe(totalImpactFromSteps);

    // Total fees delta should be negative (fees reduce output)
    expect(result.totalFeesDeltaUsd).toBeLessThan(0n);
  });

  it("gives the next market the tokens the previous one paid out, at their min price like the contract TRD-244", () => {
    const btcMinPrice = expandDecimals(19_990, 30);
    const spreadTokensData = {
      ...tokensData,
      BTC: { ...tokensData.BTC, prices: { minPrice: btcMinPrice, maxPrice: expandDecimals(20_010, 30) } },
    };
    const marketsInfoData = createMockMarketsInfoData(spreadTokensData, ["BTC-BTC-WETH", "BTC-BTC-USDC"], {
      "BTC-BTC-WETH": {
        longPoolAmount: usdToToken(100_000, spreadTokensData.BTC),
        shortPoolAmount: usdToToken(100_000, tokensData.WETH),
      },
      "BTC-BTC-USDC": {
        longPoolAmount: usdToToken(100_000, spreadTokensData.BTC),
        shortPoolAmount: usdToToken(100_000, tokensData.USDC),
      },
    });

    const result = getSwapPathStats({
      marketsInfoData,
      swapPath: ["BTC-BTC-WETH", "BTC-BTC-USDC"],
      initialCollateralAddress: tokensData.WETH.address,
      wrappedNativeTokenAddress: tokensData.WETH.address,
      usdIn: 1_000n * dollar,
      shouldUnwrapNativeToken: false,
      shouldApplyPriceImpact: true,
      swapPricingType: SwapPricingType.Swap,
    });
    const [firstStep, secondStep] = result!.swapSteps;

    expect(secondStep.amountIn).toBe(firstStep.amountOut);
  });

  it("returns undefined when swap path contains market unrelated to initial collateral token", () => {
    const result = getSwapPathStats({
      marketsInfoData: testMarketsInfoData,
      swapPath: ["BTC-BTC-USDC"], // A market that doesn't contain WETH
      initialCollateralAddress: tokensData.ETH.wrappedAddress!, // WETH
      wrappedNativeTokenAddress: tokensData.WETH.address,
      usdIn: 100n * dollar,
      shouldUnwrapNativeToken: false,
      shouldApplyPriceImpact: true,
      swapPricingType: SwapPricingType.Swap,
    });

    expect(result).toBeUndefined();
  });
});

describe("getIsMaxPnlFactorExceededForSwap", () => {
  const marketKey = "BTC-BTC-USDC";
  const tokensData = mockTokensData();
  const usdcWithSpreadTokensData = mockTokensData({
    USDC: { prices: { minPrice: expandDecimals(9, 29), maxPrice: expandDecimals(11, 29) } },
  });

  // $1000 in each pool, shorts opened at $600 hold BTC worth $500: +$100 short pnl, no long pnl
  const buildMarketInfo = (overrides: Partial<MarketInfo>, tokens = tokensData) =>
    createMockMarketsInfoData(tokens, [marketKey], {
      [marketKey]: {
        longPoolAmount: usdToToken(1000, tokens.BTC),
        shortPoolAmount: usdToToken(1000, tokens.USDC),
        shortInterestUsd: expandDecimals(600, USD_DECIMALS),
        shortInterestInTokens: usdToToken(500, tokens.BTC),
        longInterestUsd: expandDecimals(500, USD_DECIMALS),
        longInterestInTokens: usdToToken(500, tokens.BTC),
        maxPnlFactorForDepositsLong: expandDecimals(5, 29),
        maxPnlFactorForDepositsShort: expandDecimals(5, 29),
        maxPnlFactorForWithdrawalsLong: expandDecimals(5, 29),
        maxPnlFactorForWithdrawalsShort: expandDecimals(5, 29),
        ...overrides,
      },
    })[marketKey]!;

  // SwapUtils._validateMaxPnl of gmx-synthetics 973adf75: before and after the pool amounts change, the positive pnl
  // of each side stays within MAX_PNL_FACTOR_FOR_WITHDRAWALS of the side's pool at the min price. The token-in pool
  // only grows, so its check before the swap decides
  it.each([
    {
      name: "the token-out pool over the withdrawals cap after the payout",
      isLong: true,
      payoutUsd: 500,
      overrides: { maxPnlFactorForWithdrawalsShort: expandDecimals(1, 29) },
      expected: true,
    },
    {
      name: "the long token-out pool over the withdrawals cap after the payout",
      isLong: false,
      payoutUsd: 500,
      overrides: {
        longInterestUsd: expandDecimals(400, USD_DECIMALS),
        maxPnlFactorForWithdrawalsLong: expandDecimals(15, 28),
      },
      expected: true,
    },
    {
      name: "the token-out pool within the withdrawals cap",
      isLong: true,
      payoutUsd: 500,
      overrides: {},
      expected: false,
    },
    {
      name: "the token-in pool over its withdrawals cap before the swap",
      isLong: false,
      payoutUsd: 100,
      overrides: { maxPnlFactorForWithdrawalsShort: expandDecimals(5, 28) },
      expected: true,
    },
    {
      name: "the token-in pool over its deposits cap only",
      isLong: false,
      payoutUsd: 100,
      overrides: { maxPnlFactorForDepositsShort: expandDecimals(5, 28) },
      expected: false,
    },
    {
      name: "a loss on the other collateral that does not offset the positive pnl",
      isLong: true,
      payoutUsd: 0,
      overrides: {
        shortInterestUsdUsingShortToken: expandDecimals(400, USD_DECIMALS),
        shortInterestInTokensUsingShortToken: usdToToken(200, tokensData.BTC),
        shortInterestUsdUsingLongToken: expandDecimals(200, USD_DECIMALS),
        shortInterestInTokensUsingLongToken: usdToToken(300, tokensData.BTC),
        maxPnlFactorForWithdrawalsShort: expandDecimals(15, 28),
      },
      expected: true,
    },
    {
      name: "a pool valued at the min price of its token",
      isLong: true,
      payoutUsd: 0,
      overrides: { shortPoolAmount: expandDecimals(1000, 6), maxPnlFactorForWithdrawalsShort: expandDecimals(105, 27) },
      tokens: usdcWithSpreadTokensData,
      expected: true,
    },
    { name: "an emptied token-out pool", isLong: true, payoutUsd: 1000, overrides: {}, expected: false },
  ])("$name: $expected", ({ isLong, payoutUsd, overrides, tokens, expected }) => {
    const marketInfo = buildMarketInfo(overrides, tokens);
    const tokenOut = isLong ? marketInfo.shortToken : marketInfo.longToken;

    expect(
      getIsMaxPnlFactorExceededForSwap({
        marketInfo,
        isLong,
        usdIn: expandDecimals(payoutUsd, USD_DECIMALS),
        poolAmountOut: usdToToken(payoutUsd, tokenOut),
      })
    ).toBe(expected);
  });

  it("checks the pool after the payout net of the swap fee and the negative impact TRD-255", () => {
    // a 1% fee and a $10 negative impact: the USDC pool pays $485 of the $500 swapped in, short pnl factor
    // 100 / 515 = 0.1942; the fee alone would leave 0.1980, the whole $500 0.2
    const swap = (maxPnlFactorForWithdrawalsShort: bigint) =>
      getSwapStats({
        marketInfo: buildMarketInfo({
          swapFeeFactorForBalanceWasNotImproved: expandDecimals(1, 28),
          swapImpactFactorNegative: expandDecimals(1, 25),
          maxPnlFactorForWithdrawalsShort,
        }),
        tokenInAddress: "BTC",
        tokenOutAddress: "USDC",
        usdIn: expandDecimals(500, USD_DECIMALS),
        shouldApplyPriceImpact: true,
        swapPricingType: SwapPricingType.Swap,
      });

    expect(swap(expandDecimals(195, 27)).isOutMaxFactor).toBeFalsy();
    expect(swap(expandDecimals(193, 27)).isOutMaxFactor).toBe(true);
  });
});

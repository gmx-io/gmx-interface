// @vitest-shared-worker
import { parseUnits } from "viem";
import { describe, expect, it } from "vitest";

import { GlvInfo, MarketInfo, getAvailableUsdLiquidityForCollateral } from "domain/synthetics/markets";
import { TokenData } from "domain/synthetics/tokens";
import { ERC20Address } from "domain/tokens";
import { ARBITRUM } from "sdk/configs/chains";
import { bigMath } from "sdk/utils/bigmath";
import { SwapPricingType } from "sdk/utils/orders/types";
import { getSwapPathStats } from "sdk/utils/swap/swapStats";
import { FindSwapPath } from "sdk/utils/trade/types";

import { getGmSwapError } from "../validation";
import { getWithdrawalAmounts } from "../withdrawal";
import { MARKET_INFO_FIXTURE } from "./fixtures";

const USDG_TOKEN: TokenData = {
  name: "Global Dollar",
  symbol: "USDG",
  decimals: 6,
  address: "0x004B506865409877C9fA29bfb1ebA929984B9bbC",
  isStable: true,
  prices: { minPrice: parseUnits("1", 30), maxPrice: parseUnits("1", 30) },
};

const USDG_MARKET_INFO: MarketInfo = {
  ...MARKET_INFO_FIXTURE,
  name: "ETH/USD [USDG-USDG]",
  longTokenAddress: USDG_TOKEN.address,
  shortTokenAddress: USDG_TOKEN.address,
  longToken: USDG_TOKEN,
  shortToken: USDG_TOKEN,
  isSameCollaterals: true,
  longPoolAmount: parseUnits("500000", 6),
  shortPoolAmount: parseUnits("500000", 6),
  poolValueMax: parseUnits("1000000", 30),
  swapFeeFactorForBalanceWasImproved: 0n,
  swapFeeFactorForBalanceWasNotImproved: 0n,
  withdrawalFeeFactorBalanceWasImproved: parseUnits("0.0005", 30),
  withdrawalFeeFactorBalanceWasNotImproved: parseUnits("0.0007", 30),
};

const USDG_MARKET_TOKEN: TokenData = {
  name: "GM",
  symbol: "GM",
  decimals: 18,
  address: USDG_MARKET_INFO.marketTokenAddress,
  prices: { minPrice: parseUnits("1", 30), maxPrice: parseUnits("1", 30) },
  totalSupply: parseUnits("1000000", 18),
};

const BASE_PARAMS = {
  marketInfo: USDG_MARKET_INFO,
  marketToken: USDG_MARKET_TOKEN,
  marketTokenAmount: 0n,
  longTokenAmount: 0n,
  shortTokenAmount: 0n,
  uiFeeFactor: 0n,
};

describe("getWithdrawalAmounts", () => {
  it("charges the withdrawal fee, not the swap fee, when selling GM", () => {
    const amounts = getWithdrawalAmounts({
      ...BASE_PARAMS,
      marketTokenAmount: parseUnits("12", 18),
      strategy: "byMarketToken",
    });

    expect(amounts.swapFeeUsd).toBe(parseUnits("0.0084", 30));
    expect(amounts.longTokenAmount + amounts.shortTokenAmount).toBe(parseUnits("11.9916", 6));
  });

  it("charges the withdrawal fee, not the swap fee, when the sell is entered as receive amounts", () => {
    const amounts = getWithdrawalAmounts({
      ...BASE_PARAMS,
      longTokenAmount: parseUnits("6", 6),
      shortTokenAmount: parseUnits("6", 6),
      strategy: "byCollaterals",
    });

    expect(amounts.swapFeeUsd).toBe(parseUnits("0.0084", 30));
  });
});

describe("getWithdrawalAmounts matches the contract withdrawal", () => {
  const WETH: TokenData = {
    ...MARKET_INFO_FIXTURE.longToken,
    decimals: 18,
    prices: { minPrice: parseUnits("2997", 30), maxPrice: parseUnits("3000", 30) },
  };
  const USDC: TokenData = {
    ...MARKET_INFO_FIXTURE.shortToken,
    address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
    decimals: 6,
    prices: { minPrice: parseUnits("1", 30), maxPrice: parseUnits("1", 30) },
  };
  const marketInfo: MarketInfo = {
    ...MARKET_INFO_FIXTURE,
    longToken: WETH,
    shortToken: USDC,
    longPoolAmount: parseUnits("100", 18),
    shortPoolAmount: parseUnits("300000", 6),
    poolValueMax: parseUnits("600000", 30),
    withdrawalFeeFactorBalanceWasImproved: 0n,
    withdrawalFeeFactorBalanceWasNotImproved: 0n,
  };
  // the withdrawal GM prices: pool value / supply with the withdrawal pnl cap, minimized and maximized
  const marketToken: TokenData = {
    ...USDG_MARKET_TOKEN,
    address: marketInfo.marketTokenAddress,
    prices: { minPrice: parseUnits("1.996", 30), maxPrice: parseUnits("2", 30) },
    totalSupply: parseUnits("300000", 18),
  };
  const glvToken: TokenData = {
    ...USDG_MARKET_TOKEN,
    symbol: "GLV",
    address: "0x528A5bac7E746C9A509A1f4F6dF58A03d44279F9",
    prices: { minPrice: parseUnits("1.25", 30), maxPrice: parseUnits("1.26", 30) },
  };
  const params = { ...BASE_PARAMS, marketInfo, marketToken };
  const glvParams = { glvInfo: {} as GlvInfo, glvToken };

  it("prices GM at its min price, both when selling GM and when typing the receive amount TRD-241", () => {
    // 1000 GM at $1.996 = $1996, half from each side
    const byGm = getWithdrawalAmounts({
      ...params,
      marketTokenAmount: parseUnits("1000", 18),
      strategy: "byMarketToken",
    });
    // 800 GLV at $1.25 = $1000 = 500 GM at the max price, paid out at the min price: $998
    const byGlv = getWithdrawalAmounts({
      ...params,
      ...glvParams,
      glvTokenAmount: parseUnits("800", 18),
      strategy: "byMarketToken",
    });
    const byReceiveAmount = getWithdrawalAmounts({
      ...params,
      shortTokenAmount: parseUnits("998", 6),
      strategy: "byShortCollateral",
    });
    // 1000 GM bought back into GLV at the GM max price: $2000 = 1600 GLV
    const byGlvReceiveAmount = getWithdrawalAmounts({
      ...params,
      ...glvParams,
      shortTokenAmount: parseUnits("998", 6),
      strategy: "byShortCollateral",
    });

    expect(byGm.shortTokenAmount).toBe(parseUnits("998", 6));
    expect(byGlv.shortTokenAmount).toBe(parseUnits("499", 6));
    expect(byReceiveAmount.marketTokenAmount).toBe(parseUnits("1000", 18));
    expect(byGlvReceiveAmount.glvTokenAmount).toBe(parseUnits("1600", 18));
  });

  it("takes each side's ui fee from that side's output TRD-241", () => {
    const amounts = getWithdrawalAmounts({
      ...params,
      marketTokenAmount: parseUnits("1000", 18),
      uiFeeFactor: parseUnits("0.001", 30),
      strategy: "byMarketToken",
    });

    // $998 per side minus 0.1%
    expect(amounts.longTokenAmount).toBe(parseUnits("0.332334", 18));
    expect(amounts.shortTokenAmount).toBe(parseUnits("997.002", 6));
  });

  it("swaps exactly the withdrawn tokens into the receive token TRD-241", () => {
    const findSwapPath: FindSwapPath = (usdIn) =>
      getSwapPathStats({
        marketsInfoData: { [marketInfo.marketTokenAddress]: marketInfo },
        swapPath: [marketInfo.marketTokenAddress],
        initialCollateralAddress: WETH.address,
        wrappedNativeTokenAddress: WETH.address,
        usdIn,
        shouldUnwrapNativeToken: false,
        shouldApplyPriceImpact: true,
        swapPricingType: SwapPricingType.Swap,
      });

    const amounts = getWithdrawalAmounts({
      ...params,
      marketTokenAmount: parseUnits("1000", 18),
      strategy: "byMarketToken",
      findSwapPath,
      wrappedReceiveTokenAddress: USDC.address as ERC20Address,
    });

    // the $998 long half withdrawn at the WETH max price
    expect(amounts.longTokenSwapPathStats?.swapSteps[0].amountIn).toBe(parseUnits("998", 18) / 3000n);
  });
});

describe("getWithdrawalAmounts into one token", () => {
  const WETH: TokenData = {
    ...MARKET_INFO_FIXTURE.longToken,
    symbol: "WETH",
    decimals: 18,
    prices: { minPrice: parseUnits("3000", 30), maxPrice: parseUnits("3000", 30) },
  };
  const USDC: TokenData = {
    ...MARKET_INFO_FIXTURE.shortToken,
    address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
    decimals: 6,
    prices: { minPrice: parseUnits("1", 30), maxPrice: parseUnits("1", 30) },
  };
  // $300k of WETH and $100k of USDC, no withdrawal fee, a swap impact of 1e-7 * diff^2
  const marketInfo: MarketInfo = {
    ...MARKET_INFO_FIXTURE,
    longToken: WETH,
    shortToken: USDC,
    shortTokenAddress: USDC.address,
    longPoolAmount: parseUnits("100", 18),
    shortPoolAmount: parseUnits("100000", 6),
    poolValueMax: parseUnits("400000", 30),
    longInterestUsd: 0n,
    shortInterestUsd: 0n,
    longInterestInTokens: 0n,
    shortInterestInTokens: 0n,
    swapImpactFactorPositive: parseUnits("0.0000001", 30),
    swapImpactFactorNegative: parseUnits("0.0000001", 30),
    swapImpactExponentFactor: parseUnits("2", 30),
    swapImpactPoolAmountLong: parseUnits("10", 18),
    virtualPoolAmountForLongToken: 0n,
    virtualPoolAmountForShortToken: 0n,
    swapFeeFactorForBalanceWasImproved: parseUnits("0.0005", 30),
    swapFeeFactorForBalanceWasNotImproved: parseUnits("0.0007", 30),
    withdrawalFeeFactorBalanceWasImproved: 0n,
    withdrawalFeeFactorBalanceWasNotImproved: 0n,
  };
  const marketsInfoData = { [marketInfo.marketTokenAddress]: marketInfo };
  const marketToken: TokenData = {
    ...USDG_MARKET_TOKEN,
    address: marketInfo.marketTokenAddress,
    prices: { minPrice: parseUnits("2", 30), maxPrice: parseUnits("2", 30) },
    totalSupply: parseUnits("200000", 18),
  };
  const glvToken: TokenData = {
    ...marketToken,
    symbol: "GLV",
    address: "0x528A5bac7E746C9A509A1f4F6dF58A03d44279F9",
    prices: { minPrice: parseUnits("1.25", 30), maxPrice: parseUnits("1.26", 30) },
  };
  const getParams = (receiveToken: TokenData) => ({
    ...BASE_PARAMS,
    marketInfo,
    marketToken,
    chainId: ARBITRUM,
    marketsInfoData,
    findSwapPath: ((usdIn) =>
      getSwapPathStats({
        marketsInfoData,
        swapPath: [marketInfo.marketTokenAddress],
        initialCollateralAddress: receiveToken === WETH ? USDC.address : WETH.address,
        wrappedNativeTokenAddress: WETH.address,
        usdIn,
        shouldUnwrapNativeToken: false,
        shouldApplyPriceImpact: true,
        swapPricingType: SwapPricingType.Swap,
      })) as FindSwapPath,
    wrappedReceiveTokenAddress: receiveToken.address as ERC20Address,
    receiveToken,
  });

  it("prices the swap with the swap fee on the pool after the withdrawal TRD-255", () => {
    const amounts = getWithdrawalAmounts({
      ...getParams(WETH),
      marketTokenAmount: parseUnits("50000", 18),
      strategy: "byMarketToken",
    });

    // $100k withdraws 25 WETH and $25k, the pool keeps 75 WETH and $75k, the swap moves its diff from $150k to $100k:
    // 25 WETH + ($25,000 - $12.50 swap fee + 1e-7 * (150k^2 - 100k^2) = $1,250 impact) / $3,000,
    // up to the few wei the contract's fixed-point power takes off the impact
    expect(bigMath.abs(amounts.longTokenAmount - parseUnits("33.745833333333333333", 18))).toBeLessThan(1000n);
  });

  it.each([
    { name: "WETH with a positive impact", receiveToken: WETH, receive: "33.745833333333333333", pay: "50000" },
    { name: "USDC with a negative impact", receiveToken: USDC, receive: "60000" },
    { name: "WETH for GLV", receiveToken: WETH, receive: "10", isGlv: true },
    // the most is at $100k, where the swap of 25 WETH empties the USDC left after the withdrawal:
    // $25,000 + $75,000 - $52.50 swap fee - 1e-7 * (300k^2 - 150k^2) = $6,750 impact
    { name: "more USDC than the pool pays out", receiveToken: USDC, receive: "100000", maxReceive: "93197.5" },
  ])("quotes $name from Receive with the GM that pays it out TRD-255", (c) => {
    const isLong = c.receiveToken === WETH;
    const receiveAmount = parseUnits(c.receive, c.receiveToken.decimals);
    const params = { ...getParams(c.receiveToken), ...(c.isGlv ? { glvInfo: {} as GlvInfo, glvToken } : {}) };
    const quote = getWithdrawalAmounts({
      ...params,
      longTokenAmount: isLong ? receiveAmount : 0n,
      shortTokenAmount: isLong ? 0n : receiveAmount,
      strategy: isLong ? "byLongCollateral" : "byShortCollateral",
    });
    const payAmount = c.isGlv ? quote.glvTokenAmount : quote.marketTokenAmount;
    const sell = (amount: bigint) =>
      getWithdrawalAmounts({ ...params, marketTokenAmount: amount, glvTokenAmount: amount, strategy: "byMarketToken" });
    const quotedReceiveAmount = isLong ? quote.longTokenAmount : quote.shortTokenAmount;
    const validationError = getGmSwapError({
      ...quote,
      isDeposit: false,
      marketInfo,
      marketToken: { ...marketToken, walletBalance: parseUnits("1000000", 18) },
      glvInfo: undefined,
      glvToken: undefined,
      payLongToken: undefined,
      payShortToken: undefined,
      initialShortTokenAmount: undefined,
      longTokenLiquidityUsd: parseUnits("1000000", 30),
      shortTokenLiquidityUsd: parseUnits("1000000", 30),
      fees: undefined,
      priceImpactUsd: undefined,
      paySource: "settlementChain",
      isPair: false,
      chainId: ARBITRUM,
      typedReceiveAmount: receiveAmount,
      withdrawalReceiveToken: c.receiveToken,
      withdrawalAmounts: quote,
    }).buttonErrorMessage;

    expect(sell(payAmount)).toEqual(quote);

    if (c.maxReceive === undefined) {
      expect(quotedReceiveAmount).toBeGreaterThanOrEqual(receiveAmount);
      expect(quotedReceiveAmount - receiveAmount).toBeLessThanOrEqual(receiveAmount / 1_000_000n);
      expect(validationError).toBeUndefined();
    } else {
      const maxReceiveAmount = parseUnits(c.maxReceive, c.receiveToken.decimals);

      expect(bigMath.abs(quotedReceiveAmount - maxReceiveAmount)).toBeLessThan(maxReceiveAmount / 1_000_000n);
      expect(validationError).toMatch(/^Max receivable ≈ 93,197\.\d+\s*USDC$/);
    }

    if (c.pay !== undefined) {
      expect(bigMath.abs(payAmount - parseUnits(c.pay, 18))).toBeLessThan(parseUnits(c.pay, 18) / 1_000_000n);
    }
  });

  it.each([
    { name: "swaps through another pool", route: "other", pay: "70000", expected: undefined },
    { name: "swaps through the sold pool", route: "sold", pay: "70000", expected: "Insufficient WETH liquidity" },
    {
      name: "takes more WETH than the sold pool pays out",
      route: "other",
      pay: "100000",
      expected: "Insufficient WETH liquidity",
    },
    {
      name: "takes more USDC than the sold pool pays out",
      route: "other",
      pay: "30000",
      shortReservedUsd: "90000",
      expected: "Insufficient USDC liquidity",
    },
    {
      name: "asks for more WETH than the sold pool has",
      route: "sold",
      receive: "120",
      expected: "Insufficient WETH liquidity",
    },
    {
      name: "leaves the longs' profit above the withdrawal cap",
      route: "other",
      pay: "30000",
      longInterestUsd: "120000",
      maxPnlFactorLong: "0.2",
      expected: "Insufficient WETH liquidity",
    },
    {
      name: "leaves the longs' profit under the withdrawal cap",
      route: "other",
      pay: "30000",
      longInterestUsd: "120000",
      expected: undefined,
    },
    { name: "has no route and swaps through the sold pool", route: "none", pay: "10000", expected: undefined },
    {
      name: "has no route and empties the sold pool",
      route: "none",
      pay: "70000",
      expected: "Insufficient WETH liquidity",
    },
    {
      name: "has no route and a disabled sold pool",
      route: "none",
      pay: "10000",
      isDisabled: true,
      expected: "Insufficient WETH liquidity",
    },
  ])("checks each pool a sell into WETH that $name pays out of TRD-255", (c) => {
    // open interest reserves $180k of the 100 WETH and $shortReservedUsd of the $100k USDC
    const soldMarket: MarketInfo = {
      ...marketInfo,
      indexToken: WETH,
      longInterestInTokens: parseUnits("60", 18),
      longInterestUsd: parseUnits(c.longInterestUsd ?? "180000", 30),
      shortInterestInTokens: parseUnits(c.shortReservedUsd ?? "0", 18) / 3000n,
      shortInterestUsd: parseUnits(c.shortReservedUsd ?? "0", 30),
      reserveFactorLong: parseUnits("1", 30),
      reserveFactorShort: parseUnits("1", 30),
      maxPnlFactorForWithdrawalsLong: parseUnits(c.maxPnlFactorLong ?? "0.9", 30),
      isDisabled: c.isDisabled ?? false,
    };
    const otherMarket: MarketInfo = {
      ...marketInfo,
      marketTokenAddress: "0x6853EA96FF216fAb11D2d930CE3C508556A4bdc4",
      longPoolAmount: parseUnits("1000", 18),
      shortPoolAmount: parseUnits("3000000", 6),
      poolValueMax: parseUnits("6000000", 30),
    };
    const markets = { [soldMarket.marketTokenAddress]: soldMarket, [otherMarket.marketTokenAddress]: otherMarket };
    const params = {
      ...BASE_PARAMS,
      marketInfo: soldMarket,
      marketToken,
      chainId: ARBITRUM,
      marketsInfoData: markets,
      findSwapPath: ((usdIn) =>
        c.route === "none"
          ? undefined
          : getSwapPathStats({
              marketsInfoData: markets,
              swapPath: [(c.route === "sold" ? soldMarket : otherMarket).marketTokenAddress],
              initialCollateralAddress: USDC.address,
              wrappedNativeTokenAddress: WETH.address,
              usdIn,
              shouldUnwrapNativeToken: false,
              shouldApplyPriceImpact: true,
              swapPricingType: SwapPricingType.Swap,
            })) as FindSwapPath,
      wrappedReceiveTokenAddress: WETH.address as ERC20Address,
      receiveToken: WETH,
    };
    const amounts =
      c.receive === undefined
        ? getWithdrawalAmounts({ ...params, marketTokenAmount: parseUnits(c.pay, 18), strategy: "byMarketToken" })
        : getWithdrawalAmounts({ ...params, longTokenAmount: parseUnits(c.receive, 18), strategy: "byLongCollateral" });

    const validationError = getGmSwapError({
      ...amounts,
      isDeposit: false,
      marketInfo: soldMarket,
      marketToken: { ...marketToken, walletBalance: parseUnits("1000000", 18) },
      glvInfo: undefined,
      glvToken: undefined,
      payLongToken: undefined,
      payShortToken: undefined,
      initialShortTokenAmount: undefined,
      longTokenLiquidityUsd: getAvailableUsdLiquidityForCollateral(soldMarket, true),
      shortTokenLiquidityUsd: getAvailableUsdLiquidityForCollateral(soldMarket, false),
      fees: undefined,
      priceImpactUsd: undefined,
      paySource: "settlementChain",
      isPair: false,
      chainId: ARBITRUM,
      typedReceiveAmount: c.receive === undefined ? undefined : parseUnits(c.receive, 18),
      withdrawalReceiveToken: WETH,
      withdrawalAmounts: amounts,
    }).buttonErrorMessage;

    expect(validationError).toBe(c.expected);
  });
});

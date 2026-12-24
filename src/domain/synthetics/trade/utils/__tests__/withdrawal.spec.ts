// @vitest-shared-worker
import { parseUnits, zeroHash } from "viem";
import { describe, expect, it } from "vitest";

import { GlvInfo, MarketInfo, MarketsInfoData, getAvailableUsdLiquidityForCollateral } from "domain/synthetics/markets";
import { TokenData } from "domain/synthetics/tokens";
import { ERC20Address } from "domain/tokens";
import { formatBalanceAmount } from "lib/numbers";
import { ARBITRUM } from "sdk/configs/chains";
import { bigMath } from "sdk/utils/bigmath";
import { SwapPricingType } from "sdk/utils/orders/types";
import { createFindSwapPath } from "sdk/utils/swap/swapPath";
import { getSwapPathStats } from "sdk/utils/swap/swapStats";
import { FindSwapPath, WithdrawalAmounts } from "sdk/utils/trade/types";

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
    const marketsInfoData = { [marketInfo.marketTokenAddress]: marketInfo };
    const createFindSwapPath =
      (markets: MarketsInfoData): FindSwapPath =>
      (usdIn) =>
        getSwapPathStats({
          marketsInfoData: markets,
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
      chainId: ARBITRUM,
      marketsInfoData,
      createFindSwapPath,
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
    prices: { minPrice: parseUnits("2990", 30), maxPrice: parseUnits("3000", 30) },
  };
  const USDC: TokenData = {
    ...MARKET_INFO_FIXTURE.shortToken,
    address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
    decimals: 6,
    prices: { minPrice: parseUnits("1", 30), maxPrice: parseUnits("1", 30) },
  };
  const SWAP_FEE_RECEIVER_FACTOR = parseUnits("0.4", 30);
  // $300k of WETH at its max price and $100k of USDC, a 0.1% withdrawal fee, 40% of fees to the fee receiver,
  // a swap impact of 1e-7 * diff^2 on the pool or on the virtual inventory of 200 WETH and $200k, whichever is worse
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
    virtualPoolAmountForLongToken: parseUnits("200", 18),
    virtualPoolAmountForShortToken: parseUnits("200000", 6),
    swapFeeFactorForBalanceWasImproved: parseUnits("0.0005", 30),
    swapFeeFactorForBalanceWasNotImproved: parseUnits("0.0007", 30),
    withdrawalFeeFactorBalanceWasImproved: parseUnits("0.0005", 30),
    withdrawalFeeFactorBalanceWasNotImproved: parseUnits("0.001", 30),
  };
  // ANT/USD [WETH-USDC] in the same virtual market, so a withdrawal from the sold market lowers its virtual inventory
  const twinMarket: MarketInfo = { ...marketInfo, marketTokenAddress: "0x22A6abF42686b8AD6813A509164Cf17969285Bb1" };
  // XRP/USD [WETH-USDC] in another virtual market keeps its virtual inventory
  const outsideMarket: MarketInfo = {
    ...marketInfo,
    marketTokenAddress: "0x0CCB4fAa6f1F1B30911619f1184082aB4E25813c",
    virtualMarketId: "0x4cdf047af6bcf090983ce57032e6e50a0ce1adc3cc5c3a51621361a4591267e5",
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
  const swapThrough =
    (market: MarketInfo, tokenIn: TokenData) =>
    (markets: MarketsInfoData): FindSwapPath =>
    (usdIn) =>
      getSwapPathStats({
        marketsInfoData: markets,
        swapPath: [market.marketTokenAddress],
        initialCollateralAddress: tokenIn.address,
        wrappedNativeTokenAddress: WETH.address,
        usdIn,
        shouldUnwrapNativeToken: false,
        shouldApplyPriceImpact: true,
        swapPricingType: SwapPricingType.Swap,
      });
  const getParams = (receiveToken: TokenData, markets: MarketsInfoData = marketsInfoData, swapMarket = marketInfo) => ({
    ...BASE_PARAMS,
    marketInfo,
    marketToken,
    chainId: ARBITRUM,
    marketsInfoData: markets,
    createFindSwapPath: swapThrough(swapMarket, receiveToken === WETH ? USDC : WETH),
    swapFeeReceiverFactor: SWAP_FEE_RECEIVER_FACTOR,
    wrappedReceiveTokenAddress: receiveToken.address as ERC20Address,
    receiveToken,
  });

  it.each([
    { name: "WETH with a positive impact", receiveToken: WETH, swapMarket: marketInfo },
    { name: "USDC with the virtual inventory's negative impact", receiveToken: USDC, swapMarket: marketInfo },
    { name: "USDC through another pool of the same virtual market", receiveToken: USDC, swapMarket: twinMarket },
    { name: "USDC through a pool of another virtual market", receiveToken: USDC, swapMarket: outsideMarket },
  ])("quotes a sell into $name on the pools the withdrawal leaves TRD-255", ({ receiveToken, swapMarket }) => {
    const isLong = receiveToken === WETH;
    const markets = {
      ...marketsInfoData,
      [twinMarket.marketTokenAddress]: twinMarket,
      [outsideMarket.marketTokenAddress]: outsideMarket,
    };
    const amounts = getWithdrawalAmounts({
      ...getParams(receiveToken, markets, swapMarket),
      marketTokenAmount: parseUnits("50000", 18),
      strategy: "byMarketToken",
    });
    // $100k withdraws 25 WETH at its max price and $25k, the 0.1% fee leaves 24.975 WETH and $24,975, the pool keeps
    // 60% of the fee, so the pool and the virtual inventory drop by 24.985 WETH and $24,985
    const virtualInventoryAfterWithdrawal = {
      virtualPoolAmountForLongToken: parseUnits("175.015", 18),
      virtualPoolAmountForShortToken: parseUnits("175015", 6),
    };
    const marketsAfterWithdrawal = {
      [marketInfo.marketTokenAddress]: {
        ...marketInfo,
        ...virtualInventoryAfterWithdrawal,
        longPoolAmount: parseUnits("75.015", 18),
        shortPoolAmount: parseUnits("75015", 6),
      },
      [twinMarket.marketTokenAddress]: { ...twinMarket, ...virtualInventoryAfterWithdrawal },
      [outsideMarket.marketTokenAddress]: outsideMarket,
    };
    // a sell into WETH swaps the $24,975 of USDC, a sell into USDC swaps the 24.975 WETH at its min price
    const swapPathStats = swapThrough(swapMarket, isLong ? USDC : WETH)(marketsAfterWithdrawal)(
      parseUnits(isLong ? "24975" : "74675.25", 30)
    );

    const keptAmount = isLong ? parseUnits("24.975", 18) : parseUnits("24975", 6);

    expect(isLong ? amounts.longTokenAmount : amounts.shortTokenAmount).toBe(keptAmount + swapPathStats!.amountOut);
  });

  it.each([
    // what 50,000 GM pays out in the test above: 24.975 WETH and 24,975 USDC less the $12.49 swap fee plus the $1,245.55
    // impact, swapped at $3,000
    { name: "WETH with a positive impact", receiveToken: WETH, receive: "33.711021650249999991", pay: "50000" },
    { name: "USDC with a negative impact", receiveToken: USDC, receive: "60000" },
    { name: "WETH for GLV", receiveToken: WETH, receive: "10", isGlv: true },
    { name: "more USDC than the pool pays out", receiveToken: USDC, receive: "100000", isOverMax: true },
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
      swapFeeReceiverFactor: SWAP_FEE_RECEIVER_FACTOR,
    }).buttonErrorMessage;

    expect(sell(payAmount)).toEqual(quote);

    if (c.isOverMax) {
      // the most is where the swap of the withdrawn WETH takes all the USDC the withdrawal leaves in the pool
      const getIsOutLiquidity = (amounts: WithdrawalAmounts) =>
        amounts.longTokenSwapPathStats!.swapSteps.some((step) => step.isOutLiquidity);

      expect(getIsOutLiquidity(quote)).toBe(false);
      expect(getIsOutLiquidity(sell(payAmount + payAmount / 100_000n))).toBe(true);
      expect(validationError).toBe(
        `Max receivable ≈ ${formatBalanceAmount(quotedReceiveAmount, USDC.decimals, USDC.symbol)}`
      );
    } else {
      expect(quotedReceiveAmount).toBeGreaterThanOrEqual(receiveAmount);
      expect(quotedReceiveAmount - receiveAmount).toBeLessThanOrEqual(receiveAmount / 1_000_000n);
      expect(validationError).toBeUndefined();
    }

    if (c.pay !== undefined) {
      expect(bigMath.abs(payAmount - parseUnits(c.pay, 18))).toBeLessThan(parseUnits(c.pay, 18) / 1_000_000n);
    }
  });

  it.each([
    { name: "swaps through another pool", route: "other", pay: "70000" },
    { name: "swaps through the sold pool", route: "sold", pay: "70000", expected: "Insufficient WETH liquidity" },
    { name: "lets the router pick a pool that pays after the withdrawal", route: "finder", pay: "70000" },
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
      expected: "Max profit limit reached",
      // the longs' $60k profit over the 85.009 WETH left at its min price
      tooltip:
        "Withdrawal unavailable: selling this amount would raise long traders' PnL-to-pool ratio to 23.61%, above the 20% limit. Try a smaller amount or try again later",
    },
    {
      name: "leaves the shorts' profit above the withdrawal cap",
      route: "other",
      pay: "30000",
      shortInterestInTokens: "15",
      shortReservedUsd: "60000",
      maxPnlFactorShort: "0.15",
      expected: "Max profit limit reached",
      // the shorts' $15,150 profit on 15 WETH shorted for $60k, over the $85,009 of USDC left
      tooltip:
        "Withdrawal unavailable: selling this amount would raise short traders' PnL-to-pool ratio to 17.82%, above the 15% limit. Try a smaller amount or try again later",
    },
    {
      name: "swaps through the sold pool and leaves the longs' profit above the withdrawal cap",
      route: "sold",
      pay: "70000",
      longInterestUsd: "120000",
      maxPnlFactorLong: "0.2",
      expected: "Max profit limit reached",
      // the contract checks the cap before the swap: the longs' $60k profit over the 65.021 WETH left at its min price
      tooltip:
        "Withdrawal unavailable: selling this amount would raise long traders' PnL-to-pool ratio to 30.86%, above the 20% limit. Try a smaller amount or try again later",
    },
    {
      name: "leaves the longs' profit under the withdrawal cap",
      route: "other",
      pay: "30000",
      longInterestUsd: "120000",
    },
    {
      // the other pool's longs are up $1,492,000: 49.9% of its 1000 WETH at the min price, 50.15% of the ~995 WETH
      // the swap leaves
      name: "swaps through a pool whose longs' profit goes over the cap after the swap",
      route: "other",
      pay: "30000",
      otherLongInterestInTokens: "600",
      otherLongInterestUsd: "308000",
      expected: "Max profit limit reached",
    },
    { name: "has no route and swaps through the sold pool", route: "none", pay: "10000" },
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
      shortInterestInTokens:
        c.shortInterestInTokens === undefined
          ? parseUnits(c.shortReservedUsd ?? "0", 18) / 3000n
          : parseUnits(c.shortInterestInTokens, 18),
      shortInterestUsd: parseUnits(c.shortReservedUsd ?? "0", 30),
      reserveFactorLong: parseUnits("1", 30),
      reserveFactorShort: parseUnits("1", 30),
      maxPnlFactorForWithdrawalsLong: parseUnits(c.maxPnlFactorLong ?? "0.9", 30),
      maxPnlFactorForWithdrawalsShort: parseUnits(c.maxPnlFactorShort ?? "0.9", 30),
      isDisabled: c.isDisabled ?? false,
    };
    // DOGE/USD [WETH-USDC] outside the sold market's virtual market
    const otherMarket: MarketInfo = {
      ...marketInfo,
      marketTokenAddress: "0x6853EA96FF216fAb11D2d930CE3C508556A4bdc4",
      indexToken: WETH,
      longPoolAmount: parseUnits("1000", 18),
      shortPoolAmount: parseUnits("3000000", 6),
      poolValueMax: parseUnits("6000000", 30),
      longInterestInTokens: parseUnits(c.otherLongInterestInTokens ?? "0", 18),
      longInterestUsd: parseUnits(c.otherLongInterestUsd ?? "0", 30),
      reserveFactorLong: parseUnits("1", 30),
      maxPnlFactorForWithdrawalsLong: parseUnits("0.5", 30),
      virtualMarketId: zeroHash,
      virtualPoolAmountForLongToken: 0n,
      virtualPoolAmountForShortToken: 0n,
    };
    const markets = { [soldMarket.marketTokenAddress]: soldMarket, [otherMarket.marketTokenAddress]: otherMarket };
    const getRoute = (markets: MarketsInfoData): FindSwapPath => {
      if (c.route === "finder") {
        return createFindSwapPath({
          chainId: ARBITRUM,
          fromTokenAddress: USDC.address,
          toTokenAddress: WETH.address,
          marketsInfoData: markets,
          swapPricingType: SwapPricingType.Swap,
        });
      }

      return c.route === "none"
        ? () => undefined
        : swapThrough(c.route === "sold" ? soldMarket : otherMarket, USDC)(markets);
    };
    const params = {
      ...BASE_PARAMS,
      marketInfo: soldMarket,
      marketToken,
      chainId: ARBITRUM,
      marketsInfoData: markets,
      createFindSwapPath: getRoute,
      swapFeeReceiverFactor: SWAP_FEE_RECEIVER_FACTOR,
      wrappedReceiveTokenAddress: WETH.address as ERC20Address,
      receiveToken: WETH,
    };
    const amounts =
      c.receive === undefined
        ? getWithdrawalAmounts({ ...params, marketTokenAmount: parseUnits(c.pay, 18), strategy: "byMarketToken" })
        : getWithdrawalAmounts({ ...params, longTokenAmount: parseUnits(c.receive, 18), strategy: "byLongCollateral" });

    const { buttonErrorMessage, buttonTooltipMessage } = getGmSwapError({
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
      swapFeeReceiverFactor: SWAP_FEE_RECEIVER_FACTOR,
    });

    expect({ buttonErrorMessage, buttonTooltipMessage }).toEqual({
      buttonErrorMessage: c.expected,
      buttonTooltipMessage: c.tooltip,
    });
  });
});

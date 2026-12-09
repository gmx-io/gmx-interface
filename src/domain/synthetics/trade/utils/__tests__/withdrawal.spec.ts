// @vitest-shared-worker
import { parseUnits } from "viem";
import { describe, expect, it } from "vitest";

import { GlvInfo, MarketInfo } from "domain/synthetics/markets";
import { TokenData } from "domain/synthetics/tokens";
import { ERC20Address } from "domain/tokens";
import { SwapPricingType } from "sdk/utils/orders/types";
import { getSwapPathStats } from "sdk/utils/swap/swapStats";
import { FindSwapPath } from "sdk/utils/trade/types";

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

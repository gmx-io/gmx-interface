import {
  chainId,
  dataStoreAddress,
  getMarketProps,
  type ParityContext,
  readDataStoreUint,
  readReader,
} from "domain/testUtils/parity/context";
import { parity, type ParityInput } from "domain/testUtils/parity/parity";
import {
  loadUiFeeFactor,
  marketConfigs,
  MID_PRICES_SCENARIO,
  UI_FEE_RECEIVER,
  UI_FEE_SCENARIO,
} from "domain/testUtils/parity/scenarios";
import {
  getAppSwapPriceImpact,
  getSwapTokens,
  getSwapUsdInAtMinPrice,
  isSwapMarket,
  type SwapCase,
  swapCases,
} from "domain/testUtils/parity/swapPricing";
import {
  MAX_PNL_FACTOR_FOR_WITHDRAWALS_KEY,
  maxPnlFactorKey,
  openInterestInTokensKey,
  openInterestKey,
  poolAmountKey,
  swapImpactPoolAmountKey,
} from "sdk/configs/dataStore";
import { getWrappedToken } from "sdk/configs/tokens";
import { bigMath } from "sdk/utils/bigmath";
import { applySwapImpactWithCap } from "sdk/utils/fees/priceImpact";
import type { MarketInfo } from "sdk/utils/markets/types";
import { getContractMarketPrices } from "sdk/utils/markets/utils";
import { expandDecimals, PRECISION } from "sdk/utils/numbers";
import { SwapPricingType } from "sdk/utils/orders/types";
import { getSwapPathStats } from "sdk/utils/swap/swapStats";
import { getSwapAmountsByFromValue } from "sdk/utils/swap/swapValues";

type PoolSide = {
  isLong: boolean;
  poolAmount: bigint;
  poolTokenMinPrice: bigint;
  positivePnl: bigint;
  maxPnlFactor: bigint;
};

type SwapAmountsCase = SwapCase & { uiFeeFactor: bigint; poolSides: PoolSide[] };

type SwapAmountsInput = ParityInput<SwapAmountsCase>;

const EMPTY_LONG_TOKEN_SWAP_IMPACT_POOLS_SCENARIO = {
  name: "empty long token swap impact pools",
  overrides: {
    uint: marketConfigs.map(({ marketTokenAddress, longTokenAddress }): [string, bigint] => [
      swapImpactPoolAmountKey(marketTokenAddress, longTokenAddress),
      0n,
    ]),
  },
};

// The longs hold 30% of the pool's long tokens at almost no cost, so their profit is 30% of the pool at any price
function getLongPnlOverrides(marketTokenAddress: string, longPoolAmount: bigint, maxPnlFactor: bigint) {
  const { longTokenAddress, shortTokenAddress } = marketConfigs.find(
    (market) => market.marketTokenAddress === marketTokenAddress
  )!;

  return [
    [poolAmountKey(marketTokenAddress, longTokenAddress), longPoolAmount],
    [maxPnlFactorKey(MAX_PNL_FACTOR_FOR_WITHDRAWALS_KEY, marketTokenAddress, true), maxPnlFactor],
    ...[longTokenAddress, shortTokenAddress].flatMap((collateralAddress) => [
      [openInterestKey(marketTokenAddress, collateralAddress, true), 1n],
      [openInterestInTokensKey(marketTokenAddress, collateralAddress, true), (longPoolAmount * 15n) / 100n],
      [openInterestKey(marketTokenAddress, collateralAddress, false), 0n],
      [openInterestInTokensKey(marketTokenAddress, collateralAddress, false), 0n],
    ]),
  ] as [string, bigint][];
}

const MAX_PNL_SCENARIO = {
  name: "ETH/USD close to the max pnl factor, BTC/USD past it",
  overrides: {
    uint: [
      ...getLongPnlOverrides(
        "0x70d95587d40A2caf56bd97485aB3Eec10Bee6336",
        expandDecimals(10_000, 18),
        (PRECISION * 32n) / 100n
      ),
      ...getLongPnlOverrides(
        "0x47c031236e19d024b42f8AE6780E44A573170703",
        expandDecimals(500, 8),
        (PRECISION * 28n) / 100n
      ),
    ],
  },
};

// MarketUtils.validateMaxPositivePnl on raw DataStore values, not the app's own math: that would excuse a wrong refusal
async function loadPoolSide(market: MarketInfo, ctx: ParityContext, isLong: boolean): Promise<PoolSide> {
  const { marketTokenAddress, longTokenAddress, shortTokenAddress } = market;
  const { indexTokenPrice, longTokenPrice, shortTokenPrice } = getContractMarketPrices(ctx.tokensData, market)!;
  const indexPrice = isLong ? indexTokenPrice.max : indexTokenPrice.min;
  const [poolAmount, maxPnlFactor, ...pnls] = await Promise.all([
    readDataStoreUint(ctx, poolAmountKey(marketTokenAddress, isLong ? longTokenAddress : shortTokenAddress)),
    readDataStoreUint(ctx, maxPnlFactorKey(MAX_PNL_FACTOR_FOR_WITHDRAWALS_KEY, marketTokenAddress, isLong)),
    ...[longTokenAddress, shortTokenAddress].map(async (collateralAddress) => {
      const [sizeInUsd, sizeInTokens] = await Promise.all([
        readDataStoreUint(ctx, openInterestKey(marketTokenAddress, collateralAddress, isLong)),
        readDataStoreUint(ctx, openInterestInTokensKey(marketTokenAddress, collateralAddress, isLong)),
      ]);

      if (sizeInUsd === 0n || sizeInTokens === 0n) {
        return 0n;
      }

      const pnl = sizeInTokens * indexPrice - sizeInUsd;

      return bigMath.max(isLong ? pnl : -pnl, 0n);
    }),
  ]);

  return {
    isLong,
    poolAmount,
    poolTokenMinPrice: isLong ? longTokenPrice.min : shortTokenPrice.min,
    positivePnl: pnls[0] + pnls[1],
    maxPnlFactor,
  };
}

async function swapAmountsCases(market: MarketInfo, ctx: ParityContext): Promise<SwapAmountsCase[]> {
  const [uiFeeFactor, ...poolSides] = await Promise.all([
    loadUiFeeFactor(ctx),
    loadPoolSide(market, ctx, true),
    loadPoolSide(market, ctx, false),
  ]);

  return swapCases(market, ctx).map((testCase) => ({ ...testCase, uiFeeFactor, poolSides }));
}

// SwapUtils._swap checks both sides before and after the pool pays out; the side taking tokens in only gets safer
function isSwapRefusedForMaxPnl({ poolSides, isLongIn }: SwapAmountsCase, poolAmountOut: bigint) {
  return poolSides.some(({ isLong, poolAmount, poolTokenMinPrice, positivePnl, maxPnlFactor }) => {
    const lowestPoolAmount = isLong === isLongIn ? poolAmount : poolAmount - poolAmountOut;
    const poolUsd = lowestPoolAmount * poolTokenMinPrice;

    return poolUsd > 0n && (positivePnl * PRECISION) / poolUsd > maxPnlFactor;
  });
}

// A one market swap path, as findSwapPath gives it for this market
function getAppSwapAmounts(input: SwapAmountsInput) {
  const { ctx, market, testCase } = input;
  const { marketsInfoData } = ctx;
  const [tokenIn, tokenOut] = getSwapTokens(input);
  const wrappedNativeTokenAddress = getWrappedToken(chainId).address;
  const findSwapPath = (usdIn: bigint) =>
    getSwapPathStats({
      marketsInfoData,
      swapPath: [market.marketTokenAddress],
      initialCollateralAddress: tokenIn.address,
      wrappedNativeTokenAddress,
      usdIn,
      shouldUnwrapNativeToken: false,
      shouldApplyPriceImpact: true,
      swapPricingType: SwapPricingType.Swap,
    });

  return getSwapAmountsByFromValue({
    tokenIn,
    tokenOut,
    amountIn: testCase.amountIn,
    isLimit: false,
    uiFeeFactor: testCase.uiFeeFactor,
    marketsInfoData,
    chainId,
    externalSwapQuoteParams: undefined,
    findSwapPath,
    allowSameTokenSwap: false,
  });
}

function isPositiveImpactCapped(input: SwapAmountsInput) {
  const [, tokenOut] = getSwapTokens(input);
  const usdIn = getSwapUsdInAtMinPrice(input);
  const { priceImpactDeltaUsd } = getAppSwapPriceImpact(input, usdIn);

  return (
    priceImpactDeltaUsd > 0n && applySwapImpactWithCap(input.market, tokenOut, priceImpactDeltaUsd).cappedDiffUsd > 0n
  );
}

// getSwapStats works in USD and rounds once, the contract rounds the fee and the impact to token-in units and the
// output to token-out units: each of the first two is off by less than one token in unit, the output by less than one
// token out unit
function getRoundingUnits(input: SwapAmountsInput) {
  const [tokenIn, tokenOut] = getSwapTokens(input);
  const tokenInUnitInTokenOut = bigMath.divRoundUp(
    tokenIn.prices.maxPrice * expandDecimals(1, tokenOut.decimals),
    tokenOut.prices.minPrice * expandDecimals(1, tokenIn.decimals)
  );

  return 2n * tokenInUnitInTokenOut + 1n;
}

parity("getSwapAmountsByFromValue <-> Reader.getSwapAmountOut, one market", {
  markets: isSwapMarket,
  cases: swapAmountsCases,
  scenarios: [UI_FEE_SCENARIO, EMPTY_LONG_TOKEN_SWAP_IMPACT_POOLS_SCENARIO, MID_PRICES_SCENARIO, MAX_PNL_SCENARIO],
  app: (input) => ({ amountOut: getAppSwapAmounts(input).amountOut }),
  contract: async (input) => {
    const { ctx, market, testCase } = input;
    const [tokenIn] = getSwapTokens(input);
    const marketProps = getMarketProps(market);
    const prices = getContractMarketPrices(ctx.tokensData, market)!;
    const [amountOut, impactAmount] = await readReader<readonly [bigint, bigint, unknown]>(ctx, "getSwapAmountOut", [
      dataStoreAddress,
      marketProps,
      prices,
      tokenIn.address,
      testCase.amountIn,
      UI_FEE_RECEIVER,
    ]);

    // the swap impact pool pays a positive impact
    const poolAmountOut = amountOut - bigMath.max(impactAmount, 0n);

    // the Reader quotes past the max pnl factor, the swap itself reverts
    return { amountOut: isSwapRefusedForMaxPnl(testCase, poolAmountOut) ? 0n : amountOut };
  },
  fields: {
    amountOut: { toleranceUnits: getRoundingUnits },
  },
  requiredCases: [
    {
      name: "a swap in a pool past the max pnl factor",
      when: ({ testCase }) => isSwapRefusedForMaxPnl(testCase, 0n),
      scenario: MAX_PNL_SCENARIO,
    },
    {
      name: "a swap that takes the pool past the max pnl factor",
      when: ({ testCase }, app) => app.amountOut === 0n && !isSwapRefusedForMaxPnl(testCase, 0n),
      scenario: MAX_PNL_SCENARIO,
    },
    {
      name: "the ui fee scenario applies",
      when: ({ testCase }) => testCase.uiFeeFactor > 0n,
      scenario: UI_FEE_SCENARIO,
    },
    {
      name: "a swap with positive impact capped by the impact pool",
      when: isPositiveImpactCapped,
      scenario: EMPTY_LONG_TOKEN_SWAP_IMPACT_POOLS_SCENARIO,
    },
  ],
});

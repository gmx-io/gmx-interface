import { describe, expect, it } from "vitest";

import { USD_DECIMALS } from "configs/factors";
import { mockMarketsInfoData, mockTokensData } from "test/mock";
import { getMarketPnl, getPositiveMarketPnl } from "utils/markets";
import type { MarketInfo } from "utils/markets/types";
import { expandDecimals } from "utils/numbers";
import { getPositionInfo, getPositionPnlUsd } from "utils/positions";
import { getDecreasePositionAmounts } from "utils/trade/decrease";

const MARKET_KEY = "ETH-ETH-USDC";

function usd(amount: number) {
  return expandDecimals(amount, USD_DECIMALS);
}

function eth(amount: number) {
  return expandDecimals(amount, 18);
}

const ETH_PRICE = usd(2000);

/**
 * Long side splits into an eth collateral bucket worth +$1,000,000 and a usdc collateral bucket worth
 * -$500,000, so net pnl is $500,000 and positive-only pnl is $1,000,000. The long pool is $1,000,000
 * with a 90% trader pnl factor, so the cap binds on the positive-only figure only.
 */
function createMarketInfo(overrides: Partial<MarketInfo> = {}): MarketInfo {
  const tokensData = mockTokensData({ ETH: { prices: { minPrice: ETH_PRICE, maxPrice: ETH_PRICE } } });

  return mockMarketsInfoData(tokensData, [MARKET_KEY], {
    [MARKET_KEY]: {
      longPoolAmount: eth(500),
      maxPnlFactorForTradersLong: expandDecimals(9, 29),

      longInterestUsd: usd(2_000_000),
      longInterestInTokens: eth(1250),

      longInterestUsdUsingLongToken: usd(1_000_000),
      longInterestInTokensUsingLongToken: eth(1000),
      longInterestUsdUsingShortToken: usd(1_000_000),
      longInterestInTokensUsingShortToken: eth(250),

      ...overrides,
    },
  })[MARKET_KEY];
}

function getLongPositionPnl(marketInfo: MarketInfo) {
  return getPositionPnlUsd({
    marketInfo,
    sizeInUsd: usd(100_000),
    sizeInTokens: eth(100),
    markPrice: ETH_PRICE,
    isLong: true,
  });
}

describe("per-position pnl cap — pool pnl price side", () => {
  // the contract passes maximize = true into getPositivePnl: a long's pool pnl is valued at the index
  // max price, so with a spread the cap ratio is smaller than at the min price
  const ETH_MAX_PRICE = usd(2200);

  function createSpreadMarketInfo() {
    const tokensData = mockTokensData({ ETH: { prices: { minPrice: ETH_PRICE, maxPrice: ETH_MAX_PRICE } } });

    return mockMarketsInfoData(tokensData, [MARKET_KEY], {
      [MARKET_KEY]: {
        longPoolAmount: eth(500),
        maxPnlFactorForTradersLong: expandDecimals(9, 29),

        longInterestUsd: usd(1_000_000),
        longInterestInTokens: eth(1000),

        longInterestUsdUsingLongToken: usd(1_000_000),
        longInterestInTokensUsingLongToken: eth(1000),
        longInterestUsdUsingShortToken: 0n,
        longInterestInTokensUsingShortToken: 0n,
      },
    })[MARKET_KEY];
  }

  it("values a long's pool pnl at the index max price, as the contract does", () => {
    // pool pnl: 1 000 ETH bought for $1 000 000 → +$1 000 000 at the min price, +$1 200 000 at the max price;
    // the cap is 90% of the $1 000 000 pool → the position keeps 900/1200 of its pnl, not 900/1000
    const pnl = getLongPositionPnl(createSpreadMarketInfo());

    expect(pnl).toBe(usd(75_000));
    expect(pnl).not.toBe(usd(90_000));
  });
});

describe("per-position pnl cap (v2.2c parity)", () => {
  it("caps against the positive-only pool pnl", () => {
    const marketInfo = createMarketInfo();

    expect(getPositiveMarketPnl(marketInfo, true, false)).toBe(usd(1_000_000));

    expect(getLongPositionPnl(marketInfo)).toBe(usd(90_000));
  });

  it("leaves the net pool pnl used by gm pool value untouched", () => {
    const marketInfo = createMarketInfo();

    expect(getMarketPnl(marketInfo, true, true)).toBe(usd(500_000));
  });

  it("keeps the net behaviour when the data source has no per-collateral open interest", () => {
    const marketInfo = createMarketInfo({
      longInterestUsdUsingLongToken: undefined,
      longInterestInTokensUsingLongToken: undefined,
      longInterestUsdUsingShortToken: undefined,
      longInterestInTokensUsingShortToken: undefined,
    });

    expect(getPositiveMarketPnl(marketInfo, true, false)).toBe(usd(500_000));
    expect(getLongPositionPnl(marketInfo)).toBe(usd(100_000));
  });

  it("matches the net pool pnl when both collateral buckets are winning", () => {
    const marketInfo = createMarketInfo({
      longInterestUsdUsingShortToken: usd(1_000_000),
      longInterestInTokensUsingShortToken: eth(600),
      longInterestUsd: usd(2_000_000),
      longInterestInTokens: eth(1600),
    });

    expect(getPositiveMarketPnl(marketInfo, true, false)).toBe(usd(1_200_000));
    expect(getMarketPnl(marketInfo, true, true)).toBe(usd(1_200_000));
    expect(getLongPositionPnl(marketInfo)).toBe(usd(75_000));
  });
});

describe("capped-close history (2.2.1)", () => {
  it("rebuilds the pool and bounds the positions list pnl with the position's capped closes TRD-242", () => {
    const btc = (amount: number) => expandDecimals(Math.round(amount * 1000), 5);
    const tokensData = mockTokensData({ BTC: { prices: { minPrice: usd(34_000), maxPrice: usd(34_000) } } });
    // longs make $1.05M, the cap is 30% of the pool: 98.125 BTC plus the 1.875 BTC paid out by the capped close
    const marketInfo = mockMarketsInfoData(tokensData, ["BTC-BTC-USDC"], {
      "BTC-BTC-USDC": {
        longPoolAmount: btc(98.125),
        maxPnlFactorForTradersLong: expandDecimals(3, 29),
        longInterestInTokens: btc(60),
        longInterestUsd: usd(990_000),
      },
    })["BTC-BTC-USDC"];

    const positionInfo = getPositionInfo({
      position: {
        key: "",
        contractKey: "",
        account: "",
        marketAddress: marketInfo.marketTokenAddress,
        collateralTokenAddress: "USDC",
        sizeInUsd: usd(100_000),
        sizeInTokens: btc(5),
        collateralAmount: expandDecimals(10_000, 6),
        pendingBorrowingFeesUsd: 0n,
        increasedAtTime: 0n,
        decreasedAtTime: 0n,
        isLong: true,
        fundingFeeAmount: 0n,
        claimableLongTokenAmount: 0n,
        claimableShortTokenAmount: 0n,
        pnl: 0n,
        positionFeeAmount: 0n,
        traderDiscountAmount: 0n,
        uiFeeAmount: 0n,
        pendingImpactAmount: 0n,
        positionValueInUsd: 0n,
        data: "",
        // a capped half close at $40k paid $75k of $100k
        realizedPnlUsd: usd(75_000),
        realizedUncappedPnlUsd: usd(100_000),
        cappedPnlPoolTokenAmount: btc(1.875),
        cappedPnlAllowancePerPrice: btc(1.875) * expandDecimals(1, 30),
      },
      marketInfo,
      minCollateralUsd: usd(1),
      userReferralInfo: undefined,
      proDiscountFactor: undefined,
      uiFeeFactor: 0n,
    });

    // $70k uncapped * cap $1.02M / pool $1.15M (incl. $25k forgone and $75k paid), plus the $63,750 allowance, minus $75k
    const expectedPnlUsd = (usd(70_000) * usd(1_020_000)) / usd(1_150_000) + usd(63_750) - usd(75_000);
    const fullClose = getDecreasePositionAmounts({
      marketInfo,
      collateralToken: marketInfo.shortToken,
      isLong: true,
      position: { ...positionInfo, marketInfo },
      closeSizeUsd: usd(100_000),
      keepLeverage: false,
      userReferralInfo: undefined,
      minCollateralUsd: usd(1),
      minPositionSizeUsd: usd(1),
      uiFeeFactor: 0n,
      isSetAcceptablePriceImpactEnabled: true,
    });

    expect(positionInfo.pnl).toBe(expectedPnlUsd);
    expect(fullClose.realizedPnl).toBe(expectedPnlUsd);
  });
});

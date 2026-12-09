import { parseUnits } from "viem";
import { describe, expect, it } from "vitest";

import { mockMarginCheckMarketInfo, mockMarketsInfoData, mockTokensData } from "test/mock";
import { bigMath } from "utils/bigmath";
import type { MarketInfo } from "utils/markets/types";
import { applyFactor, expandDecimals, PRECISION } from "utils/numbers";
import {
  getIsPositionBelowMinCollateralForLeverage,
  getLiquidationPrice,
  getMinCollateralUsdForLiquidationPrice,
} from "utils/positions";
import type { PositionInfoLoaded } from "utils/positions/types";
import { convertToTokenAmount, convertToUsd, getTokenData } from "utils/tokens";

const usd = (value: string) => parseUnits(value, 30);
const eth = (value: string) => parseUnits(value, 18);

describe("gmsol liquidation price", () => {
  it("solves index collateral funding at the liquidation price FESOL-57", () => {
    // Rust 8af1e70c: $1,000 size / 10 tokens, $5 floor, $2 borrowing and $0.60 close fee.
    for (const [isLong, collateral, funding, expected] of [
      [true, 10n, 1n, parseUnits("53.03157894736842", 30)],
      [false, 10n, 1n, parseUnits("992.4", 30)],
      [true, 10n, 0n, parseUnits("50.38", 30)],
      [false, 10n, 0n, undefined],
      [false, 11n, 1n, undefined],
      [false, 12n, 1n, undefined],
      [true, 10n, 20n, undefined],
    ] as const) {
      for (const price of [100n, 120n]) {
        const marketInfo: MarketInfo = {
          ...mockMarginCheckMarketInfo(
            mockTokensData({
              BTC: { decimals: 6, prices: { minPrice: price * PRECISION, maxPrice: price * PRECISION } },
            }),
            {
              longInterestUsd: 20_000n * PRECISION,
              shortInterestUsd: 10_000n * PRECISION,
              positionFeeFactorForBalanceWasImproved: 6n * 10n ** 26n,
              positionFeeFactorForBalanceWasNotImproved: 6n * 10n ** 26n,
            }
          ),
          tradeMath: "gmsol",
          minCollateralUsd: 5n * PRECISION,
        };
        const params = {
          marketInfo,
          collateralToken: marketInfo.indexToken,
          collateralAmount: collateral * 1_000_000n,
          collateralUsd: collateral * price * PRECISION,
          sizeInUsd: 1000n * PRECISION,
          sizeInTokens: 10_000_000n,
          pendingFundingFeesUsd: funding * price * PRECISION,
          pendingBorrowingFeesUsd: 2n * PRECISION,
          pendingImpactAmount: 0n,
          minCollateralUsd: PRECISION,
          isLong,
          userReferralInfo: undefined,
        };
        for (const fundingFeeAmount of [undefined, funding * 1_000_000n]) {
          const actual = getLiquidationPrice({ ...params, fundingFeeAmount });
          if (expected === undefined) expect(actual).toBeUndefined();
          else {
            expect(actual).toBeDefined();
            // One Rust unit-price step for a token with six decimals.
            expect(actual! - expected).toBeGreaterThanOrEqual(0n);
            expect(actual! - expected).toBeLessThan(10n ** 16n);
          }
        }
        if (isLong && collateral === 10n && funding === 1n) {
          expect(getLiquidationPrice({ ...params, marketInfo: { ...marketInfo, tradeMath: undefined } })).toBe(
            usd("1007.6") / 19n
          );
        }
      }
    }
  });
});

describe("EVM liquidation price", () => {
  it("values the funding owed in index-equivalent collateral at the liquidation price", () => {
    const btcPrices = { minPrice: usd("100000"), maxPrice: usd("100000") };
    const tokensData = mockTokensData({
      ETH: { prices: { minPrice: usd("2238.122929246671"), maxPrice: usd("2238.122929246671") } },
      BTC: { isSynthetic: true, prices: btcPrices },
      WBTC: { address: "WBTC", name: "Wrapped Bitcoin", symbol: "BTC", decimals: 18, prices: btcPrices },
    });
    const liquidationFactor = usd("0.005");
    const minCollateralUsd = usd("1");
    const weth = { market: "ETH-ETH-USDC", collateral: "ETH", feeFactor: usd("0.0007"), impactFactor: usd("0.01") };

    const cases: {
      name: string;
      market: string;
      collateral: string;
      isLong: boolean;
      sizeInUsd: bigint;
      sizeInTokens: bigint;
      collateralAmount: bigint;
      fundingFeeAmount: bigint;
      borrowingUsd: bigint;
      feeFactor: bigint;
      impactFactor: bigint;
      onChainPrice?: bigint;
      hasPrice?: false;
    }[] = [
      {
        // Reader.isPositionLiquidatable flips at onChainPrice for this position at Arbitrum block 521637011
        name: "recorded WETH short",
        ...weth,
        isLong: false,
        sizeInUsd: usd("2740036.31980427626177387123979331729"),
        sizeInTokens: 799909837986426323532n,
        collateralAmount: 587819787400706175153n,
        fundingFeeAmount: 44129191041547970203n,
        borrowingUsd: usd("101994.985119321664697627456589705987"),
        feeFactor: usd("0.0006"),
        impactFactor: 0n,
        onChainPrice: usd("10236.1443"),
      },
      {
        name: "WETH long",
        ...weth,
        isLong: true,
        sizeInUsd: usd("12000"),
        sizeInTokens: eth("5"),
        collateralAmount: eth("1"),
        fundingFeeAmount: eth("0.05"),
        borrowingUsd: usd("30"),
      },
      {
        name: "WETH short",
        ...weth,
        isLong: false,
        sizeInUsd: usd("10000"),
        sizeInTokens: eth("4"),
        collateralAmount: eth("1.5"),
        fundingFeeAmount: eth("0.1"),
        borrowingUsd: usd("20"),
      },
      {
        name: "short profit covers funding exceeding collateral",
        ...weth,
        isLong: false,
        sizeInUsd: usd("10000"),
        sizeInTokens: eth("2"),
        collateralAmount: eth("1"),
        fundingFeeAmount: eth("3"),
        borrowingUsd: usd("20"),
      },
      {
        name: "no funding or fees",
        ...weth,
        isLong: true,
        sizeInUsd: usd("12000"),
        sizeInTokens: eth("5"),
        collateralAmount: eth("1"),
        fundingFeeAmount: 0n,
        borrowingUsd: 0n,
        feeFactor: 0n,
        impactFactor: 0n,
      },
      {
        name: "18-decimal collateral for an 8-decimal index",
        market: "BTC-WBTC-USDC",
        collateral: "WBTC",
        isLong: true,
        sizeInUsd: usd("50000"),
        sizeInTokens: 50_000_000n,
        collateralAmount: eth("0.1"),
        fundingFeeAmount: eth("0.002"),
        borrowingUsd: usd("25"),
        feeFactor: usd("0.0007"),
        impactFactor: usd("0.01"),
      },
      {
        name: "short size equal to the collateral net of funding",
        ...weth,
        isLong: false,
        sizeInUsd: usd("4800"),
        sizeInTokens: eth("2"),
        collateralAmount: eth("2.1"),
        fundingFeeAmount: eth("0.1"),
        borrowingUsd: 0n,
        hasPrice: false,
      },
    ];

    for (const c of cases) {
      const marketInfo = mockMarketsInfoData(tokensData, [c.market], {
        [c.market]: {
          minCollateralFactorForLiquidation: liquidationFactor,
          positionFeeFactorForBalanceWasNotImproved: c.feeFactor,
          maxPositionImpactFactorForLiquidations: c.impactFactor,
        },
      })[c.market];
      const collateralToken = getTokenData(tokensData, c.collateral)!;
      const toCollateralUsd = (amount: bigint) =>
        convertToUsd(amount, collateralToken.decimals, collateralToken.prices.minPrice)!;

      const getRemainingCollateralUsd = (price: bigint) => {
        const toUsd = (amount: bigint, decimals: number) => (amount * price) / expandDecimals(1, decimals);
        const positionValueUsd = toUsd(c.sizeInTokens, marketInfo.indexToken.decimals);
        return (
          toUsd(c.collateralAmount - c.fundingFeeAmount, collateralToken.decimals) +
          (c.isLong ? positionValueUsd - c.sizeInUsd : c.sizeInUsd - positionValueUsd) -
          applyFactor(c.sizeInUsd, c.impactFactor) -
          c.borrowingUsd -
          applyFactor(c.sizeInUsd, c.feeFactor)
        );
      };
      const thresholdUsd = bigMath.max(applyFactor(c.sizeInUsd, liquidationFactor), minCollateralUsd);
      const [safeSide, liquidatableSide] = c.isLong ? [1_000_001n, 999_999n] : [999_999n, 1_000_001n];

      // getPositionInfo passes the exact funding amount, other callers only its USD value
      for (const fundingFeeAmount of [c.fundingFeeAmount, undefined]) {
        const params = {
          marketInfo,
          collateralToken,
          sizeInUsd: c.sizeInUsd,
          sizeInTokens: c.sizeInTokens,
          collateralAmount: c.collateralAmount,
          collateralUsd: toCollateralUsd(c.collateralAmount),
          pendingFundingFeesUsd: toCollateralUsd(c.fundingFeeAmount),
          fundingFeeAmount,
          pendingBorrowingFeesUsd: c.borrowingUsd,
          pendingImpactAmount: 0n,
          minCollateralUsd,
          isLong: c.isLong,
          useMaxPriceImpact: true,
          userReferralInfo: undefined,
        };
        const liquidationPrice = getLiquidationPrice(params);
        expect(
          getLiquidationPrice({
            ...params,
            collateralToken: { ...collateralToken, prices: { minPrice: 0n, maxPrice: 0n } },
          }),
          c.name
        ).toBe(fundingFeeAmount === undefined && params.pendingFundingFeesUsd !== 0n ? undefined : liquidationPrice);

        if (c.hasPrice === false) {
          expect(liquidationPrice, c.name).toBeUndefined();
          continue;
        }

        expect(liquidationPrice, c.name).toBeDefined();
        if (c.onChainPrice !== undefined) {
          expect(bigMath.abs(liquidationPrice! - c.onChainPrice) * 1_000_000n < c.onChainPrice, c.name).toBe(true);
        }
        const safeUsd = getRemainingCollateralUsd((liquidationPrice! * safeSide) / 1_000_000n);
        const liquidatableUsd = getRemainingCollateralUsd((liquidationPrice! * liquidatableSide) / 1_000_000n);
        expect(safeUsd > thresholdUsd, c.name).toBe(true);
        expect(liquidatableUsd < thresholdUsd, c.name).toBe(true);
      }
    }
  });
  it("values the pending impact, the trader pnl cap and a short's collateral at the liquidation price TRD-242", () => {
    const btc = (value: string) => parseUnits(value, 8);
    const usdc = (value: string) => parseUnits(value, 6);
    const usdByBtc = (amount: bigint, price: bigint) => (amount * price) / expandDecimals(1, 8);
    const minCollateralUsd = usd("1");
    const longPool = { interestInTokens: btc("50"), interestUsd: usd("1000000"), poolAmount: btc("100"), capBps: 100n };
    const history = {
      realizedPnlUsd: usd("4000"),
      realizedUncappedPnlUsd: usd("5000"),
      cappedPnlPoolTokenAmount: btc("0.2"),
      // 0.2 BTC of allowance: allowance per price * BTC price per unit / 1e30
      cappedPnlAllowancePerPrice: btc("0.2") * expandDecimals(1, 30),
    };
    const base = { sizeInUsd: usd("100000"), sizeInTokens: btc("5"), borrowingUsd: 0n, pendingImpactAmount: 0n };

    const cases = [
      {
        name: "short, BTC collateral at the min price",
        isLong: false,
        spread: ["19990", "20010"],
        collateral: "BTC",
        collateralAmount: btc("0.5"),
        ...base,
      },
      {
        name: "long, pending impact at the max price",
        isLong: true,
        spread: ["20000", "20000"],
        collateral: "USDC",
        collateralAmount: usdc("10000"),
        ...base,
        pendingImpactAmount: -btc("0.05"),
      },
      {
        name: "long liquidated at the mark, safe again once the capped profit covers the fees",
        isLong: true,
        spread: ["20000", "20000"],
        collateral: "USDC",
        collateralAmount: usdc("1000"),
        ...base,
        borrowingUsd: usd("3000"),
        pool: longPool,
      },
      {
        name: "same with a capped close history",
        isLong: true,
        spread: ["20000", "20000"],
        collateral: "USDC",
        collateralAmount: usdc("1000"),
        ...base,
        borrowingUsd: usd("3000"),
        pool: longPool,
        history,
      },
      {
        // the history bound turns the margin negative at ~25,822 and positive again before ~16,180
        name: "healthy long with a capped close history, two flips below the mark",
        isLong: true,
        spread: ["26000", "26000"],
        collateral: "USDC",
        collateralAmount: usdc("1500"),
        sizeInUsd: usd("80000"),
        sizeInTokens: btc("5"),
        borrowingUsd: usd("2000"),
        pendingImpactAmount: 0n,
        pool: { interestInTokens: btc("60"), interestUsd: usd("960000"), poolAmount: btc("99.5"), capBps: 387n },
        history: {
          realizedPnlUsd: usd("20000"),
          realizedUncappedPnlUsd: usd("25000"),
          cappedPnlPoolTokenAmount: btc("0.5"),
          cappedPnlAllowancePerPrice: btc("0.5") * expandDecimals(1, 30),
        },
      },
      {
        // the cap starts binding near $24,300 and the history drops the margin there: a band narrower than the scan step
        name: "healthy long with a capped close history, a narrow band past the cap switch",
        isLong: true,
        spread: ["29997", "30003"],
        collateral: "USDC",
        collateralAmount: usdc("30000"),
        sizeInUsd: usd("1000000"),
        sizeInTokens: btc("44.44444444"),
        borrowingUsd: usd("50000"),
        pendingImpactAmount: 0n,
        pool: { interestInTokens: btc("60"), interestUsd: usd("1440000"), poolAmount: btc("100"), capBps: 500n },
        history: {
          realizedPnlUsd: usd("80000"),
          realizedUncappedPnlUsd: usd("100000"),
          cappedPnlPoolTokenAmount: btc("0.83333333"),
          cappedPnlAllowancePerPrice: btc("0.83333333") * expandDecimals(1, 30),
        },
      },
      {
        // no history: the capped profit falls to ~$4,125 near $21,800 and rises again before the cap stops binding
        // near $12,100, so the margin dips below the threshold between ~$21,439 and ~$22,171 inside one capped stretch
        name: "healthy long without a history, a dip inside one capped stretch",
        isLong: true,
        spread: ["40000", "40000"],
        collateral: "USDC",
        collateralAmount: usdc("1000"),
        sizeInUsd: usd("50000"),
        sizeInTokens: btc("12.5"),
        borrowingUsd: usd("4876"),
        pendingImpactAmount: 0n,
        pool: { interestInTokens: btc("60"), interestUsd: usd("720000"), poolAmount: btc("100"), capBps: 50n },
      },
      {
        // collateral tokens equal the size in tokens, so the estimate has no denominator; the spread still makes the
        // short lose more than its collateral gains as the price rises
        name: "short with BTC collateral equal to its size in tokens",
        isLong: false,
        spread: ["19990", "20010"],
        collateral: "BTC",
        collateralAmount: btc("1"),
        sizeInUsd: usd("20000"),
        sizeInTokens: btc("1"),
        borrowingUsd: usd("19800"),
        pendingImpactAmount: 0n,
      },
      {
        // with the cap the profit tops out near $816, so it never covers the fees
        name: "short with BTC collateral liquidated at the mark and at any lower price",
        isNeverSafe: true,
        isLong: false,
        spread: ["20000", "20000"],
        collateral: "BTC",
        collateralAmount: btc("0.025"),
        sizeInUsd: usd("50000"),
        sizeInTokens: btc("2.45"),
        borrowingUsd: usd("2500"),
        pendingImpactAmount: 0n,
        pool: { interestInTokens: btc("60"), interestUsd: usd("1500000"), poolAmount: usdc("2000000"), capBps: 100n },
      },
    ] as const;

    for (const c of cases) {
      const [minPrice, maxPrice] = c.spread.map(usd);
      const tokensData = mockTokensData({ BTC: { prices: { minPrice, maxPrice } } });
      const pool = "pool" in c ? c.pool : undefined;
      const side = c.isLong ? "long" : "short";
      const marketInfo = mockMarginCheckMarketInfo(tokensData, {
        useV221LiquidationImpact: true,
        maxPositionImpactFactorNegative: PRECISION,
        maxPositionImpactFactorForLiquidations: PRECISION,
        ...(pool && {
          [`${side}InterestInTokens`]: pool.interestInTokens,
          [`${side}InterestUsd`]: pool.interestUsd,
          [`${side}PoolAmount`]: pool.poolAmount,
          [`maxPnlFactorForTraders${c.isLong ? "Long" : "Short"}`]: (PRECISION * pool.capBps) / 10_000n,
        }),
      });
      const collateralToken = getTokenData(tokensData, c.collateral)!;
      const usdcPrices = getTokenData(tokensData, "USDC")!.prices;
      const h = "history" in c ? c.history : undefined;
      const markPrice = c.isLong ? minPrice : maxPrice;
      const thresholdUsd = bigMath.max(
        applyFactor(c.sizeInUsd, marketInfo.minCollateralFactorForLiquidation),
        minCollateralUsd
      );

      // PositionUtils.isPositionLiquidatable with both BTC prices moved to a close mark price of `price`
      const getIsLiquidatable = (price: bigint) => {
        const [btcMin, btcMax] = [(minPrice * price) / markPrice, (maxPrice * price) / markPrice];
        const collateralUsd =
          c.collateral === "BTC" ? usdByBtc(c.collateralAmount, btcMin) : c.collateralAmount * expandDecimals(1, 24);
        const uncappedPnl = c.isLong
          ? usdByBtc(c.sizeInTokens, btcMin) - c.sizeInUsd
          : c.sizeInUsd - usdByBtc(c.sizeInTokens, btcMax);
        let pnl = uncappedPnl;

        if (pnl > 0n && pool) {
          const [realized, realizedUncapped] = [h?.realizedPnlUsd ?? 0n, h?.realizedUncappedPnlUsd ?? 0n];
          // the pnl token is BTC for longs, USDC for shorts
          const poolTokens = pool.poolAmount + (h?.cappedPnlPoolTokenAmount ?? 0n);
          const poolUsd = c.isLong ? usdByBtc(poolTokens, btcMin) : poolTokens * expandDecimals(1, 24);
          const poolPnl =
            (c.isLong
              ? usdByBtc(pool.interestInTokens, btcMax) - pool.interestUsd
              : pool.interestUsd - usdByBtc(pool.interestInTokens, btcMin)) +
            (realizedUncapped - realized) +
            realized;
          const cappedPoolPnl = bigMath.min(poolPnl, (poolUsd * pool.capBps) / 10_000n);

          if (cappedPoolPnl < poolPnl && cappedPoolPnl > 0n) {
            pnl = (pnl * cappedPoolPnl) / poolPnl;

            if (h) {
              const allowanceUsd = bigMath.min(
                (h.cappedPnlAllowancePerPrice * btcMin) / expandDecimals(1, 38),
                realizedUncapped
              );
              pnl = bigMath.clamp(allowanceUsd + pnl - realized, 0n, uncappedPnl);
            }
          }
        }

        // a profit is paid in the pnl token at its max price and valued at its min price
        if (pnl > 0n) {
          const [pnlTokenMin, pnlTokenMax] = c.isLong ? [btcMin, btcMax] : [usdcPrices.minPrice, usdcPrices.maxPrice];
          pnl = (pnl * pnlTokenMin) / pnlTokenMax;
        }

        const pendingImpactUsd = usdByBtc(c.pendingImpactAmount, c.pendingImpactAmount > 0n ? btcMin : btcMax);

        return collateralUsd + pnl + bigMath.min(pendingImpactUsd, 0n) - c.borrowingUsd < thresholdUsd;
      };

      const liquidationPrice = getLiquidationPrice({
        marketInfo,
        collateralToken,
        sizeInUsd: c.sizeInUsd,
        sizeInTokens: c.sizeInTokens,
        collateralAmount: c.collateralAmount,
        collateralUsd: convertToUsd(c.collateralAmount, collateralToken.decimals, collateralToken.prices.minPrice)!,
        pendingFundingFeesUsd: 0n,
        pendingBorrowingFeesUsd: c.borrowingUsd,
        pendingImpactAmount: c.pendingImpactAmount,
        minCollateralUsd,
        isLong: c.isLong,
        userReferralInfo: undefined,
        cappedPnlHistory: h,
      })!;
      const isLiquidatableAtMark = getIsLiquidatable(markPrice);
      const toward = (price: bigint, target: bigint) => price + (target - price) / 1_000_000n;

      expect(liquidationPrice, c.name).toBeDefined();
      // past the mark exactly when the contract liquidates there, as the "Invalid liquidation price" check reads it
      expect(c.isLong ? liquidationPrice > markPrice : liquidationPrice < markPrice, c.name).toBe(isLiquidatableAtMark);
      // the nearest flip: every price between the mark and the result keeps the mark's state, the next one flips
      for (let i = 1n; i < 200n; i++) {
        expect(getIsLiquidatable(markPrice + ((liquidationPrice - markPrice) * i) / 200n), c.name).toBe(
          isLiquidatableAtMark
        );
      }
      expect(getIsLiquidatable(toward(liquidationPrice, markPrice)), c.name).toBe(isLiquidatableAtMark);
      expect(getIsLiquidatable(toward(liquidationPrice, 2n * liquidationPrice - markPrice)), c.name).toBe(
        !isLiquidatableAtMark || "isNeverSafe" in c
      );
    }
  });
});

describe("EVM liquidation price in profit", () => {
  it("counts a positive pnl at the pnl token's min over max price, as the contract pays it in that token", () => {
    const tokensData = mockTokensData({
      ETH: { prices: { minPrice: usd("1998"), maxPrice: usd("2002") } },
      USDC: { prices: { minPrice: usd("0.999"), maxPrice: usd("1.001") } },
      BTC: { isSynthetic: true, prices: { minPrice: usd("50000"), maxPrice: usd("50000") } },
      WBTC: {
        address: "WBTC",
        name: "Wrapped Bitcoin",
        symbol: "WBTC",
        decimals: 8,
        tracksPriceOf: "BTC",
        prices: { minPrice: usd("49950"), maxPrice: usd("50050") },
      },
    });
    const btc = (value: string) => parseUnits(value, 8);

    // the borrowing fee is over the collateral, so only a profit keeps each position open
    const cases = [
      { name: "long, stable collateral", market: "ETH-ETH-USDC", collateral: "USDC", isLong: true },
      { name: "long, index collateral", market: "ETH-ETH-USDC", collateral: "ETH", isLong: true },
      { name: "long, collateral tracking the index", market: "BTC-WBTC-USDC", collateral: "WBTC", isLong: true },
      { name: "short, profit paid in the short token", market: "ETH-ETH-USDC", collateral: "USDC", isLong: false },
    ];

    for (const c of cases) {
      const marketInfo = mockMarketsInfoData(tokensData, [c.market], {
        [c.market]: {
          minCollateralFactorForLiquidation: usd("0.005"),
          positionFeeFactorForBalanceWasNotImproved: 0n,
          maxPositionImpactFactorForLiquidations: 0n,
        },
      })[c.market];
      const { indexToken } = marketInfo;
      const collateralToken = getTokenData(tokensData, c.collateral)!;
      const isBtc = c.market.startsWith("BTC");
      const sizeInUsd = usd("10000");
      const sizeInTokens = isBtc ? btc("0.2") : eth("5");
      const collateralUsd = usd("10");
      const collateralAmount = convertToTokenAmount(
        collateralUsd,
        collateralToken.decimals,
        collateralToken.prices.minPrice
      )!;
      const borrowingUsd = usd("100");
      const thresholdUsd = applyFactor(sizeInUsd, usd("0.005"));
      const { minPrice, maxPrice } = (c.isLong ? marketInfo.longToken : marketInfo.shortToken).prices;
      const indexPrice = c.isLong ? indexToken.prices.minPrice : indexToken.prices.maxPrice;

      const getRemainingCollateralUsd = (price: bigint) => {
        const positionValueUsd = convertToUsd(sizeInTokens, indexToken.decimals, price)!;
        const pnlUsd = c.isLong ? positionValueUsd - sizeInUsd : sizeInUsd - positionValueUsd;
        const countedPnlUsd = pnlUsd > 0n ? (pnlUsd * minPrice) / maxPrice : pnlUsd;
        const collateralValueUsd = c.collateral === "USDC" ? collateralUsd : (collateralUsd * price) / indexPrice;

        return collateralValueUsd - borrowingUsd + countedPnlUsd;
      };

      const liquidationPrice = getLiquidationPrice({
        marketInfo,
        collateralToken,
        sizeInUsd,
        sizeInTokens,
        collateralAmount,
        collateralUsd,
        pendingFundingFeesUsd: 0n,
        fundingFeeAmount: 0n,
        pendingBorrowingFeesUsd: borrowingUsd,
        pendingImpactAmount: 0n,
        minCollateralUsd: usd("1"),
        isLong: c.isLong,
        useMaxPriceImpact: true,
        userReferralInfo: undefined,
      })!;
      const [safeSide, liquidatableSide] = c.isLong ? [1_000_001n, 999_999n] : [999_999n, 1_000_001n];

      expect(getRemainingCollateralUsd((liquidationPrice * safeSide) / 1_000_000n) > thresholdUsd, c.name).toBe(true);
      expect(getRemainingCollateralUsd((liquidationPrice * liquidatableSide) / 1_000_000n) < thresholdUsd, c.name).toBe(
        true
      );
    }
  });
});

describe("EVM min collateral in profit", () => {
  it("counts a positive pnl at the pnl token's min over max price in the min collateral checks", () => {
    const tokensData = mockTokensData({ ETH: { prices: { minPrice: usd("1998"), maxPrice: usd("2002") } } });
    const marketInfo = mockMarketsInfoData(tokensData, ["ETH-ETH-USDC"], {
      "ETH-ETH-USDC": {
        minCollateralFactor: usd("0.01"),
        minCollateralFactorForOpenInterestLong: 0n,
        positionFeeFactorForBalanceWasNotImproved: 0n,
        maxPositionImpactFactorForLiquidations: 0n,
      },
    })["ETH-ETH-USDC"];
    const collateralToken = getTokenData(tokensData, "USDC")!;
    const sizeInUsd = usd("100000");
    const sizeInTokens = eth("50");
    // the contract counts $100.1 of profit as 100.1 / 2002 * 1998 = $99.9
    const profitUsd = usd("100.1");

    const getMinCollateralUsd = (pnl: bigint) =>
      getMinCollateralUsdForLiquidationPrice({
        sizeInUsd,
        sizeInTokens,
        marketInfo,
        pendingImpactAmount: 0n,
        minCollateralUsd: usd("1"),
        pnl,
        isLong: true,
        userReferralInfo: undefined,
      });
    expect(getMinCollateralUsd(profitUsd) - getMinCollateralUsd(0n)).toBe(-usd("99.9"));
    expect(getMinCollateralUsd(-usd("100")) - getMinCollateralUsd(0n)).toBe(usd("100"));

    // 1% of the size is $1,000: $900.1 of collateral plus $99.9 of counted profit is just short of it
    for (const [remainingCollateralUsd, isBelow] of [
      [usd("900.1") - 1n, true],
      [usd("900.1"), false],
    ] as const) {
      const position = {
        marketInfo,
        sizeInUsd,
        sizeInTokens,
        isLong: true,
        pendingImpactAmount: 0n,
        pnl: profitUsd,
        closingFeeUsd: 0n,
        remainingCollateralUsd,
        collateralAmount: expandDecimals(1000, collateralToken.decimals),
        collateralToken,
      } as PositionInfoLoaded;
      expect(getIsPositionBelowMinCollateralForLeverage(position), String(remainingCollateralUsd)).toBe(isBelow);
    }
  });
});

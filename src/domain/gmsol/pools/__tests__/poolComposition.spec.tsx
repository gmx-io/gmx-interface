import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { GMSOL_GLVS } from "config/gmsol/glvs";
import { GMSOL_MARKETS } from "config/gmsol/markets";
import { getMaxUsdCapUsdInGmGlvMarket } from "domain/synthetics/markets/glv";
import type { GlvInfo } from "domain/synthetics/markets/types";
import { createMockMarketInfo } from "domain/testUtils/mockMarketInfo";

import { CompositionTable } from "components/MarketStats/components/CompositionTable";
import { useCompositionData, getCompositionPercentage } from "components/MarketStats/hooks/useCompositionData";

// Restore the real SDK re-export after Vitest's export-star cycle; no calculation is mocked.
vi.mock("domain/synthetics/markets", async (original) => {
  const actual = await original<object>();
  const utils = await import("domain/synthetics/markets/utils");
  const sdkUtils = await import("sdk/utils/markets/utils");
  return {
    ...actual,
    getPoolUsdWithoutPnl: (...args: Parameters<typeof sdkUtils.getPoolUsdWithoutPnl>) =>
      sdkUtils.getPoolUsdWithoutPnl(...args),
    isMarketInfo: (...args: Parameters<typeof utils.isMarketInfo>) => utils.isMarketInfo(...args),
  };
});

const usd = 10n ** 30n;
const lpUnit = 10n ** 9n;
const config = GMSOL_MARKETS.filter((m) => m.longTokenAddress !== m.shortTokenAddress);
function market(index: number, long: bigint, short: bigint) {
  const m = config[index];
  const base = createMockMarketInfo();
  return {
    ...base,
    ...m,
    indexToken: { ...base.indexToken, address: m.indexTokenAddress },
    longToken: {
      ...base.longToken,
      address: m.longTokenAddress,
      symbol: "WSOL",
      decimals: 9,
      prices: { minPrice: usd, maxPrice: usd },
    },
    shortToken: {
      ...base.shortToken,
      address: m.shortTokenAddress,
      symbol: "USDC",
      decimals: 6,
      prices: { minPrice: usd, maxPrice: usd },
    },
    longPoolAmount: long * lpUnit,
    shortPoolAmount: short * 10n ** 6n,
  };
}
const token = (address: string) => ({
  address,
  decimals: 9,
  symbol: "GM",
  name: "GM",
  totalSupply: 100n * lpUnit,
  prices: { minPrice: 10n * usd, maxPrice: 10n * usd },
});
afterEach(cleanup);
function wrap(child: React.ReactNode) {
  i18n.loadAndActivate({ locale: "en", messages: {} });
  return <I18nProvider i18n={i18n}>{child}</I18nProvider>;
}
it("weights Solana GLV backing by owned GM supply and preserves the EVM default TRD-116", () => {
  const first = market(0, 900n, 100n);
  const second = market(1, 100n, 900n);
  // Both configured members have the same collateral pair.
  expect(first.longTokenAddress).toBe(second.longTokenAddress);
  expect(first.shortTokenAddress).toBe(second.shortTokenAddress);
  const tokens = {
    [first.marketTokenAddress]: token(first.marketTokenAddress),
    [second.marketTokenAddress]: token(second.marketTokenAddress),
  };
  const glv = {
    isGlv: true,
    isBackingByGmSupply: true,
    glvTokenAddress: GMSOL_GLVS[0].address,
    markets: [
      {
        address: first.marketTokenAddress,
        gmBalance: 9n * lpUnit,
        maxMarketTokenBalanceUsd: 10000n * usd,
        glvMaxMarketTokenBalanceAmount: 100n * lpUnit,
      },
      {
        address: second.marketTokenAddress,
        gmBalance: 1n * lpUnit,
        maxMarketTokenBalanceUsd: 10000n * usd,
        glvMaxMarketTokenBalanceAmount: 100n * lpUnit,
      },
    ],
  } as GlvInfo;
  let current!: ReturnType<typeof useCompositionData>;
  function Probe() {
    current = useCompositionData({
      glvOrMarketInfo: { ...glv },
      glvAndMarketsInfoData: { [first.marketTokenAddress]: first, [second.marketTokenAddress]: second },
      marketTokensData: tokens,
    });
    return <CompositionTable composition={current.backing} compositionType="backing" />;
  }
  const view = render(wrap(<Probe />));
  for (const [a, b, expected] of [
    [9n, 1n, 82],
    [1n, 9n, 18],
    [0n, 10n, 10],
  ] as const) {
    glv.markets[0].gmBalance = a * lpUnit;
    glv.markets[1].gmBalance = b * lpUnit;
    glv.markets = [...glv.markets];
    // The hook's memo follows its immutable read model.
    view.rerender(wrap(<Probe />));
    const total = current.backing.reduce((sum, item) => sum + item.amount, 0n);
    expect(
      getCompositionPercentage(
        current.backing.find((item) => item.token.address === first.longTokenAddress)!.amount,
        total
      )
    ).toBe(expected);
  }
  glv.isBackingByGmSupply = false;
  view.rerender(wrap(<Probe />));
  const total = current.backing.reduce((sum, item) => sum + item.amount, 0n);
  expect(getCompositionPercentage(current.backing[0].amount, total)).toBe(50);
});

it("interprets each Solana zero cap independently without changing EVM semantics TRD-116", () => {
  const gm = token(config[0].marketTokenAddress);
  const member = {
    address: gm.address,
    isDisabled: false,
    gmBalance: 0n,
    maxMarketTokenBalanceUsd: 0n,
    glvMaxMarketTokenBalanceAmount: 0n,
  };
  for (const [amount, value, expected] of [
    [2n * lpUnit, 0n, 20n * usd],
    [0n, 7n * usd, 7n * usd],
    [2n * lpUnit, 7n * usd, 7n * usd],
    [0n, 0n, (((1n << 64n) - 1n) * 10n * usd) / lpUnit],
  ] as const) {
    expect(
      getMaxUsdCapUsdInGmGlvMarket({
        market: {
          ...member,
          areZeroCapsUnlimited: true,
          glvMaxMarketTokenBalanceAmount: amount,
          maxMarketTokenBalanceUsd: value,
        },
        gmToken: gm,
      })
    ).toBe(expected);
  }
  expect(
    getMaxUsdCapUsdInGmGlvMarket({ market: { ...member, glvMaxMarketTokenBalanceAmount: 2n * lpUnit }, gmToken: gm })
  ).toBe(0n);
});

it("uses the selected GLV CAP price consistently while retaining EVM and zero-cap policies TRD-116", () => {
  const first = market(0, 19000n, 1000n);
  const gm = {
    ...token(first.marketTokenAddress),
    totalSupply: 20000n * lpUnit,
    prices: { minPrice: usd, maxPrice: (101n * usd) / 100n },
  };
  const member = {
    address: gm.address,
    gmBalance: 9950n * lpUnit,
    maxMarketTokenBalanceUsd: 0n,
    glvMaxMarketTokenBalanceAmount: 10000n * lpUnit,
    areZeroCapsUnlimited: true,
    isDisabled: false,
  };
  const glv = {
    isGlv: true,
    isBackingByGmSupply: true,
    glvTokenAddress: GMSOL_GLVS[0].address,
    markets: [member],
  } as GlvInfo;
  let current!: ReturnType<typeof useCompositionData>;
  let depositPriceType: "midPrice" | "maxPrice" | undefined = "maxPrice";
  function Probe() {
    current = useCompositionData({
      glvOrMarketInfo: { ...glv },
      glvAndMarketsInfoData: { [gm.address]: first },
      marketTokensData: { [gm.address]: gm },
      depositPriceType,
    });
    return <CompositionTable composition={current.market} compositionType="market" />;
  }
  const view = render(wrap(<Probe />));
  expect(current.market[0].tvl[0]).toBe((100495n * usd) / 10n);
  expect.soft(current.market[0].tvl[1]).toBe(10100n * usd);
  expect.soft(view.container.textContent?.replace(/\u200a/g, "")).toContain("$10.1k");
  for (const [amountCap, valueCap, expected] of [
    [10000n * lpUnit, 10050n * usd, 10050n * usd],
    [0n, 12000n * usd, 12000n * usd],
    [0n, 0n, (((1n << 64n) - 1n) * 101n * usd) / (100n * lpUnit)],
  ] as const) {
    member.glvMaxMarketTokenBalanceAmount = amountCap;
    member.maxMarketTokenBalanceUsd = valueCap;
    view.rerender(wrap(<Probe />));
    expect.soft(current.market[0].tvl[1]).toBe(expected);
  }
  member.glvMaxMarketTokenBalanceAmount = 10000n * lpUnit;
  member.maxMarketTokenBalanceUsd = 20000n * usd;
  member.areZeroCapsUnlimited = false;
  for (const policy of [undefined, "midPrice"] as const) {
    depositPriceType = policy;
    view.rerender(wrap(<Probe />));
    expect(current.market[0].tvl[1]).toBe(10000n * usd);
  }
  depositPriceType = "maxPrice";
  gm.prices = { minPrice: usd, maxPrice: usd };
  view.rerender(wrap(<Probe />));
  expect(current.market[0].tvl[1]).toBe(10000n * usd);
});

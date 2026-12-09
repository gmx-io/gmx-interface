import type * as GmsolSdk from "@gmsol-labs/gmsol-sdk";
import * as bindings from "@gmsol-labs/gmsol-sdk/index_bg.js";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { useMemo } from "react";
import { SWRConfig, mutate } from "swr";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

import { GMSOL_MARKETS } from "config/gmsol/markets";
import { getSolanaRpcUrl } from "config/rpc";
import { usePoolsData } from "context/PoolsDetailsContext/PoolsDataContext";
import {
  selectMarketsInfoData,
  selectMarketsInfoError,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import { createMockMarketInfo } from "domain/testUtils/mockMarketInfo";
import type { RawMarketsInfoData } from "sdk/utils/markets/types";
import type { TokensData } from "sdk/utils/tokens/types";

import { UnavailablePoolHoldings } from "components/GmList/UnavailablePoolHoldings";

import { GmsolMarketsUnavailableError } from "../../markets/gmsolMarketsUnavailable";
import { decodeGmsolGlv } from "../decodeGlv";
import type { GmsolPoolHoldings } from "../fetchPoolHoldings";
import { GmsolPoolsContext } from "../GmsolPoolsContext";
import { GmsolPoolsDataProvider } from "../GmsolPoolsDataProvider";
import { poolHoldingsSlotTracker } from "../PoolHoldingsSlotTracker";
import { simulateGmsolLiquidity } from "../simulateLiquidity";
import { useGmsolPoolData } from "../useGmsolPoolData";
import fixture from "./fixtures/glvValuation.json";

vi.mock("context/SyntheticsStateContext/utils", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSelector: (selector: unknown) => sources.selectors.get(selector),
}));
vi.mock("lib/wallets/solanaWalletSession", () => ({ useSolanaWalletSession: () => ({ address: "owner-a" }) }));

const sources = vi.hoisted(() => ({
  pools: vi.fn(),
  glvs: vi.fn(),
  holdings: vi.fn(),
  sdk: vi.fn(),
  valuationSlot: undefined as bigint | undefined,
  selectors: new Map<unknown, unknown>(),
  refreshWalletBalances: async () => undefined,
}));
vi.mock("../fetchPoolAccounts", () => ({
  fetchGmsolPoolAccounts: async (_addresses: unknown, options: import("lib/solana/rpc").SolanaAccountReadOptions) => {
    const data = await sources.pools();
    const slot = sources.valuationSlot ?? options.minContextSlot ?? 1n;
    options.onContext?.({ minSlot: slot, maxSlot: slot });
    return data;
  },
}));
vi.mock("../fetchGlvAccounts", () => ({ fetchGmsolGlvAccounts: () => sources.glvs() }));
vi.mock("../fetchPoolHoldings", () => ({
  fetchGmsolPoolHoldings: (input: Parameters<typeof import("../fetchPoolHoldings").fetchGmsolPoolHoldings>[0]) =>
    sources.holdings(input),
}));
vi.mock("../../loadGmsolSdk", () => ({ loadGmsolSdk: () => sources.sdk() }));

const sdk = bindings as typeof GmsolSdk & { __wbg_set_wasm: (exports: WebAssembly.Exports) => void };
const market = GMSOL_MARKETS.find((entry) =>
  fixture.constituents.some((pool) => pool.address === entry.marketTokenAddress)
)!;
const rawMarketsInfoData = { [market.marketTokenAddress]: market } as RawMarketsInfoData;
const tokensData: TokensData = Object.fromEntries(
  Object.entries(fixture.tokensData).map(([address, token]) => [
    address,
    {
      ...token,
      prices: { minPrice: BigInt(token.prices.minPrice), maxPrice: BigInt(token.prices.maxPrice) },
    },
  ])
);
const glvs = fixture.glvs.map((glv) => ({
  ...decodeGmsolGlv(glv.data, glv.address),
  name: glv.name,
  supply: BigInt(glv.supply),
  decimals: glv.decimals,
}));
function holdings(walletBalance: bigint, stakedBalance: bigint): GmsolPoolHoldings {
  return {
    minSlot: 1n,
    maxSlot: 1n,
    tokens: {
      [market.marketTokenAddress]: { walletBalance, stakedBalance, balance: walletBalance + stakedBalance },
    },
  };
}
beforeAll(async () => {
  const { instance } = await WebAssembly.instantiate(readFileSync(resolve("vendor/gmsol-sdk/index_bg.wasm")), {
    "./index_bg.js": bindings,
  });
  sdk.__wbg_set_wasm(instance.exports);
  (instance.exports.__wbindgen_start as () => void)();
});
beforeEach(() => {
  sources.valuationSlot = undefined;
  sources.selectors.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(fixture.now);
  sources.sdk.mockResolvedValue(sdk);
  sources.pools.mockResolvedValue({
    mints: Object.fromEntries(
      fixture.constituents.map((pool) => [pool.address, { supply: BigInt(pool.supply), decimals: pool.decimals }])
    ),
    marketAccounts: Object.fromEntries(fixture.constituents.map((pool) => [pool.address, pool.data])),
  });
  sources.glvs.mockResolvedValue(glvs);
  sources.holdings.mockResolvedValue(holdings(1500000000n, 1688520428n));
});
afterEach(async () => {
  cleanup();
  await mutate(() => true, undefined, { revalidate: false });
  vi.useRealTimers();
  vi.clearAllMocks();
});
const swrConfig = { dedupingInterval: 0, shouldRetryOnError: false };
async function mount(initialOwner = "owner-a") {
  let current: ReturnType<typeof useGmsolPoolData>;
  function Probe({ owner }: { owner?: string }) {
    const poolData = useGmsolPoolData({ enabled: true, owner, rawMarketsInfoData, tokensData });
    current = poolData;
    return null;
  }
  const view = (owner?: string) => (
    <SWRConfig value={swrConfig}>
      <Probe owner={owner} />
    </SWRConfig>
  );
  let rendered!: ReturnType<typeof render>;
  await act(async () => {
    rendered = render(view(initialOwner));
  });
  return { get: () => current!, rerender: (owner?: string) => rendered.rerender(view(owner)) };
}

it("keeps GM valuation and wallet holdings available during a GLV source failure and restores GLV TRD-116", async () => {
  sources.glvs.mockRejectedValue(new Error("GLV source unavailable"));
  const probe = await mount();
  await waitFor(() => {
    expect(probe.get().marketError).toBeUndefined();
    expect(probe.get().withdrawalMarketTokensData?.[market.marketTokenAddress]?.walletBalance).toBe(1500000000n);
  });
  const before = probe.get().withdrawalMarketTokensData![market.marketTokenAddress];
  expect(before.prices.minPrice).toBeGreaterThan(0n);
  expect(before.stakedBalance).toBe(1688520428n);
  expect(probe.get().marketError).toBeUndefined();
  expect(probe.get().glvError?.message).toBe("GLV source unavailable");
  expect(probe.get().glvInfo.glvData).toEqual({});
  sources.glvs.mockResolvedValue(glvs);
  await act(async () => {
    await probe.get().refetch();
  });
  await waitFor(() => expect(Object.keys(probe.get().glvInfo.glvData ?? {})).toHaveLength(glvs.length));
  expect(probe.get().glvError).toBeUndefined();
  expect(probe.get().withdrawalMarketTokensData![market.marketTokenAddress]).toEqual(before);
});

it("hides the previous owner's spendable and staked balances until the next owner resolves TRD-116", async () => {
  const probe = await mount();
  await waitFor(() => {
    expect(probe.get().marketError).toBeUndefined();
    expect(probe.get().withdrawalMarketTokensData?.[market.marketTokenAddress]?.walletBalance).toBe(1500000000n);
  });
  let finish!: (value: GmsolPoolHoldings) => void;
  sources.holdings.mockReturnValue(
    new Promise<GmsolPoolHoldings>((resolve) => {
      finish = resolve;
    })
  );
  probe.rerender("owner-b");
  const pending = probe.get().progressiveDepositMarketTokensData![market.marketTokenAddress];
  expect(pending.walletBalance).toBeUndefined();
  expect(pending.stakedBalance).toBeUndefined();
  expect(pending.prices).toBeUndefined();
  await act(async () => {
    finish(holdings(0n, 2500000000n));
  });
  await waitFor(() =>
    expect(probe.get().withdrawalMarketTokensData![market.marketTokenAddress].stakedBalance).toBe(2500000000n)
  );
  expect(probe.get().withdrawalMarketTokensData![market.marketTokenAddress].walletBalance).toBe(0n);
  probe.rerender(undefined);
  expect(probe.get().progressiveDepositMarketTokensData![market.marketTokenAddress].walletBalance).toBeUndefined();
  expect(probe.get().progressiveDepositMarketTokensData![market.marketTokenAddress].stakedBalance).toBeUndefined();
});

it("isolates a missing market price while preserving unknown holdings, healthy quotes and recovery TRD-116", async () => {
  const other = GMSOL_MARKETS.find(
    (entry) =>
      fixture.constituents.some((pool) => pool.address === entry.marketTokenAddress) &&
      ![market.indexTokenAddress, market.longTokenAddress, market.shortTokenAddress].includes(entry.indexTokenAddress)
  )!;
  const raw = { ...rawMarketsInfoData, [other.marketTokenAddress]: other } as RawMarketsInfoData;
  const incomplete = { ...tokensData };
  delete incomplete[other.indexTokenAddress];
  sources.holdings.mockResolvedValue({
    ...holdings(1500000000n, 1688520428n),
    tokens: {
      ...holdings(1500000000n, 1688520428n).tokens,
      ...Object.fromEntries(
        glvs.map((glv) => [
          glv.address,
          { walletBalance: 123000000000n, stakedBalance: 456000000000n, balance: 579000000000n },
        ])
      ),
      [other.marketTokenAddress]: { walletBalance: 12000000000n, stakedBalance: 34000000000n, balance: 46000000000n },
    },
  });
  let current!: ReturnType<typeof useGmsolPoolData>;
  function Probe({ prices, owner }: { prices: TokensData; owner: string | undefined }) {
    const poolData = useGmsolPoolData({ enabled: true, owner, rawMarketsInfoData: raw, tokensData: prices });
    current = poolData;
    const context = useMemo(() => ({ ...poolData, refreshWalletBalances: sources.refreshWalletBalances }), [poolData]);
    return (
      <GmsolPoolsContext.Provider value={context}>
        <GmsolPoolsDataProvider>
          <UnavailablePoolHoldings symbol="GM" />
          <UnavailablePoolHoldings symbol="GLV" />
        </GmsolPoolsDataProvider>
      </GmsolPoolsContext.Provider>
    );
  }
  const cache = new Map();
  const isolatedConfig = { ...swrConfig, provider: () => cache };
  i18n.loadAndActivate({ locale: "en", messages: {} });
  const view = (prices: TokensData, owner: string | null = "owner-a") => (
    <I18nProvider i18n={i18n}>
      <SWRConfig value={isolatedConfig}>
        <Probe prices={prices} owner={owner ?? undefined} />
      </SWRConfig>
    </I18nProvider>
  );
  let rendered!: ReturnType<typeof render>;
  await act(async () => {
    rendered = render(view(incomplete));
  });
  await waitFor(() => {
    expect(current.marketError?.message).toBeUndefined();
    expect(current.progressiveDepositMarketTokensData?.[other.marketTokenAddress]?.stakedBalance).toBe(34000000000n);
  });
  expect(screen.getByText(other.marketTokenAddress)).toBeTruthy();
  expect(screen.getByText(/12\.0000 GM/)).toBeTruthy();
  expect(screen.getByText(/34\.0000 GM/)).toBeTruthy();
  expect(screen.getByText(/123\.000 GLV/)).toBeTruthy();
  expect(screen.getByText(/456\.000 GLV/)).toBeTruthy();
  expect(screen.getAllByText("Value unavailable").length).toBeGreaterThan(0);
  expect(current.marketError).toBeUndefined();
  expect(current.marketErrors?.[other.marketTokenAddress]?.message).toBe("Solana pool token prices are unavailable");
  expect(current.depositMarketTokensData?.[market.marketTokenAddress]?.prices.minPrice).toBeGreaterThan(0n);
  expect(current.depositMarketTokensData?.[other.marketTokenAddress]).toBeUndefined();
  expect(current.progressiveDepositMarketTokensData?.[other.marketTokenAddress]?.prices).toBeUndefined();
  expect(current.progressiveDepositMarketTokensData?.[other.marketTokenAddress]?.walletBalance).toBe(12000000000n);
  // A healthy GM quote must not load the unrelated GLV's missing constituent price.
  const quoteInput = {
    operation: "deposit" as const,
    marketAddress: market.marketTokenAddress,
    longAmount: 0n,
    shortAmount: 100n * 10n ** BigInt(tokensData[market.shortTokenAddress].decimals),
    slippageBps: 100n,
  };
  const quote = simulateGmsolLiquidity(
    {
      sdk,
      pools: current.poolAccounts!,
      tokensData: incomplete,
      glvs: current.glvAccounts,
      virtualInventories: fixture.virtualInventories,
    },
    quoteInput
  );
  expect(quote.outputAmount).toBeGreaterThan(0n);
  for (const glv of glvs) {
    const affected = glv.markets.some((entry) => entry.address === other.marketTokenAddress);
    if (affected) expect(current.glvInfo.glvData?.[glv.address]).toBeUndefined();
    else expect(current.glvInfo.glvData?.[glv.address]?.glvToken.prices.minPrice).toBeGreaterThan(0n);
  }
  rendered.rerender(view(incomplete, null));
  expect(screen.queryByText("Value unavailable")).toBeNull();
  rendered.rerender(view(tokensData));
  await waitFor(() =>
    expect(current.depositMarketTokensData?.[other.marketTokenAddress]?.prices.minPrice).toBeGreaterThan(0n)
  );
  expect(screen.queryByText("Value unavailable")).toBeNull();
  expect(current.marketErrors).toEqual({});
  expect(Object.keys(current.glvInfo.glvData ?? {})).toHaveLength(glvs.length);
  for (const glv of glvs) {
    for (const token of [
      current.depositMarketTokensData?.[glv.address],
      current.withdrawalMarketTokensData?.[glv.address],
      current.progressiveDepositMarketTokensData?.[glv.address],
      current.glvInfo.glvData?.[glv.address]?.glvToken,
    ])
      expect(token).toMatchObject({
        balance: 123000000000n,
        walletBalance: 123000000000n,
        stakedBalance: 456000000000n,
      });
  }
});

it("never exposes a regressed or pre-execution wallet balance as fresh after refresh or remount TRD-116", async () => {
  const owner = "owner-slot-regression";
  sources.holdings.mockResolvedValue({ ...holdings(100n, 0n), minSlot: 200n, maxSlot: 200n });
  const probe = await mount(owner);
  const walletBalance = () => probe.get().withdrawalMarketTokensData?.[market.marketTokenAddress]?.walletBalance;
  await waitFor(() => expect(walletBalance()).toBe(100n));
  sources.holdings.mockResolvedValue({ ...holdings(150n, 0n), minSlot: 100n, maxSlot: 100n });
  await act(async () => {
    await expect(probe.get().refetch()).rejects.toThrow("required slot");
  });
  await waitFor(() => expect(walletBalance()).toBeUndefined());
  expect(probe.get().isStale).toBe(true);
  sources.holdings.mockResolvedValue({ ...holdings(90n, 0n), minSlot: 210n, maxSlot: 210n });
  await act(async () => {
    await probe.get().refetch();
  });
  await waitFor(() => expect(walletBalance()).toBe(90n));
  expect(probe.get().isStale).toBe(false);

  let finish!: (value: GmsolPoolHoldings) => void;
  sources.holdings.mockImplementationOnce(
    () =>
      new Promise<GmsolPoolHoldings>((resolve) => {
        finish = resolve;
      })
  );
  let refreshing!: Promise<void>;
  await act(async () => {
    refreshing = probe.get().refetch();
  });
  await waitFor(() => expect(finish).toBeDefined());
  await act(async () => {
    poolHoldingsSlotTracker.requireSlot(owner, 300n, getSolanaRpcUrl());
  });
  expect(walletBalance()).toBeUndefined();
  const rejected = expect(refreshing).rejects.toThrow("required slot");
  await act(async () => {
    finish({ ...holdings(90n, 0n), minSlot: 220n, maxSlot: 220n });
    await rejected;
  });
  cleanup();
  sources.holdings.mockResolvedValue({ ...holdings(80n, 0n), minSlot: 300n, maxSlot: 300n });
  const remounted = await mount(owner);
  await waitFor(() =>
    expect(remounted.get().withdrawalMarketTokensData?.[market.marketTokenAddress]?.walletBalance).toBe(80n)
  );
  expect(remounted.get().isStale).toBe(false);
});

it("retains known GM/GLV quantities through valuation source failure and recovery TRD-116", async () => {
  const wallet = 123n,
    staked = 456n;
  const snapshot = {
    minSlot: 1n,
    maxSlot: 1n,
    tokens: Object.fromEntries(
      [market.marketTokenAddress, ...glvs.map((glv) => glv.address)].map((mint) => [
        mint,
        { walletBalance: wallet, stakedBalance: staked, balance: wallet + staked },
      ])
    ),
  };
  sources.holdings.mockResolvedValue(snapshot);
  const probe = await mount("owner-degradation");
  await waitFor(() => expect(probe.get().glvInfo.glvData?.[glvs[0].address]).toBeDefined());
  const healthyPools = await sources.pools();
  for (const failPools of [false, true]) {
    sources.glvs.mockRejectedValue(new Error("GLV unavailable"));
    if (failPools) sources.pools.mockRejectedValue(new Error("GM unavailable"));
    await act(async () => {
      await probe
        .get()
        .refetch()
        .catch(() => undefined);
    });
    for (const mint of [market.marketTokenAddress, ...glvs.map((glv) => glv.address)]) {
      expect(probe.get().progressiveDepositMarketTokensData?.[mint]).toMatchObject({
        walletBalance: wallet,
        stakedBalance: staked,
      });
    }
    expect(probe.get().glvInfo.glvData?.[glvs[0].address]).toBeUndefined();
    if (failPools) expect(probe.get().depositMarketTokensData).toBeUndefined();
    else expect(probe.get().depositMarketTokensData?.[market.marketTokenAddress]?.prices).toBeDefined();
    sources.pools.mockResolvedValue(healthyPools);
    sources.glvs.mockResolvedValue(glvs);
    await act(async () => {
      await probe.get().refetch();
    });
    expect(probe.get().glvInfo.glvData?.[glvs[0].address]).toBeDefined();
  }
});

it("revokes valuation after a late pre-execution snapshot while preserving current quantities TRD-116", async () => {
  const owner = "owner-valuation-floor";
  sources.valuationSlot = 200n;
  sources.holdings.mockResolvedValue({ ...holdings(100n, 0n), minSlot: 200n, maxSlot: 200n });
  const probe = await mount(owner);
  await waitFor(() =>
    expect(probe.get().depositMarketTokensData?.[market.marketTokenAddress]?.walletBalance).toBe(100n)
  );
  const supply = probe.get().depositMarketTokensData?.[market.marketTokenAddress]?.totalSupply;
  act(() => poolHoldingsSlotTracker.requireSlot(owner, 300n, getSolanaRpcUrl()));
  expect(probe.get().syncingPoolAddresses?.has(market.marketTokenAddress)).toBe(true);
  expect(probe.get().poolAccounts).toBeUndefined();
  expect(probe.get().depositMarketTokensData).toBeUndefined();
  expect(probe.get().error).toBeUndefined();
  expect(probe.get().detailsDisplaySnapshot?.deposit[market.marketTokenAddress]).toMatchObject({
    totalSupply: supply,
  });
  expect(probe.get().detailsDisplaySnapshot?.deposit[market.marketTokenAddress]?.walletBalance).toBeUndefined();
  sources.valuationSlot = 100n;
  sources.holdings.mockResolvedValue({ ...holdings(90n, 0n), minSlot: 300n, maxSlot: 300n });
  await act(async () => {
    await expect(probe.get().refetch()).rejects.toThrow(/required slot/);
  });
  expect(probe.get().depositMarketTokensData).toBeUndefined();
  expect(probe.get().isStale).toBe(true);
  expect(probe.get().error?.message).toMatch(/required slot/);
  expect(probe.get().detailsDisplaySnapshot).toBeUndefined();
  expect(probe.get().progressiveDepositMarketTokensData?.[market.marketTokenAddress]?.walletBalance).toBe(90n);
  sources.valuationSlot = 301n;
  await act(async () => {
    await probe.get().refetch();
  });
  expect(probe.get().depositMarketTokensData?.[market.marketTokenAddress]?.totalSupply).toBe(supply);
  expect(probe.get().syncingPoolAddresses).toBeUndefined();
  expect(probe.get().detailsDisplaySnapshot).toBeUndefined();
  expect(probe.get().isStale).toBe(false);
});

it("retains GM holdings when API markets omit their valuation and through recovery TRD-116", async () => {
  const other = GMSOL_MARKETS.find(
    (entry) =>
      entry.marketTokenAddress !== market.marketTokenAddress &&
      fixture.constituents.some((pool) => pool.address === entry.marketTokenAddress)
  )!;
  const complete = { ...rawMarketsInfoData, [other.marketTokenAddress]: other } as RawMarketsInfoData;
  const mint = market.marketTokenAddress;
  let walletBalance = 1500000000n;
  sources.holdings.mockImplementation(
    async ({ tokens }: Parameters<typeof import("../fetchPoolHoldings").fetchGmsolPoolHoldings>[0]) => ({
      minSlot: 1n,
      maxSlot: 1n,
      tokens: Object.fromEntries(
        tokens.map(({ address }) => [
          address,
          {
            walletBalance: address === mint ? walletBalance : 0n,
            stakedBalance: address === mint ? 1688520428n : 0n,
            balance: address === mint ? walletBalance + 1688520428n : 0n,
          },
        ])
      ),
    })
  );
  let current!: ReturnType<typeof useGmsolPoolData>;
  function Probe({ raw }: { raw: RawMarketsInfoData | undefined }) {
    const poolData = useGmsolPoolData({
      enabled: true,
      owner: "owner-api-coverage",
      rawMarketsInfoData: raw,
      tokensData,
    });
    current = poolData;
    const context = useMemo(() => ({ ...poolData, refreshWalletBalances: sources.refreshWalletBalances }), [poolData]);
    return (
      <GmsolPoolsContext.Provider value={context}>
        <GmsolPoolsDataProvider>
          <UnavailablePoolHoldings symbol="GM" />
        </GmsolPoolsDataProvider>
      </GmsolPoolsContext.Provider>
    );
  }
  i18n.loadAndActivate({ locale: "en", messages: {} });
  const view = (raw: RawMarketsInfoData | undefined) => (
    <I18nProvider i18n={i18n}>
      <SWRConfig value={swrConfig}>
        <Probe raw={raw} />
      </SWRConfig>
    </I18nProvider>
  );
  const rendered = render(view(undefined));
  await waitFor(() => expect(current.progressiveDepositMarketTokensData?.[mint]?.walletBalance).toBe(walletBalance));
  expect(screen.queryByText(mint)).not.toBeNull();
  expect(current.depositMarketTokensData?.[mint]).toBeUndefined();
  rendered.rerender(view(complete));
  await waitFor(() => expect(current.withdrawalMarketTokensData?.[mint]?.walletBalance).toBe(walletBalance));
  for (const raw of [{ [other.marketTokenAddress]: other } as RawMarketsInfoData, undefined]) {
    rendered.rerender(view(raw));
    if (raw)
      await waitFor(() =>
        expect(current.depositMarketTokensData?.[other.marketTokenAddress]?.prices.minPrice).toBeGreaterThan(0n)
      );
    expect
      .soft(current.progressiveDepositMarketTokensData?.[mint])
      .toMatchObject({ walletBalance, stakedBalance: 1688520428n });
    expect.soft(screen.queryByText(mint)).not.toBeNull();
    expect(current.depositMarketTokensData?.[mint]).toBeUndefined();
    expect(current.progressiveDepositMarketTokensData?.[mint]?.prices).toBeUndefined();
    walletBalance -= 100000000n;
    await act(async () => {
      await current.refetch();
    });
    expect.soft(current.progressiveDepositMarketTokensData?.[mint]?.walletBalance).toBe(walletBalance);
    rendered.rerender(view(complete));
    await waitFor(() => expect(current.withdrawalMarketTokensData?.[mint]?.walletBalance).toBe(walletBalance));
    expect(screen.queryByText(mint)).toBeNull();
  }
});

it("withholds incomplete public TVL without hiding healthy pool data or reacting to wallet errors TRD-116", async () => {
  const other = GMSOL_MARKETS.find(
    (entry) => entry !== market && fixture.constituents.some((pool) => pool.address === entry.marketTokenAddress)
  )!;
  const raw = { ...rawMarketsInfoData, [other.marketTokenAddress]: other } as RawMarketsInfoData;
  const usd = 10n ** 30n;
  const first = { ...createMockMarketInfo(), ...market, poolValueMax: 100n * usd };
  const second = { ...createMockMarketInfo(), ...other, poolValueMax: 900n * usd };
  const complete = { [first.marketTokenAddress]: first, [second.marketTokenAddress]: second };
  const partial = { [first.marketTokenAddress]: first };
  let current!: ReturnType<typeof useGmsolPoolData>;
  let total: bigint | undefined;
  const Consumer = () => {
    total = usePoolsData().tvl;
    return null;
  };
  function Probe({ incomplete, walletError }: { incomplete: boolean; walletError: boolean }) {
    const poolData = useGmsolPoolData({
      enabled: true,
      owner: undefined,
      rawMarketsInfoData: incomplete ? ({ [market.marketTokenAddress]: market } as RawMarketsInfoData) : raw,
      tokensData,
    });
    current = poolData;
    if (walletError) current.balancesError = new Error("Wallet RPC failed");
    const context = useMemo(() => ({ ...poolData, refreshWalletBalances: sources.refreshWalletBalances }), [poolData]);
    return (
      <GmsolPoolsContext.Provider value={context}>
        <GmsolPoolsDataProvider>
          <Consumer />
        </GmsolPoolsDataProvider>
      </GmsolPoolsContext.Provider>
    );
  }
  const view = render(
    <SWRConfig value={swrConfig}>
      <Probe incomplete={false} walletError={false} />
    </SWRConfig>
  );
  for (const [data, error, expected, incomplete, walletError] of [
    [complete, undefined, 1000n * usd, false, false],
    [partial, new GmsolMarketsUnavailableError("coverage", [other.marketTokenAddress]), undefined, true, false],
    [complete, new GmsolMarketsUnavailableError("request"), undefined, false, false],
    [complete, new GmsolMarketsUnavailableError("stale"), undefined, false, false],
    [
      { ...complete, [second.marketTokenAddress]: { ...second, isDisabled: true } },
      undefined,
      100n * usd,
      false,
      false,
    ],
    [complete, undefined, 1000n * usd, false, true],
    [complete, undefined, 1000n * usd, false, false],
  ] as const) {
    sources.selectors.set(selectMarketsInfoData, data);
    sources.selectors.set(selectMarketsInfoError, error);
    view.rerender(
      <SWRConfig value={swrConfig}>
        <Probe incomplete={incomplete} walletError={walletError} />
      </SWRConfig>
    );
    await waitFor(() =>
      expect(current.depositMarketTokensData?.[market.marketTokenAddress]?.prices.minPrice).toBeGreaterThan(0n)
    );
    expect(Object.keys(current.marketErrors ?? {})).toHaveLength(0);
    expect.soft(total, error?.message ?? "complete markets").toBe(expected);
  }
});

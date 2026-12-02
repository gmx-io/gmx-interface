import type * as GmsolSdk from "@gmsol-labs/gmsol-sdk";
import * as bindings from "@gmsol-labs/gmsol-sdk/index_bg.js";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { SWRConfig, mutate } from "swr";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

import { GMSOL_MARKETS } from "config/gmsol/markets";
import type { RawMarketsInfoData } from "sdk/utils/markets/types";
import type { TokensData } from "sdk/utils/tokens/types";

import { UnavailablePoolHoldings } from "components/GmList/UnavailablePoolHoldings";

import { decodeGmsolGlv } from "../decodeGlv";
import type { GmsolPoolHoldings } from "../fetchPoolHoldings";
import { GmsolPoolsContext } from "../GmsolPoolsContext";
import { GmsolPoolsDataProvider } from "../GmsolPoolsDataProvider";
import { simulateGmsolLiquidity } from "../simulateLiquidity";
import { useGmsolPoolData } from "../useGmsolPoolData";
import fixture from "./fixtures/glvValuation.json";

vi.mock("context/SyntheticsStateContext/utils", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSelector: () => undefined,
}));
vi.mock("lib/wallets/solanaWalletSession", () => ({ useSolanaWalletSession: () => ({ address: "owner-a" }) }));

const sources = vi.hoisted(() => ({ pools: vi.fn(), glvs: vi.fn(), holdings: vi.fn(), sdk: vi.fn() }));
vi.mock("../fetchPoolAccounts", () => ({ fetchGmsolPoolAccounts: () => sources.pools() }));
vi.mock("../fetchGlvAccounts", () => ({ fetchGmsolGlvAccounts: () => sources.glvs() }));
vi.mock("../fetchPoolHoldings", () => ({ fetchGmsolPoolHoldings: () => sources.holdings() }));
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
async function mount() {
  let current: ReturnType<typeof useGmsolPoolData>;
  function Probe({ owner }: { owner?: string }) {
    current = useGmsolPoolData({ enabled: true, owner, rawMarketsInfoData, tokensData });
    return null;
  }
  const view = (owner?: string) => (
    <SWRConfig value={swrConfig}>
      <Probe owner={owner} />
    </SWRConfig>
  );
  let rendered!: ReturnType<typeof render>;
  await act(async () => {
    rendered = render(view("owner-a"));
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
  const pending = probe.get().withdrawalMarketTokensData![market.marketTokenAddress];
  expect(pending.walletBalance).toBeUndefined();
  expect(pending.stakedBalance).toBeUndefined();
  expect(pending.prices.minPrice).toBeGreaterThan(0n);
  await act(async () => {
    finish(holdings(0n, 2500000000n));
  });
  await waitFor(() =>
    expect(probe.get().withdrawalMarketTokensData![market.marketTokenAddress].stakedBalance).toBe(2500000000n)
  );
  expect(probe.get().withdrawalMarketTokensData![market.marketTokenAddress].walletBalance).toBe(0n);
  probe.rerender(undefined);
  expect(probe.get().withdrawalMarketTokensData![market.marketTokenAddress].walletBalance).toBeUndefined();
  expect(probe.get().withdrawalMarketTokensData![market.marketTokenAddress].stakedBalance).toBeUndefined();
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
    current = useGmsolPoolData({ enabled: true, owner, rawMarketsInfoData: raw, tokensData: prices });
    return (
      <GmsolPoolsContext.Provider value={current}>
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
});

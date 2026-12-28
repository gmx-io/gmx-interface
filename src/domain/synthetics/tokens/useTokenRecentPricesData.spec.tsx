import { act, cleanup, render } from "@testing-library/react";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ARBITRUM, AVALANCHE, type ContractsChainId } from "config/chains";
import { freshnessMetrics } from "lib/metrics/reportFreshnessMetric";
import { PRICES_CACHE_TTL } from "lib/timeConstants";
import type { FrameMeta } from "sdk/clients/v2";
import { getTokenBySymbol, NATIVE_TOKEN_ADDRESS } from "sdk/configs/tokens";
import { parseContractPrice } from "sdk/utils/tokens";

import { getPriceTokenConfig, getWsFrameExpiresAt, useTokenRecentPricesRequest } from "./useTokenRecentPricesData";
import type { WsPriceStore } from "./wsPriceStreamStore";

const fetchTickers = vi.fn();
const fetchTokenPrices = vi.fn();
const isGmxApiPricesEnabled = vi.fn();
const fakeStore = createFakeStore();
const keeperFetcher = { url: "keeper", fetchTickers };

let pathname = "/trade";

vi.mock("react-router-dom", () => ({ useLocation: () => ({ pathname }) }));
vi.mock("context/GmxSdkContext/GmxSdkContext", () => ({ useOptionalGmxSdk: () => ({ fetchTokenPrices }) }));
vi.mock("domain/synthetics/uiFlags/useIsApiSdkEnabled", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useIsApiSdkEnabled: (flag: string) => flag === "wsPrices" && isGmxApiPricesEnabled(),
}));
vi.mock("lib/oracleKeeperFetcher/useOracleKeeperFetcher", () => ({
  useOracleKeeperFetcher: () => keeperFetcher,
}));
vi.mock("lib/metrics/useApiDataFallbackCounter", () => ({ useApiDataFallbackCounter: () => undefined }));
vi.mock("lib/metrics/reportFreshnessMetric", () => ({
  freshnessMetrics: { reportThrottled: vi.fn(), clear: vi.fn() },
}));
vi.mock("./wsPriceStreamStore", () => ({ getWsPriceStore: () => fakeStore }));

const WETH = getTokenBySymbol(ARBITRUM, "WETH");
const USDC = getTokenBySymbol(ARBITRUM, "USDC");
const WS_PRICE = { minPrice: 1n, maxPrice: 2n };
const GMX_API_PRICE = { minPrice: 3n, maxPrice: 4n };
const UNKNOWN_TOKEN_ADDRESS = "0x0000000000000000000000000000000000000001";
const SWR_CONFIG = { provider: () => new Map(), dedupingInterval: 0 };
const neverAnswers = () => new Promise<never>(() => undefined);

function createFakeStore() {
  const listeners = new Set<() => void>();
  let snapshot: Record<string, { minPrice: bigint; maxPrice: bigint }> | undefined;
  let meta: FrameMeta | undefined;
  let live = true;
  const notify = () => listeners.forEach((listener) => listener());

  const store: WsPriceStore = {
    subscribe(onChange) {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    getSnapshot: () => snapshot,
    getMeta: () => meta,
    isLive: () => live,
  };

  return Object.assign(store, {
    reset() {
      snapshot = undefined;
      meta = undefined;
      live = true;
    },
    push(prices: typeof snapshot) {
      const now = Date.now();
      snapshot = prices;
      meta = { serverTs: now, originTs: now, receivedAt: now };
      notify();
    },
    disconnect() {
      live = false;
      notify();
    },
  });
}

let keeperContractPrice = 1000n;

function ticker(address: string) {
  return {
    tokenAddress: address,
    minPrice: keeperContractPrice.toString(),
    maxPrice: keeperContractPrice.toString(),
    tokenSymbol: "",
    updatedAt: 0,
    timestamp: 0,
  };
}

function keeperPrice(decimals = WETH.decimals) {
  const price = parseContractPrice(keeperContractPrice, decimals);
  return { minPrice: price, maxPrice: price };
}

function gmxApiResponse(prices: Record<string, { minPrice: bigint; maxPrice: bigint }>) {
  return { prices, originTs: Date.now() };
}

function renderPrices(params?: { keeperOnly?: boolean }) {
  let result: ReturnType<typeof useTokenRecentPricesRequest> | undefined;
  let chainId: ContractsChainId = ARBITRUM;
  let renders = 0;

  function Probe() {
    renders++;
    result = useTokenRecentPricesRequest(chainId, params);
    return null;
  }

  const tree = () => (
    <SWRConfig value={SWR_CONFIG}>
      <Probe />
    </SWRConfig>
  );
  const { rerender, unmount } = render(tree());

  const price = (address: string) => result?.pricesData?.[address];
  return {
    price,
    wethPrice: () => price(WETH.address),
    pricesData: () => result?.pricesData,
    isLoading: () => result?.isPriceDataLoading,
    renders: () => renders,
    rerender: () => rerender(tree()),
    unmount,
    switchChain: (nextChainId: ContractsChainId) => {
      chainId = nextChainId;
      rerender(tree());
    },
  };
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe("getWsFrameExpiresAt", () => {
  it.each([
    { name: "a frame sent as soon as the prices changed", serverTs: 1_000, originTs: 1_000, expiresAt: 15_000 },
    { name: "a frame whose prices were 3 s old when sent", serverTs: 4_000, originTs: 1_000, expiresAt: 12_000 },
    { name: "a frame whose origin is ahead of the server clock", serverTs: 1_000, originTs: 2_000, expiresAt: 15_000 },
    { name: "a frame without an origin", serverTs: 1_000, originTs: undefined, expiresAt: 0 },
  ])("$name expires at $expiresAt", ({ serverTs, originTs, expiresAt }) => {
    expect(getWsFrameExpiresAt({ serverTs, originTs, receivedAt: 5_000 })).toBe(expiresAt);
  });
});

describe("useTokenRecentPricesRequest", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    fakeStore.reset();
    keeperContractPrice += 1n;
    isGmxApiPricesEnabled.mockReset().mockReturnValue(true);
    pathname = "/trade";
    fetchTickers.mockReset().mockResolvedValue([ticker(WETH.address)]);
    keeperFetcher.url = "keeper";
    fetchTokenPrices.mockReset().mockResolvedValue(gmxApiResponse({ [WETH.address]: GMX_API_PRICE }));
    vi.mocked(freshnessMetrics.clear).mockClear();
    vi.mocked(freshnessMetrics.reportThrottled).mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("serves stream prices, then REST at its normal cadence once frames stop for 10 s", async () => {
    const { wethPrice } = renderPrices();
    await advance(0);

    fakeStore.push({ [WETH.address]: WS_PRICE, [NATIVE_TOKEN_ADDRESS]: WS_PRICE });
    await advance(9_999);
    expect(wethPrice()).toEqual(WS_PRICE);

    await advance(1);
    expect(wethPrice()).toEqual(GMX_API_PRICE);

    fetchTokenPrices.mockClear();
    await advance(2_000);
    expect(fetchTokenPrices).toHaveBeenCalledTimes(2);
  });

  it("keeps the last frame after the socket drops until a newer REST response arrives", async () => {
    const { wethPrice } = renderPrices();
    await advance(500);
    fakeStore.push({ [WETH.address]: WS_PRICE });
    fakeStore.disconnect();
    await advance(250);
    expect(wethPrice()).toEqual(WS_PRICE);

    await advance(250);
    expect(wethPrice()).toEqual(GMX_API_PRICE);
  });

  it.each([
    { name: "every REST token", frameTokens: [WETH.address, NATIVE_TOKEN_ADDRESS], slowed: true },
    { name: "only some REST tokens", frameTokens: [WETH.address, USDC.address], slowed: false },
  ])("with live frames covering $name, slowed REST: $slowed", async ({ frameTokens, slowed }) => {
    renderPrices();
    await advance(0);

    for (let second = 0; second < 11; second++) {
      fakeStore.push(Object.fromEntries(frameTokens.map((address) => [address, WS_PRICE])));
      await advance(1_000);
    }

    expect(fetchTokenPrices).toHaveBeenCalledTimes(slowed ? 2 : 12);
    expect(freshnessMetrics.clear).toHaveBeenCalledTimes(slowed ? 1 : 0);
  });

  it.each([
    {
      name: "gmx-api answers, ignoring a token the UI does not know",
      gmxApiReply: () =>
        Promise.resolve(gmxApiResponse({ [WETH.address]: GMX_API_PRICE, [UNKNOWN_TOKEN_ADDRESS]: WS_PRICE })),
      firstPollAt: 0,
      firstPollSource: "gmx-api",
      nextPollSource: "gmx-api",
    },
    {
      name: "gmx-api fails",
      gmxApiReply: () => Promise.reject(new Error("502")),
      firstPollAt: 0,
      firstPollSource: "keeper",
      nextPollSource: "gmx-api",
    },
    {
      name: "gmx-api hangs until the 3 s timeout aborts it",
      gmxApiReply: ({ signal }: { signal: AbortSignal }) =>
        new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")))),
      firstPollAt: 3_000,
      firstPollSource: "keeper",
      nextPollSource: "gmx-api",
    },
    {
      name: "gmx-api serves a snapshot older than 10 s",
      gmxApiReply: () => Promise.resolve({ prices: { [WETH.address]: GMX_API_PRICE }, originTs: Date.now() - 10_001 }),
      firstPollAt: 0,
      firstPollSource: "keeper",
      nextPollSource: "gmx-api",
    },
    {
      name: "gmx-api knows no token",
      gmxApiReply: () => Promise.resolve(gmxApiResponse({ [UNKNOWN_TOKEN_ADDRESS]: GMX_API_PRICE })),
      firstPollAt: 0,
      firstPollSource: "keeper",
      nextPollSource: "gmx-api",
    },
    { name: "wsPrices is off", wsPricesOff: true, firstPollAt: 0, firstPollSource: "keeper", nextPollSource: "keeper" },
    {
      name: "the caller is keeper-only",
      keeperOnly: true,
      firstPollAt: 0,
      firstPollSource: "keeper",
      nextPollSource: "keeper",
    },
  ])("REST prices when $name: $firstPollSource, then $nextPollSource on the next poll", async (row) => {
    isGmxApiPricesEnabled.mockReturnValue(!row.wsPricesOff);
    if (row.gmxApiReply) {
      fetchTokenPrices.mockImplementationOnce(row.gmxApiReply);
    }
    const sourcePrice = (source: string) => (source === "keeper" ? keeperPrice() : GMX_API_PRICE);

    const { wethPrice } = renderPrices({ keeperOnly: row.keeperOnly });
    await advance(row.firstPollAt);
    expect(wethPrice()).toEqual(sourcePrice(row.firstPollSource));

    await advance(1_000);
    expect(wethPrice()).toEqual(sourcePrice(row.nextPollSource));
  });

  it("keeps keeper prices when the fallback tracker switches the keeper server", async () => {
    isGmxApiPricesEnabled.mockReturnValue(false);

    const { wethPrice, rerender } = renderPrices();
    await advance(0);
    expect(wethPrice()).toEqual(keeperPrice());

    keeperFetcher.url = "keeper-fallback";
    rerender();
    expect(wethPrice()).toEqual(keeperPrice());

    keeperContractPrice += 1n;
    fetchTickers.mockResolvedValue([ticker(WETH.address)]);
    await advance(1_000);
    expect(wethPrice()).toEqual(keeperPrice());
  });

  it("keeps prices across a wsPrices flip until the other source answers, but not across a chain switch", async () => {
    const { wethPrice, pricesData, isLoading, rerender, switchChain } = renderPrices();
    await advance(0);
    expect(wethPrice()).toEqual(GMX_API_PRICE);

    isGmxApiPricesEnabled.mockReturnValue(false);
    rerender();
    expect(wethPrice()).toEqual(GMX_API_PRICE);
    expect(isLoading()).toBe(false);
    await advance(0);
    expect(wethPrice()).toEqual(keeperPrice());

    switchChain(AVALANCHE);
    expect(pricesData()).toBeUndefined();
  });

  it.each([
    { name: "wsPrices turns off", changes: [{ at: 5_000, apply: () => isGmxApiPricesEnabled.mockReturnValue(false) }] },
    { name: "the poll interval changes", changes: [{ at: 5_000, apply: () => (pathname = "/leaderboard") }] },
    {
      name: "the key changes twice",
      changes: [
        { at: 0, apply: () => isGmxApiPricesEnabled.mockReturnValue(false) },
        { at: 10_000, apply: () => (pathname = "/leaderboard") },
      ],
    },
    {
      name: "the prices are already that old when wsPrices turns off",
      changes: [{ at: PRICES_CACHE_TTL, apply: () => isGmxApiPricesEnabled.mockReturnValue(false) }],
    },
  ])(
    "keeps prices for a new key that never answers only until they are as old as the price cache allows when $name TRD-401",
    async ({ changes }) => {
      const { wethPrice, pricesData, isLoading, rerender, renders } = renderPrices();
      await advance(0);
      expect(wethPrice()).toEqual(GMX_API_PRICE);

      fetchTokenPrices.mockImplementation(neverAnswers);
      fetchTickers.mockImplementation(neverAnswers);
      let now = 0;
      const rendersAtStart = renders();
      for (const change of changes) {
        await advance(change.at - now);
        now = change.at;
        change.apply();
        rerender();
      }

      if (now < PRICES_CACHE_TTL) {
        await advance(PRICES_CACHE_TTL - now - 1);
        expect(wethPrice()).toEqual(GMX_API_PRICE);
        expect(isLoading()).toBe(false);
        await advance(1);
      }

      expect(pricesData()).toBeUndefined();
      expect(isLoading()).toBe(true);
      await advance(PRICES_CACHE_TTL);
      expect(renders() - rendersAtStart).toBeLessThanOrEqual(changes.length + 3);
    }
  );

  it("drops the kept prices when the expiry timer fires a moment early TRD-401", async () => {
    const { wethPrice, pricesData, rerender } = renderPrices();
    await advance(0);

    fetchTickers.mockImplementation(neverAnswers);
    isGmxApiPricesEnabled.mockReturnValue(false);
    rerender();
    vi.setSystemTime(Date.now() - 1);
    await advance(PRICES_CACHE_TTL);
    expect(wethPrice()).toEqual(GMX_API_PRICE);

    await advance(1);
    expect(pricesData()).toBeUndefined();
  });

  it.each([
    {
      name: "the new key answers",
      act: async () => {
        await advance(1_000);
      },
    },
    { name: "the chain changes", act: async (view: ReturnType<typeof renderPrices>) => view.switchChain(AVALANCHE) },
  ])("renders no more for the kept prices once $name TRD-401", async ({ act }) => {
    const view = renderPrices();
    await advance(0);

    let answerKeeper: (value: ReturnType<typeof ticker>[]) => void = () => undefined;
    fetchTickers.mockImplementationOnce(() => new Promise((resolve) => (answerKeeper = resolve)));
    fetchTickers.mockImplementation(neverAnswers);
    isGmxApiPricesEnabled.mockReturnValue(false);
    view.rerender();
    answerKeeper([ticker(WETH.address)]);
    await act(view);
    const renders = view.renders();

    await advance(PRICES_CACHE_TTL);
    expect(view.renders()).toBe(renders);
  });

  it("leaves no timer when unmounted while it shows kept prices TRD-401", async () => {
    const view = renderPrices();
    await advance(0);

    fetchTickers.mockImplementation(neverAnswers);
    isGmxApiPricesEnabled.mockReturnValue(false);
    view.rerender();
    await advance(1_000);
    expect(view.wethPrice()).toEqual(GMX_API_PRICE);

    view.unmount();
    // SWR's own loading timers end within 5 s, the kept prices would expire only at 30 s
    await advance(5_000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("prices the native token from the keeper's wrapped token once gmx-api fails", async () => {
    fetchTokenPrices.mockResolvedValueOnce(
      gmxApiResponse({ [WETH.address]: GMX_API_PRICE, [NATIVE_TOKEN_ADDRESS]: GMX_API_PRICE })
    );
    fetchTokenPrices.mockRejectedValueOnce(new Error("502"));

    const { price } = renderPrices();
    await advance(0);
    expect(price(NATIVE_TOKEN_ADDRESS)).toEqual(GMX_API_PRICE);

    await advance(1_000);
    expect(price(NATIVE_TOKEN_ADDRESS)).toEqual(keeperPrice());
  });

  it("fills a token gmx-api stops serving from the keeper", async () => {
    fetchTickers.mockResolvedValue([ticker(WETH.address), ticker(USDC.address)]);
    fetchTokenPrices.mockResolvedValueOnce(
      gmxApiResponse({ [WETH.address]: GMX_API_PRICE, [USDC.address]: GMX_API_PRICE })
    );

    const { price, wethPrice } = renderPrices();
    await advance(0);
    expect(price(USDC.address)).toEqual(GMX_API_PRICE);

    await advance(1_000);
    expect(wethPrice()).toEqual(GMX_API_PRICE);
    expect(price(USDC.address)).toEqual(keeperPrice(USDC.decimals));
  });
});

describe("getPriceTokenConfig", () => {
  it("resolves known GLV ticker addresses", () => {
    const glvToken = getPriceTokenConfig(ARBITRUM, "0x528a5bac7e746c9a509a1f4f6df58a03d44279f9");

    expect(glvToken?.address).toBe("0x528A5bac7E746C9A509A1f4F6dF58A03d44279F9");
    expect(glvToken?.symbol).toBe("GLV");
    expect(glvToken?.decimals).toBe(18);
  });

  it("ignores unknown ticker addresses", () => {
    const token = getPriceTokenConfig(ARBITRUM, "0x0000000000000000000000000000000000000001");

    expect(token).toBeUndefined();
  });
});

import { act, cleanup, waitFor } from "@testing-library/react";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getIsFlagEnabled, setAbFlagEnabled } from "config/ab";
import { ARBITRUM, AVALANCHE, SOLANA_NETWORK_ID, type NetworkId } from "config/chains";
import { getIsWrapped2026Enabled, persistApiFlags, readPersistedUiFlags } from "domain/synthetics/uiFlags/uiFlags";
import { renderHookProbe } from "domain/testUtils/renderHookProbe";
import { suppressConsole } from "lib/__testUtils__/_utils";
import { userAnalytics } from "lib/userAnalytics";

import { useWrappedAvailability } from "../useWrappedAvailability";
import { useWrappedVisitEvent } from "../useWrappedVisitEvent";

const network = vi.hoisted(() => ({ id: 0 as NetworkId }));
vi.mock("lib/chains", () => ({
  // Solana keeps an EVM chainId
  useChainId: () => ({ chainId: network.id < 0 ? 42161 : network.id, networkId: network.id }),
}));

type Answer = "on" | "off" | "missing" | "error body" | "main host down" | "offline" | "never";

let arbitrum: Answer;
let arbitrumRequests: number;

const flag = (enabled: boolean) => ({ enabled, createdAt: "", updatedAt: "" });

function answer(url: string, signal?: AbortSignal | null): Promise<Response> {
  if (!url.includes("/ui-flags/v2")) return Promise.resolve(Response.json([]));
  // only the Arbitrum keeper's flag counts
  if (!url.includes("//arbitrum-api")) return Promise.resolve(Response.json({ isWrapped2026Enabled: flag(true) }));

  arbitrumRequests++;

  switch (arbitrum) {
    case "main host down":
      return url.includes("fallback")
        ? Promise.resolve(Response.json({ isWrapped2026Enabled: flag(true) }))
        : Promise.reject(new TypeError("Failed to fetch"));
    case "on":
    case "off":
      return Promise.resolve(Response.json({ isWrapped2026Enabled: flag(arbitrum === "on") }));
    case "missing":
      return Promise.resolve(Response.json({ apiMarkets: flag(true) }));
    case "error body":
      return Promise.resolve(Response.json({ error: "database is down" }, { status: 500 }));
    case "offline":
      return Promise.reject(new TypeError("Failed to fetch"));
    case "never":
      return new Promise((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason)));
  }
}

function renderHook<T>(useHook: () => T) {
  const cache = new Map();
  const swrConfig = { provider: () => cache };

  return renderHookProbe(useHook, undefined, ({ children }) => <SWRConfig value={swrConfig}>{children}</SWRConfig>);
}

const PENDING = { isEnabled: false, isPending: true, isConfirmed: false };
const CACHED_ON = { isEnabled: true, isPending: false, isConfirmed: false };
const ON = { isEnabled: true, isPending: false, isConfirmed: true };
const OFF = { isEnabled: false, isPending: false, isConfirmed: false };

suppressConsole();

beforeEach(() => {
  localStorage.clear();
  arbitrumRequests = 0;
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => answer(String(url), init?.signal));
});

afterEach(() => {
  cleanup();
  setAbFlagEnabled("wrapped2026", false);
  window.history.replaceState(null, "", "/");
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("useWrappedAvailability", () => {
  it.each<{ networkId: NetworkId; arbitrum: Answer; cached?: boolean; first: object; then: object }>([
    { networkId: ARBITRUM, arbitrum: "on", first: PENDING, then: ON },
    { networkId: ARBITRUM, arbitrum: "off", first: PENDING, then: OFF },
    { networkId: ARBITRUM, arbitrum: "missing", first: PENDING, then: OFF },
    { networkId: ARBITRUM, arbitrum: "error body", first: PENDING, then: OFF },
    { networkId: ARBITRUM, arbitrum: "main host down", first: PENDING, then: ON },
    { networkId: ARBITRUM, arbitrum: "offline", first: PENDING, then: OFF },
    { networkId: ARBITRUM, arbitrum: "never", first: PENDING, then: PENDING },
    { networkId: ARBITRUM, arbitrum: "on", cached: false, first: PENDING, then: ON },
    { networkId: ARBITRUM, arbitrum: "off", cached: true, first: CACHED_ON, then: OFF },
    { networkId: ARBITRUM, arbitrum: "offline", cached: true, first: CACHED_ON, then: CACHED_ON },
    { networkId: AVALANCHE, arbitrum: "on", cached: false, first: PENDING, then: ON },
    { networkId: AVALANCHE, arbitrum: "off", cached: true, first: CACHED_ON, then: OFF },
    { networkId: AVALANCHE, arbitrum: "main host down", first: PENDING, then: ON },
    { networkId: SOLANA_NETWORK_ID, arbitrum: "on", cached: false, first: PENDING, then: ON },
    { networkId: SOLANA_NETWORK_ID, arbitrum: "error body", first: PENDING, then: OFF },
  ])("network $networkId, keeper $arbitrum, cached $cached", async ({ networkId, cached, first, then, ...row }) => {
    network.id = networkId;
    arbitrum = row.arbitrum;
    if (cached !== undefined) persistApiFlags(ARBITRUM, { isWrapped2026Enabled: flag(cached) });

    const { result } = renderHook(useWrappedAvailability);

    expect(result.current).toEqual(first);
    await waitFor(() => expect(arbitrumRequests).toBeGreaterThan(0));
    await waitFor(() => expect(result.current).toEqual(then));
    if (arbitrum === "on") {
      expect(arbitrumRequests).toBe(1);
      expect(getIsWrapped2026Enabled(readPersistedUiFlags(ARBITRUM))).toBe(true);
    }
  });

  it("is on with the test switch whatever the keeper says", async () => {
    network.id = ARBITRUM;
    arbitrum = "off";
    setAbFlagEnabled("wrapped2026", true);
    expect(getIsFlagEnabled("wrapped2026")).toBe(true);

    const { result } = renderHook(useWrappedAvailability);

    expect(result.current).toEqual(ON);
    await waitFor(() => expect(arbitrumRequests).toBe(1));
    expect(result.current).toEqual(ON);
  });

  it.each<NetworkId>([ARBITRUM, AVALANCHE, SOLANA_NETWORK_ID])(
    "goes off with the next poll, network %s",
    async (id) => {
      vi.useFakeTimers();
      network.id = id;
      arbitrum = "on";
      const { result } = renderHook(useWrappedAvailability);
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      expect(result.current).toEqual(ON);

      arbitrum = "off";
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      expect(result.current).toEqual(OFF);
    }
  );

  it("stays on through network switches and an hour of failed and hung polls, then goes off", async () => {
    vi.useFakeTimers();
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(new DOMException("Timed out", "TimeoutError")), ms);
      return controller.signal;
    });
    network.id = AVALANCHE;
    arbitrum = "off";
    const { result, rerender } = renderHook(useWrappedAvailability);
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(result.current).toEqual(OFF);

    arbitrum = "on";
    network.id = ARBITRUM;
    rerender();
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(result.current).toEqual(ON);

    arbitrum = "never";
    for (const id of [AVALANCHE, ARBITRUM] as const) {
      network.id = id;
      rerender();
      expect(result.current).toEqual(ON);
      await act(() => vi.advanceTimersByTimeAsync(31_000));
    }

    for (const failure of ["error body", "never"] as const) {
      arbitrum = failure;
      await act(() => vi.advanceTimersByTimeAsync(30 * 60_000));
      expect(result.current).toEqual(ON);
    }

    arbitrum = "off";
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(result.current).toEqual(OFF);
  });
});

describe("useWrappedVisitEvent", () => {
  it("sends the landing url's visit once the keeper says on, after a redirect and a remount, only once", async () => {
    vi.useFakeTimers();
    const pushEvent = vi.spyOn(userAnalytics, "pushEvent").mockResolvedValue(undefined);
    network.id = ARBITRUM;
    arbitrum = "off";
    persistApiFlags(ARBITRUM, { isWrapped2026Enabled: flag(true) });
    window.history.replaceState(null, "", "/wrapped?ref=CODE&utm_source=wrapped2026&card=closing");

    const { unmount } = renderHook(useWrappedVisitEvent);
    window.history.replaceState(null, "", "/trade");
    unmount();
    renderHook(useWrappedVisitEvent);
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(pushEvent).not.toHaveBeenCalled();

    for (const next of ["on", "off", "on"] as const) {
      arbitrum = next;
      await act(() => vi.advanceTimersByTimeAsync(61_000));
    }
    expect(pushEvent.mock.calls.map(([params]) => params.data)).toEqual([
      { action: "visitFromWrapped", hasReferralCode: true, landingPage: "wrapped" },
    ]);
  });
});

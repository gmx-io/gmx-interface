import { act, cleanup, render, waitFor } from "@testing-library/react";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getIsFlagEnabled, setAbFlagEnabled } from "config/ab";
import { ARBITRUM, AVALANCHE, SOLANA_NETWORK_ID, type NetworkId } from "config/chains";
import { getIsWrapped2026Enabled, persistApiFlags, readPersistedUiFlags } from "domain/synthetics/uiFlags/uiFlags";
import { suppressConsole } from "lib/__testUtils__/_utils";
import { userAnalytics } from "lib/userAnalytics";

import { useWrappedAvailability } from "../useWrappedAvailability";
import { useWrappedVisitEvent } from "../useWrappedVisitEvent";

const network = vi.hoisted(() => ({ id: 0 as NetworkId }));
vi.mock("lib/chains", () => ({
  // Solana keeps an EVM chainId
  useChainId: () => ({ chainId: network.id < 0 ? 42161 : network.id, networkId: network.id }),
}));

type Answer = "on" | "off" | "missing" | "error body" | "offline" | "never";

let arbitrum: Answer;
let arbitrumRequests: number;

const flag = (enabled: boolean) => ({ enabled, createdAt: "", updatedAt: "" });

function answer(url: string): Promise<Response> {
  if (!url.includes("/ui-flags/v2")) return Promise.resolve(Response.json([]));
  // only the Arbitrum keeper's flag counts
  if (!url.includes("//arbitrum-api")) return Promise.resolve(Response.json({ isWrapped2026Enabled: flag(true) }));

  arbitrumRequests++;

  switch (arbitrum) {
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
      return new Promise(() => undefined);
  }
}

function renderHook<T>(useHook: () => T) {
  const result = {} as { current: T };
  const cache = new Map();
  const swrConfig = { provider: () => cache };
  const Probe = () => {
    result.current = useHook();
    return null;
  };
  const tree = () => (
    <SWRConfig value={swrConfig}>
      <Probe />
    </SWRConfig>
  );
  const { rerender } = render(tree());

  return { result, rerender: () => rerender(tree()) };
}

const PENDING = { isEnabled: false, isPending: true };
const ON = { isEnabled: true, isPending: false };
const OFF = { isEnabled: false, isPending: false };

suppressConsole();

beforeEach(() => {
  localStorage.clear();
  arbitrumRequests = 0;
  vi.stubGlobal("fetch", (url: string) => answer(String(url)));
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
  describe.each<NetworkId>([ARBITRUM, AVALANCHE, SOLANA_NETWORK_ID])("with network %s selected", (networkId) => {
    it.each<{ arbitrum: Answer; cached?: boolean; first: object; then: object }>([
      { arbitrum: "on", first: PENDING, then: ON },
      { arbitrum: "off", first: PENDING, then: OFF },
      { arbitrum: "missing", first: PENDING, then: OFF },
      { arbitrum: "error body", first: PENDING, then: OFF },
      { arbitrum: "offline", first: PENDING, then: OFF },
      { arbitrum: "never", first: PENDING, then: PENDING },
      { arbitrum: "on", cached: false, first: PENDING, then: ON },
      { arbitrum: "off", cached: true, first: ON, then: OFF },
      { arbitrum: "offline", cached: true, first: ON, then: ON },
    ])("keeper: $arbitrum, cached: $cached", async ({ arbitrum: keeperAnswer, cached, first, then }) => {
      network.id = networkId;
      arbitrum = keeperAnswer;
      if (cached !== undefined) persistApiFlags(ARBITRUM, { isWrapped2026Enabled: flag(cached) });

      const { result } = renderHook(useWrappedAvailability);

      expect(result.current).toEqual(first);
      await waitFor(() => expect(arbitrumRequests).toBeGreaterThan(0));
      await waitFor(() => expect(result.current).toEqual(then));
      if (keeperAnswer === "on") {
        expect(arbitrumRequests).toBe(1);
        expect(getIsWrapped2026Enabled(readPersistedUiFlags(ARBITRUM))).toBe(true);
      }
    });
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

  it("survives a network switch and a failed poll, and goes off with the next answer", async () => {
    vi.useFakeTimers();
    network.id = ARBITRUM;
    arbitrum = "on";
    const { result, rerender } = renderHook(useWrappedAvailability);
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(result.current).toEqual(ON);

    arbitrum = "never";
    network.id = AVALANCHE;
    rerender();
    expect(result.current).toEqual(ON);

    arbitrum = "error body";
    network.id = ARBITRUM;
    rerender();
    await act(() => vi.advanceTimersByTimeAsync(61_000));
    expect(result.current).toEqual(ON);

    arbitrum = "off";
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(result.current).toEqual(OFF);
  });
});

describe("useWrappedVisitEvent", () => {
  it("sends the visit of the landing url once, and only after the flag turns out on", async () => {
    vi.useFakeTimers();
    const pushEvent = vi.spyOn(userAnalytics, "pushEvent").mockResolvedValue(undefined);
    network.id = ARBITRUM;
    arbitrum = "off";
    window.history.replaceState(null, "", "/wrapped?ref=CODE&utm_source=wrapped2026&card=closing");

    renderHook(useWrappedVisitEvent);
    window.history.replaceState(null, "", "/trade");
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

import { act, cleanup, render, waitFor } from "@testing-library/react";
import { useMemo, type ReactNode } from "react";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getUiApiUrl } from "config/api";
import { ARBITRUM, SOLANA_NETWORK_ID, type NetworkId } from "config/chains";
import type { GtMintingHistoryMeta } from "domain/gmsol/gtPoints/reads/fetchGmsolGtMintingHistory";

import {
  getGtMintingHistoryStatus,
  getGtMintingServerSecondsAtReceipt,
  useGtMintingHistory,
  type GtMintingHistoryStatus,
  type UseGtMintingHistoryResult,
} from "../useGtMintingHistory";

const networkState = vi.hoisted(() => ({
  networkId: 0 as NetworkId,
}));

vi.mock("lib/chains", () => ({
  useChainId: () => ({
    chainId: ARBITRUM,
    networkId: networkState.networkId,
    srcChainId: undefined,
    isConnectedToChainId: true,
  }),
}));

function createJsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText: status === 200 ? "OK" : "Service Unavailable",
    headers: { "content-type": "application/json" },
  });
}

function makeMeta(overrides: Partial<GtMintingHistoryMeta> = {}): GtMintingHistoryMeta {
  return {
    asOf: 1_797_395_400,
    fetchedAt: 1_797_395_500,
    health: "fresh",
    completeness: "complete",
    units: {
      totalMintedDecimals: 7,
      mintingPriceDecimals: 30,
    },
    ...overrides,
  };
}

let fetchSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  networkState.networkId = SOLANA_NETWORK_ID;
  fetchSpy = vi.spyOn(globalThis, "fetch");
});

afterEach(() => {
  cleanup();
  fetchSpy.mockRestore();
});

describe("getGtMintingHistoryStatus", () => {
  const baseAsOf = 1_797_395_400;

  it("decouples partial completeness from freshness while flagging stale, 503 and >6h expired snapshots", () => {
    const cases: Array<{
      name: string;
      input: Parameters<typeof getGtMintingHistoryStatus>[0];
      expected: GtMintingHistoryStatus;
    }> = [
      {
        name: "fresh and complete",
        input: { meta: makeMeta({ asOf: baseAsOf }), hasPoints: true, error: undefined, nowSeconds: baseAsOf + 60 },
        expected: { isStale: false, isUnavailable: false, hasRefreshError: false, isExpiredPastHardLimit: false },
      },
      {
        name: "fresh with historical null gap (completeness = partial) is NOT stale",
        input: {
          meta: makeMeta({ asOf: baseAsOf, completeness: "partial" }),
          hasPoints: true,
          error: undefined,
          nowSeconds: baseAsOf + 1_800,
        },
        expected: { isStale: false, isUnavailable: false, hasRefreshError: false, isExpiredPastHardLimit: false },
      },
      {
        name: "backend marks health = stale",
        input: {
          meta: makeMeta({ asOf: baseAsOf, health: "stale" }),
          hasPoints: true,
          error: undefined,
          nowSeconds: baseAsOf + 100,
        },
        expected: { isStale: true, isUnavailable: false, hasRefreshError: false, isExpiredPastHardLimit: false },
      },
      {
        name: "client clock exceeds 1800s after meta.asOf",
        input: {
          meta: makeMeta({ asOf: baseAsOf, health: "fresh" }),
          hasPoints: true,
          error: undefined,
          nowSeconds: baseAsOf + 1_801,
        },
        expected: { isStale: true, isUnavailable: false, hasRefreshError: false, isExpiredPastHardLimit: false },
      },
      {
        name: "snapshot older than 6h (21600s) hard limit becomes unavailable",
        input: {
          meta: makeMeta({ asOf: baseAsOf, health: "stale" }),
          hasPoints: true,
          error: undefined,
          nowSeconds: baseAsOf + 21_601,
        },
        expected: { isStale: false, isUnavailable: true, hasRefreshError: false, isExpiredPastHardLimit: true },
      },
      {
        name: "initial 503 failure with no points is unavailable",
        input: {
          meta: undefined,
          hasPoints: false,
          error: new Error("HTTP 503: BACKEND_UNAVAILABLE"),
          nowSeconds: baseAsOf,
        },
        expected: { isStale: false, isUnavailable: true, hasRefreshError: false, isExpiredPastHardLimit: false },
      },
      {
        name: "background refresh failure keeps cached <=6h points with refresh-error warning",
        input: {
          meta: makeMeta({ asOf: baseAsOf }),
          hasPoints: true,
          error: new Error("HTTP 503: BACKEND_UNAVAILABLE"),
          nowSeconds: baseAsOf + 600,
        },
        expected: { isStale: true, isUnavailable: false, hasRefreshError: true, isExpiredPastHardLimit: false },
      },
    ];

    for (const { name, input, expected } of cases) {
      expect(getGtMintingHistoryStatus(input), name).toEqual(expected);
    }
  });

  it("bounds the device clock by the response health so a skewed clock cannot hide or keep the chart", () => {
    const hours7 = 7 * 3_600;
    const serverNow = baseAsOf + 60;
    const fresh = makeMeta({ asOf: baseAsOf, fetchedAt: baseAsOf + 30, health: "fresh" });
    const stale = makeMeta({ asOf: baseAsOf, fetchedAt: baseAsOf + 30, health: "stale" });

    // expected ages are hand-derived: the device time at receipt is clamped to [max(asOf, fetchedAt) (+1800 when
    // stale), min(asOf, fetchedAt) + 1800 when fresh / + 21600 when stale], then the device-elapsed time is added
    const cases = [
      {
        name: "accurate clock, just received (age 60)",
        meta: fresh,
        device: serverNow,
        elapsed: 0,
        stale: false,
        expired: false,
      },
      { name: "accurate clock, age 1801", meta: fresh, device: serverNow, elapsed: 1_741, stale: true, expired: false },
      {
        name: "clock 7h ahead, fresh response is kept (age 1800)",
        meta: fresh,
        device: serverNow + hours7,
        elapsed: 0,
        stale: false,
        expired: false,
      },
      {
        name: "clock 7h behind, fresh response (age 30)",
        meta: fresh,
        device: serverNow - hours7,
        elapsed: 0,
        stale: false,
        expired: false,
      },
      {
        name: "clock 7h behind still expires after the device elapses (age 21601)",
        meta: fresh,
        device: serverNow - hours7,
        elapsed: 21_571,
        stale: false,
        expired: true,
      },
      {
        name: "clock 7h behind, stale response starts at age 1800",
        meta: stale,
        device: serverNow - hours7,
        elapsed: 0,
        stale: true,
        expired: false,
      },
      {
        name: "clock 7h behind, stale response expires at age 21601",
        meta: stale,
        device: serverNow - hours7,
        elapsed: 19_801,
        stale: false,
        expired: true,
      },
    ];

    for (const { name, meta, device, elapsed, stale: isStale, expired } of cases) {
      const nowSeconds = getGtMintingServerSecondsAtReceipt(meta, device * 1000) + elapsed;
      const status = getGtMintingHistoryStatus({ meta, hasPoints: true, error: undefined, nowSeconds });
      expect({ isStale: status.isStale, isExpiredPastHardLimit: status.isExpiredPastHardLimit }, name).toEqual({
        isStale,
        isExpiredPastHardLimit: expired,
      });
    }
  });
});

describe("useGtMintingHistory", () => {
  it("fetches from Solana gmx-api host on Solana only, keeps background refreshes silent, and returns nothing off Solana", async () => {
    expect(getUiApiUrl(SOLANA_NETWORK_ID)).toBe("https://solana.gmxapi.io");

    const nowSec = Math.floor(Date.now() / 1000);
    const firstPayload = {
      meta: makeMeta({ asOf: nowSec - 60, fetchedAt: nowSec - 30, completeness: "partial" }),
      points: [
        {
          timestamp: 1_797_292_800,
          totalMinted: "615691451697780",
          mintingPrice: "4411054578321900000000000000000",
          provisional: false,
        },
      ],
    };

    let resolveRefresh!: (value: Response) => void;
    fetchSpy.mockResolvedValueOnce(createJsonResponse(200, firstPayload)).mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveRefresh = resolve;
        })
    );

    const cache = new Map();
    const result = { current: undefined as unknown as UseGtMintingHistoryResult };

    function SwrTestWrapper({ children }: { children: ReactNode }) {
      const value = useMemo(() => ({ provider: () => cache, dedupingInterval: 0 }), []);
      return <SWRConfig value={value}>{children}</SWRConfig>;
    }

    function Probe() {
      result.current = useGtMintingHistory({ enabled: true });
      return null;
    }

    // Non-Solana network: makes zero requests
    networkState.networkId = ARBITRUM;
    const { rerender } = render(
      <SwrTestWrapper>
        <Probe />
      </SwrTestWrapper>
    );
    expect(result.current.isLoading).toBe(false);
    expect(result.current.points).toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled();

    // Switch to Solana: initial load shows isLoading = true, then resolves
    networkState.networkId = SOLANA_NETWORK_ID;
    rerender(
      <SwrTestWrapper>
        <Probe />
      </SwrTestWrapper>
    );
    expect(result.current.isLoading).toBe(true);

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
      expect(result.current.points).toHaveLength(1);
    });
    expect(fetchSpy).toHaveBeenCalledWith("https://solana.gmxapi.io/v1/gt-points/minting-history", expect.any(Object));
    expect(result.current.isStale).toBe(false);
    expect(result.current.isUnavailable).toBe(false);

    // Background refresh keeps isLoading = false (no blank/skeleton flash)
    let pendingRefresh!: Promise<unknown>;
    act(() => {
      pendingRefresh = result.current.refetch();
    });
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });
    expect(result.current.isLoading).toBe(false);
    expect(result.current.points).toHaveLength(1);

    await act(async () => {
      resolveRefresh(
        createJsonResponse(200, {
          ...firstPayload,
          points: [
            ...firstPayload.points,
            {
              timestamp: 1_797_379_200,
              totalMinted: "615712328297708",
              mintingPrice: "4411054578321900000000000000000",
              provisional: true,
            },
          ],
        })
      );
      await pendingRefresh;
    });
    expect(result.current.points).toHaveLength(2);
    expect(result.current.isLoading).toBe(false);

    // Leaving Solana hides the Solana history
    networkState.networkId = ARBITRUM;
    rerender(
      <SwrTestWrapper>
        <Probe />
      </SwrTestWrapper>
    );
    expect(result.current.points).toBeUndefined();
    expect(result.current.isLoading).toBe(false);
    expect(result.current.isUnavailable).toBe(false);
  });
});

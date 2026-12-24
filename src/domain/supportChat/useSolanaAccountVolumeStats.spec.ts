import useSWR from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getIsSolanaNetworkEnabled, setAbFlagEnabled } from "config/ab";
import { SOLANA_NETWORK_ID } from "config/chains";
import { GMSOL_PRECISION_SCALE } from "sdk/utils/gmsol";
import graphqlFetcher from "sdk/utils/graphqlFetcher";

import { fetchSolanaAccountVolumeStats, useSolanaAccountVolumeStats } from "./useSolanaAccountVolumeStats";

vi.mock("swr", () => ({ default: vi.fn() }));
vi.mock("sdk/utils/graphqlFetcher", () => ({ default: vi.fn() }));
vi.mock("lib/chains", () => ({ useChainId: () => ({ networkId: SOLANA_NETWORK_ID }) }));

const OWNER = "SoLaNaOwnerAddress";
const PAGE_SIZE = 1000;
const MAX_PAGES = 10;
const originalSolanaNetworkEnabled = getIsSolanaNetworkEnabled();

// 2026-12-16 00:00 UTC; the 30-day window starts 2026-11-16 00:00 UTC
const PERIOD = { todayStart: Date.UTC(2026, 11, 16) / 1000, monthStart: Date.UTC(2026, 10, 16) / 1000 };

type Row = { timestamp: string; todayVolume: string };

// The SQD's bucket timestamps carry microseconds.
function day(date: string, volume: number | string, time = "00:00:00"): Row {
  return { timestamp: `${date}T${time}.000000Z`, todayVolume: String(volume) };
}

function respondWith({ dailyPages, current }: { dailyPages: unknown[]; current: unknown }) {
  vi.mocked(graphqlFetcher).mockImplementation(async (_url, query, variables) => {
    if (String(query).includes("SolanaAccountDailyVolumes")) {
      const page = dailyPages[(variables as { offset: number }).offset / PAGE_SIZE];
      return page === undefined ? { userTodayVolumeDailies: [] } : page;
    }
    return current;
  });
}

beforeEach(() => {
  vi.mocked(graphqlFetcher).mockReset();
  vi.mocked(useSWR).mockReset();
  setAbFlagEnabled("solanaNetwork", true);
});

afterEach(() => {
  setAbFlagEnabled("solanaNetwork", originalSolanaNetworkEnabled);
});

describe("useSolanaAccountVolumeStats", () => {
  it("scopes the SWR key by owner and chat session and disables background revalidation", () => {
    vi.mocked(useSWR).mockReturnValue({ data: undefined, error: undefined, isLoading: false } as any);

    useSolanaAccountVolumeStats(undefined, { enabled: true, sessionKey: 1 });
    expect(vi.mocked(useSWR).mock.lastCall?.[0]).toBeNull();

    useSolanaAccountVolumeStats(OWNER, { enabled: true, sessionKey: undefined });
    expect(vi.mocked(useSWR).mock.lastCall?.[0]).toBeNull();

    useSolanaAccountVolumeStats(OWNER, { enabled: true, sessionKey: 1 });
    const [key1, config] = vi.mocked(useSWR).mock.lastCall as unknown as [unknown, Record<string, unknown>];
    expect(key1).toEqual(["supportChatSolanaVolumeStats", OWNER, 1]);
    expect(config).toMatchObject({
      refreshInterval: 0,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateIfStale: false,
    });

    useSolanaAccountVolumeStats(OWNER, { enabled: true, sessionKey: 2 });
    expect(vi.mocked(useSWR).mock.lastCall?.[0]).toEqual(["supportChatSolanaVolumeStats", OWNER, 2]);
  });

  it("sums perp daily volumes and the current day into lifetime and 30-day volume", async () => {
    const history = [
      day("2026-03-29", 5),
      day("2026-11-15", 7), // the day before the 30-day window
      day("2026-11-16", 11), // the window's first day
      day("2026-12-14", 13),
    ];
    const cases = [
      {
        name: "trades today",
        dailies: history,
        current: [day("2026-12-16", 17, "02:00:00")],
        expected: { total: 53n, last30d: 41n },
      },
      {
        // the current-day row still holds the last trading day, which already has its daily aggregate
        name: "no trade since an aggregated day",
        dailies: history,
        current: [day("2026-12-14", 13, "23:59:39")],
        expected: { total: 36n, last30d: 24n },
      },
      {
        // 00:00-00:05 UTC: yesterday has no daily aggregate yet and only the current-day row holds it
        name: "yesterday not aggregated yet",
        dailies: [day("2026-12-14", 13)],
        current: [day("2026-12-15", 19, "23:59:39")],
        expected: { total: 32n, last30d: 32n },
      },
      { name: "never traded", dailies: [], current: [], expected: { total: 0n, last30d: 0n } },
    ];

    for (const { name, dailies, current, expected } of cases) {
      vi.mocked(graphqlFetcher).mockReset();
      respondWith({ dailyPages: [{ userTodayVolumeDailies: dailies }], current: { userTodayVolumes: current } });

      await expect(fetchSolanaAccountVolumeStats(OWNER, PERIOD), name).resolves.toEqual({
        totalVolume: expected.total * GMSOL_PRECISION_SCALE,
        last30DaysVolume: expected.last30d * GMSOL_PRECISION_SCALE,
      });
    }
  });

  it("reads the daily volumes before today page by page until a short page", async () => {
    const fullPage = Array.from({ length: PAGE_SIZE }, () => day("2026-01-01", 1));
    respondWith({
      dailyPages: [{ userTodayVolumeDailies: fullPage }, { userTodayVolumeDailies: [day("2026-01-02", 2)] }],
      current: { userTodayVolumes: [] },
    });

    const result = await fetchSolanaAccountVolumeStats(OWNER, PERIOD);

    expect(result.totalVolume).toBe(BigInt(PAGE_SIZE + 2) * GMSOL_PRECISION_SCALE);
    const dailyCalls = vi
      .mocked(graphqlFetcher)
      .mock.calls.filter(([, query]) => String(query).includes("SolanaAccountDailyVolumes"));
    expect(dailyCalls.map(([, , variables]) => variables)).toEqual([
      { owner: OWNER, before: "2026-12-16T00:00:00.000Z", offset: 0, limit: PAGE_SIZE },
      { owner: OWNER, before: "2026-12-16T00:00:00.000Z", offset: PAGE_SIZE, limit: PAGE_SIZE },
    ]);
  });

  it("rejects instead of reporting an undercounted volume", async () => {
    const fullPage = { userTodayVolumeDailies: Array.from({ length: PAGE_SIZE }, () => day("2026-01-01", 1)) };
    const validDailies = { userTodayVolumeDailies: [day("2026-12-14", 1)] };
    const validCurrent = { userTodayVolumes: [] };
    const cases: Array<{ name: string; dailyPages: unknown[]; current: unknown }> = [
      { name: "past the page limit", dailyPages: Array(MAX_PAGES).fill(fullPage), current: validCurrent },
      { name: "null daily data", dailyPages: [null], current: validCurrent },
      { name: "null daily field", dailyPages: [{ userTodayVolumeDailies: null }], current: validCurrent },
      {
        name: "invalid daily volume",
        dailyPages: [{ userTodayVolumeDailies: [day("2026-12-14", "")] }],
        current: validCurrent,
      },
      {
        name: "invalid daily timestamp",
        dailyPages: [{ userTodayVolumeDailies: [{ timestamp: null, todayVolume: "1" }] }],
        current: validCurrent,
      },
      { name: "null current-day data", dailyPages: [validDailies], current: null },
      { name: "null current-day field", dailyPages: [validDailies], current: { userTodayVolumes: null } },
      {
        name: "negative current-day volume",
        dailyPages: [validDailies],
        current: { userTodayVolumes: [day("2026-12-16", "-1")] },
      },
    ];

    for (const { name, dailyPages, current } of cases) {
      vi.mocked(graphqlFetcher).mockReset();
      respondWith({ dailyPages, current });

      await expect(fetchSolanaAccountVolumeStats(OWNER, PERIOD), name).rejects.toThrow();
    }

    vi.mocked(graphqlFetcher).mockReset();
    vi.mocked(graphqlFetcher).mockRejectedValue(new Error("Error fetching GraphQL query: HTTP error: 503"));
    await expect(fetchSolanaAccountVolumeStats(OWNER, PERIOD), "SQD unavailable").rejects.toThrow();
  });
});

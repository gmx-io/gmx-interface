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
const MAX_PAGES = 50;
const originalSolanaNetworkEnabled = getIsSolanaNetworkEnabled();

function records(count: number, volume = "1") {
  return Array.from({ length: count }, () => ({ volume }));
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

  it("scales total and 30d volume from 20 to 30 decimals", async () => {
    vi.mocked(graphqlFetcher)
      .mockResolvedValueOnce({ users: [{ volume: "5" }] })
      .mockResolvedValueOnce({ volumeRecords: [{ volume: "2" }, { volume: "3" }] });

    const result = await fetchSolanaAccountVolumeStats(OWNER, 1000);

    expect(result).toEqual({
      totalVolume: 5n * GMSOL_PRECISION_SCALE,
      last30DaysVolume: 5n * GMSOL_PRECISION_SCALE,
    });
    expect(vi.mocked(graphqlFetcher).mock.calls[0][2]).toEqual({ owner: OWNER });
    expect(vi.mocked(graphqlFetcher).mock.calls[1][2]).toEqual({
      owner: OWNER,
      from: "1970-01-01T00:16:40.000Z",
      offset: 0,
      limit: PAGE_SIZE,
    });
  });

  it("treats an owner without a user row as zero total volume", async () => {
    vi.mocked(graphqlFetcher).mockResolvedValueOnce({ users: [] }).mockResolvedValueOnce({ volumeRecords: [] });

    await expect(fetchSolanaAccountVolumeStats(OWNER, 1000)).resolves.toEqual({
      totalVolume: 0n,
      last30DaysVolume: 0n,
    });
  });

  it("pages through full pages until a short page", async () => {
    vi.mocked(graphqlFetcher)
      .mockResolvedValueOnce({ users: [{ volume: "10" }] })
      .mockResolvedValueOnce({ volumeRecords: records(PAGE_SIZE) })
      .mockResolvedValueOnce({ volumeRecords: records(1) });

    const result = await fetchSolanaAccountVolumeStats(OWNER, 1000);

    expect(result.last30DaysVolume).toBe(BigInt(PAGE_SIZE + 1) * GMSOL_PRECISION_SCALE);
    const offsets = vi
      .mocked(graphqlFetcher)
      .mock.calls.slice(1)
      .map((call) => (call[2] as any).offset);
    expect(offsets).toEqual([0, PAGE_SIZE]);
  });

  it("keeps total volume and leaves 30d volume unknown when the window exceeds the page limit", async () => {
    vi.mocked(graphqlFetcher).mockImplementation(async (_url, query) =>
      String(query).includes("SolanaAccountTotalVolume")
        ? { users: [{ volume: "1" }] }
        : { volumeRecords: records(PAGE_SIZE) }
    );

    await expect(fetchSolanaAccountVolumeStats(OWNER, 1000)).resolves.toEqual({
      totalVolume: GMSOL_PRECISION_SCALE,
      last30DaysVolume: undefined,
    });
    // one total-volume query plus MAX_PAGES record pages
    expect(graphqlFetcher).toHaveBeenCalledTimes(1 + MAX_PAGES);
  });

  it("throws when the lifetime response has missing or invalid volume data", async () => {
    const invalidResponses: Array<{ name: string; totalRes: unknown }> = [
      { name: "null lifetime data", totalRes: null },
      { name: "missing users field", totalRes: {} },
      { name: "null users field", totalRes: { users: null } },
      { name: "null user volume", totalRes: { users: [{ volume: null }] } },
      { name: "empty user volume", totalRes: { users: [{ volume: "" }] } },
      { name: "negative user volume", totalRes: { users: [{ volume: "-1" }] } },
    ];

    for (const { name, totalRes } of invalidResponses) {
      vi.mocked(graphqlFetcher).mockReset();
      vi.mocked(graphqlFetcher).mockResolvedValueOnce(totalRes);
      vi.mocked(graphqlFetcher).mockResolvedValueOnce({ volumeRecords: [{ volume: "5" }] });

      await expect(fetchSolanaAccountVolumeStats(OWNER, 1000), name).rejects.toThrow();
    }
  });

  it("keeps total volume and leaves 30d volume unknown when the 30d query fails", async () => {
    const failedRecords: Array<{ name: string; arrange: () => void }> = [
      {
        name: "rejected request",
        arrange: () => vi.mocked(graphqlFetcher).mockRejectedValueOnce(new Error("HTTP error: 503")),
      },
      { name: "missing volumeRecords field", arrange: () => vi.mocked(graphqlFetcher).mockResolvedValueOnce({}) },
      {
        name: "null volumeRecords field",
        arrange: () => vi.mocked(graphqlFetcher).mockResolvedValueOnce({ volumeRecords: null }),
      },
      {
        name: "invalid record volume",
        arrange: () => vi.mocked(graphqlFetcher).mockResolvedValueOnce({ volumeRecords: [{ volume: "" }] }),
      },
    ];

    for (const { name, arrange } of failedRecords) {
      vi.mocked(graphqlFetcher).mockReset();
      // $250,000 in the SQD's 20 decimals
      vi.mocked(graphqlFetcher).mockResolvedValueOnce({ users: [{ volume: "25000000000000000000000000" }] });
      arrange();

      await expect(fetchSolanaAccountVolumeStats(OWNER, 1000), name).resolves.toEqual({
        totalVolume: 250_000n * 10n ** 30n,
        last30DaysVolume: undefined,
      });
    }
  });
});

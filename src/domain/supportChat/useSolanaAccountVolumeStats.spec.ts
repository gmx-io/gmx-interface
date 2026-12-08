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
  it("does not fetch without an owner and fetches once per account otherwise", () => {
    vi.mocked(useSWR).mockReturnValue({ data: undefined, error: undefined, isLoading: false } as any);

    useSolanaAccountVolumeStats(undefined, { enabled: true });
    expect(vi.mocked(useSWR).mock.lastCall?.[0]).toBeNull();

    useSolanaAccountVolumeStats(OWNER, { enabled: true });
    const [key, config] = vi.mocked(useSWR).mock.lastCall as unknown as [unknown, Record<string, unknown>];
    expect(key).toEqual(["supportChatSolanaVolumeStats", OWNER]);
    expect(config).toMatchObject({
      refreshInterval: 0,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateIfStale: false,
    });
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

  it("throws when the indexer returns no volume records", async () => {
    vi.mocked(graphqlFetcher)
      .mockResolvedValueOnce({ users: [{ volume: "1" }] })
      .mockResolvedValueOnce({});

    await expect(fetchSolanaAccountVolumeStats(OWNER, 1000)).rejects.toThrow("Missing Solana volume records");
  });
});

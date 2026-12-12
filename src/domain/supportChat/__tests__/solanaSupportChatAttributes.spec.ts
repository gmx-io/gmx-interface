import { afterEach, describe, expect, it, vi } from "vitest";

import { expandDecimals } from "lib/numbers";

import { getSolanaSupportChatAttributes } from "../getSolanaSupportChatAttributes";
import { fetchSolanaAccountVolumeStats } from "../useSolanaAccountVolumeStats";

const graphqlFetcherMock = vi.hoisted(() => vi.fn());
vi.mock("sdk/utils/graphqlFetcher", () => ({ default: graphqlFetcherMock }));

const OWNER = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const usd30 = (usd: number) => expandDecimals(usd, 30);
// The Solana SQD stores USD with 20 decimals.
const usd20 = (usd: number) => expandDecimals(usd, 20).toString();

const EVM_ONLY_CLEARED = { "GMX Account Portfolio USD": null, "Wallet Type": null, "Trading Mode": null };

describe("getSolanaSupportChatAttributes", () => {
  it("sends every attribute, null for unavailable inputs, and a tier only when all inputs are known", () => {
    const cases = [
      {
        input: { totalVolume: usd30(31_234), last30DaysVolume: usd30(427), walletPortfolioUsd: usd30(30) },
        // two significant digits, truncated like the EVM attributes
        expected: { "Total Volume": 31_000, "Last 30d Volume": 420, "Wallet Portfolio USD": 30, Tier: "Retail" },
      },
      {
        // 30d volume > $200k qualifies for Active
        input: { totalVolume: usd30(1_000_000), last30DaysVolume: usd30(250_000), walletPortfolioUsd: 0n },
        expected: { "Total Volume": 1_000_000, "Last 30d Volume": 250_000, "Wallet Portfolio USD": 0, Tier: "Active" },
      },
      {
        // a whale-sized wallet with unknown volume must not be reported as Retail or with zero volume
        input: { totalVolume: undefined, last30DaysVolume: undefined, walletPortfolioUsd: usd30(600_000) },
        expected: { "Total Volume": null, "Last 30d Volume": null, "Wallet Portfolio USD": 600_000, Tier: null },
      },
      {
        // 30d window past the page limit: the exact total is kept
        input: { totalVolume: usd30(60_000_000), last30DaysVolume: undefined, walletPortfolioUsd: usd30(10) },
        expected: { "Total Volume": 60_000_000, "Last 30d Volume": null, "Wallet Portfolio USD": 10, Tier: null },
      },
      {
        input: { totalVolume: usd30(5_000), last30DaysVolume: usd30(100), walletPortfolioUsd: undefined },
        expected: { "Total Volume": 5_000, "Last 30d Volume": 100, "Wallet Portfolio USD": null, Tier: null },
      },
    ];

    for (const { input, expected } of cases) {
      expect(getSolanaSupportChatAttributes(input)).toEqual({
        "Active Network": "Solana",
        ...expected,
        ...EVM_ONLY_CLEARED,
      });
    }
  });
});

describe("fetchSolanaAccountVolumeStats", () => {
  afterEach(() => {
    graphqlFetcherMock.mockReset();
  });

  function respondWith(totalVolume: string | undefined, pages: string[][]) {
    graphqlFetcherMock.mockImplementation(
      async (_url: string, query: string, variables: { offset: number; limit: number }) =>
        query.includes("users(")
          ? { users: totalVolume === undefined ? [] : [{ volume: totalVolume }] }
          : { volumeRecords: (pages[variables.offset / variables.limit] ?? []).map((volume) => ({ volume })) }
    );
  }

  it("sums every 30d page and scales the SQD's 20 decimals to 30", async () => {
    // a full first page continues to the next one
    respondWith(usd20(31_234), [Array(1000).fill(usd20(1)), [usd20(2), usd20(3)]]);

    await expect(fetchSolanaAccountVolumeStats(OWNER, 0)).resolves.toEqual({
      totalVolume: usd30(31_234),
      last30DaysVolume: usd30(1_005),
    });
  });

  it("reports a trader without a user row as zero volume", async () => {
    respondWith(undefined, []);

    await expect(fetchSolanaAccountVolumeStats(OWNER, 0)).resolves.toEqual({
      totalVolume: 0n,
      last30DaysVolume: 0n,
    });
  });

  it("keeps the total but leaves out the 30d volume past the page limit", async () => {
    const fullPage = Array(1000).fill(usd20(1));
    respondWith(usd20(90_000_000), Array(50).fill(fullPage));

    await expect(fetchSolanaAccountVolumeStats(OWNER, 0)).resolves.toEqual({
      totalVolume: usd30(90_000_000),
      last30DaysVolume: undefined,
    });
  });

  it("fails instead of reporting zero when the SQD is unavailable", async () => {
    graphqlFetcherMock.mockRejectedValue(new Error("Error fetching GraphQL query: HTTP error: 503"));

    await expect(fetchSolanaAccountVolumeStats(OWNER, 0)).rejects.toThrow();
  });
});

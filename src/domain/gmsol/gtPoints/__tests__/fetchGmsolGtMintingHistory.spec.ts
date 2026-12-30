import { describe, expect, it } from "vitest";

import {
  fetchGmsolGtMintingHistory,
  parseGmsolGtMintingHistoryResponse,
  parseRawUnitsToNumber,
} from "../reads/fetchGmsolGtMintingHistory";

describe("parseRawUnitsToNumber", () => {
  it("converts 7-decimal GT amounts and 30-decimal USD prices via BigInt while preserving null gaps", () => {
    const cases: Array<[raw: string | null, decimals: number, expected: number | null]> = [
      [null, 7, null],
      [null, 30, null],
      ["0", 7, 0],
      ["0", 30, 0],
      ["1", 7, 1e-7],
      ["615712328297708", 7, 61_571_232.8297708],
      ["10000000000000000000000000000", 30, 0.01],
      ["4411054578321900000000000000000", 30, 4.4110545783219],
    ];

    for (const [raw, decimals, expected] of cases) {
      const actual = parseRawUnitsToNumber(raw, decimals);
      if (expected === null) {
        expect(actual).toBeNull();
      } else {
        expect(actual).toBeCloseTo(expected, 12);
      }
    }
  });

  it("rejects malformed integer strings instead of turning invalid data into zero", () => {
    for (const malformed of ["", "-10", "12.5", "NaN", "1e5"]) {
      expect(() => parseRawUnitsToNumber(malformed, 7)).toThrow();
    }
  });
});

describe("parseGmsolGtMintingHistoryResponse & fetchGmsolGtMintingHistory", () => {
  it("orders ascending UTC days, preserves cumulative zero-mint days, null gaps and provisional flags", async () => {
    const payload = {
      meta: {
        asOf: 1_797_395_400,
        fetchedAt: 1_797_395_823,
        health: "fresh",
        completeness: "partial",
        units: { totalMintedDecimals: 7, mintingPriceDecimals: 30 },
      },
      points: [
        // Out of order on purpose to verify ascending sort
        {
          timestamp: 1_741_651_200,
          totalMinted: "2100000000000",
          mintingPrice: "10210000000000000000000000000",
          provisional: true,
        },
        {
          timestamp: 1_741_478_400,
          totalMinted: "2100000000000",
          mintingPrice: "10210000000000000000000000000",
          provisional: false,
        },
        {
          timestamp: 1_741_564_800,
          totalMinted: null,
          mintingPrice: null,
          provisional: true,
        },
      ],
    };

    const parsed = await fetchGmsolGtMintingHistory("https://solana.gmxapi.io/", {
      fetchImpl: async (input) => {
        expect(input).toBe("https://solana.gmxapi.io/v1/gt-points/minting-history");
        return new Response(JSON.stringify(payload), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });

    expect(parsed.meta).toEqual(payload.meta);
    expect(parsed.points).toEqual([
      {
        timestamp: 1_741_478_400,
        totalMinted: 210_000,
        mintingPrice: 0.01021,
        provisional: false,
      },
      {
        timestamp: 1_741_564_800,
        totalMinted: null,
        mintingPrice: null,
        provisional: true,
      },
      {
        timestamp: 1_741_651_200,
        totalMinted: 210_000,
        mintingPrice: 0.01021,
        provisional: true,
      },
    ]);
  });

  it("propagates 503 BACKEND_UNAVAILABLE errors and rejects malformed envelopes", async () => {
    await expect(
      fetchGmsolGtMintingHistory("https://solana.gmxapi.io", {
        fetchImpl: async () =>
          new Response(JSON.stringify({ code: "BACKEND_UNAVAILABLE", message: "Solana indexed data is unavailable" }), {
            status: 503,
            statusText: "Service Unavailable",
            headers: { "content-type": "application/json" },
          }),
      })
    ).rejects.toMatchObject({ statusCode: 503, code: "BACKEND_UNAVAILABLE" });

    expect(() => parseGmsolGtMintingHistoryResponse({ meta: {}, points: [] })).toThrow();
  });
});

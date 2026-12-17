import { describe, expect, it } from "vitest";

import type { ProtocolStatsSummaryResponse, ProtocolStatsSourceHealth } from "sdk/utils/stats/types";

import { getWrappedGmxAllTime } from "../useWrappedGmxAllTime";

function summary(health: ProtocolStatsSourceHealth[], usersAll: number | null = 712345) {
  return {
    meta: { sources: health.map((item) => ({ health: item })) },
    totals: {
      users: { all: usersAll },
      volume: { total: "350" },
      fees: { total: "4" },
    },
  } as unknown as ProtocolStatsSummaryResponse;
}

describe("getWrappedGmxAllTime", () => {
  it("takes users, volume and fees from the totals, a lagging source included", () => {
    expect(getWrappedGmxAllTime(summary(["fresh", "stale"]))).toEqual({
      users: 712345,
      volumeUsd: "350",
      feesUsd: "4",
    });
  });

  it("gives nothing while loading, with a missing source or without a user count", () => {
    expect(getWrappedGmxAllTime(undefined)).toBeUndefined();
    expect(getWrappedGmxAllTime(summary(["fresh", "missing"]))).toBeUndefined();
    expect(getWrappedGmxAllTime(summary(["fresh"], null))).toBeUndefined();
  });
});

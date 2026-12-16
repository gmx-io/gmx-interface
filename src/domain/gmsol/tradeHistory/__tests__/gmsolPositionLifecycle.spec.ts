import { describe, expect, it, vi } from "vitest";

import type { IHttp } from "sdk/utils/http/types";

import { fetchGmsolPositionLifecycle } from "../gmsolPositionLifecycle";

const owner = "owner";
const positionKey = "reused-position";

describe("fetchGmsolPositionLifecycle", () => {
  it("uses the close of the selected historical cycle even when the position has reopened", async () => {
    const postJson = vi
      .fn()
      .mockResolvedValueOnce({ data: { end: [{ id: "60" }] } })
      .mockResolvedValueOnce({
        data: {
          opening: [{ id: "30" }],
          previousClose: [{ id: "20" }],
          close: [{ id: "40" }],
          nextOpening: [{ id: "50" }],
        },
      });
    const result = await fetchGmsolPositionLifecycle(owner, { positionKey, eventId: "35" }, { postJson } as Pick<
      IHttp,
      "postJson"
    >);
    expect(result).toEqual({ positionKey, openingId: "30", endId: "40" });
    expect(postJson.mock.calls[1][1].variables).toMatchObject({
      owner,
      position: positionKey,
      anchor: "35",
      end: "60",
    });
  });

  it("rejects an older opening when the selected cycle's opening is missing", async () => {
    const postJson = vi
      .fn()
      .mockResolvedValueOnce({ data: { end: [{ id: "60" }] } })
      .mockResolvedValueOnce({
        data: {
          opening: [{ id: "10" }],
          previousClose: [{ id: "20" }],
          close: [{ id: "40" }],
          nextOpening: [{ id: "50" }],
        },
      });
    expect(
      await fetchGmsolPositionLifecycle(owner, { positionKey, eventId: "35" }, { postJson } as Pick<IHttp, "postJson">)
    ).toBeUndefined();
  });

  it("does not use a stale current position revision", async () => {
    const postJson = vi.fn().mockResolvedValueOnce({
      data: { latest: [{ id: "30", afterSizeInUsd: "100", afterTradeId: "4", afterUpdatedAtSlot: "89" }] },
    });
    expect(
      await fetchGmsolPositionLifecycle(owner, { positionKey, tradeId: 4n, updatedAtSlot: 90n }, { postJson } as Pick<
        IHttp,
        "postJson"
      >)
    ).toBeUndefined();
    expect(postJson).toHaveBeenCalledTimes(1);
  });
});

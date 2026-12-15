import { describe, expect, it, vi } from "vitest";

import type { IHttp } from "sdk/utils/http/types";

import { fetchGmsolTradeMintedGtAmounts } from "../fetchGmsolTradeMintedGtAmounts";
import { getGmsolTradeMintedGtAmounts } from "../getGmsolTradeMintedGtAmounts";

describe("getGmsolTradeMintedGtAmounts", () => {
  it("sums GT mint updates for the unique trade event in an execution", () => {
    const amounts = getGmsolTradeMintedGtAmounts(
      [{ id: "trade-1" }, { id: "trade-2" }, { id: "trade-3" }, { id: "trade-4" }],
      [
        { id: "mint-1", kind: "Mint", receiverDelta: "1200" },
        { id: "mint-2", kind: "Mint", receiverDelta: "345" },
        { id: "reward-1", kind: "Reward", receiverDelta: "500" },
      ],
      [
        { innerId: "trade-1", innerType: "TradeEvent", parentId: "parent-a", txHash: "tx-a" },
        { innerId: "trade-2", innerType: "TradeEvent", parentId: "parent-a", txHash: "tx-a" },
        { innerId: "trade-3", innerType: "TradeEvent", parentId: "parent-b", txHash: "tx-b" },
        { innerId: "trade-4", innerType: "TradeEvent", parentId: "parent-c", txHash: "tx-c" },
        { innerId: "mint-1", innerType: "GtUpdated", parentId: "parent-b", txHash: "tx-b" },
        { innerId: "mint-2", innerType: "GtUpdated", parentId: "parent-b", txHash: "tx-b" },
        { innerId: "reward-1", innerType: "GtUpdated", parentId: "parent-c", txHash: "tx-c" },
      ]
    );

    expect(amounts).toEqual(
      new Map([
        ["trade-1", undefined],
        ["trade-2", undefined],
        ["trade-3", 1545n],
        ["trade-4", 0n],
      ])
    );
  });
  it("keeps attribution unknown when an indexed mint is missing its relation", () => {
    const amounts = getGmsolTradeMintedGtAmounts(
      [{ id: "trade" }],
      [{ id: "mint", kind: "Mint", receiverDelta: "90000" }],
      [{ innerId: "trade", innerType: "TradeEvent", parentId: "parent", txHash: "tx" }]
    );

    expect(amounts.get("trade")).toBeUndefined();
  });
  it("keeps a sub-cent mint below the display threshold before rounding", async () => {
    const postJson = vi
      .fn()
      .mockResolvedValueOnce({ data: { gtUpdateds: [{ id: "mint", kind: "Mint", receiverDelta: "90000" }] } })
      .mockResolvedValueOnce({
        data: {
          instructionRelations: [
            { innerId: "trade", innerType: "TradeEvent", parentId: "parent", txHash: "tx" },
            { innerId: "mint", innerType: "GtUpdated", parentId: "parent", txHash: "tx" },
          ],
        },
      });
    const result = await fetchGmsolTradeMintedGtAmounts({
      account: "owner",
      events: [{ id: "trade", timestamp: 1 }],
      api: { postJson } as Pick<IHttp, "postJson">,
    });

    expect(result.get("trade")).toBe("< 0.01");
  });
});

import { describe, expect, it } from "vitest";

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
});

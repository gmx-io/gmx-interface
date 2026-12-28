import { expect, it } from "vitest";

import { createMockMarketInfo } from "domain/testUtils/mockMarketInfo";
import { createMockSyntheticsState } from "domain/testUtils/mockSyntheticsState";
import { TradeMode, TradeType } from "sdk/utils/trade/types";

import { selectTradeboxIncreasePositionAmounts } from "../tradeboxSelectors";

it("withholds invalid Solana limit quotes instead of backfilling a zero size TRD-383", () => {
  for (const tradeMath of ["gmsol", undefined] as const) {
    for (const tradeType of [TradeType.Long, TradeType.Short]) {
      const marketInfo = createMockMarketInfo(undefined, { tradeMath });
      const state = (price: string, tradeMode = TradeMode.Limit) =>
        createMockSyntheticsState({
          marketInfo,
          tradeType,
          tradeMode,
          triggerPriceInputValue: price,
          fromTokenInputValue: "60",
          focusedInput: "from",
          leverageOption: 2,
        });
      const invalidPrice = tradeType === TradeType.Long ? "11000" : "11";
      const invalid = selectTradeboxIncreasePositionAmounts(state(invalidPrice));
      expect(invalid === undefined).toBe(tradeMath === "gmsol");
      for (const price of ["", "2000", tradeType === TradeType.Long ? "1800" : "2200"]) {
        expect(selectTradeboxIncreasePositionAmounts(state(price))?.sizeDeltaUsd).toBeGreaterThan(0n);
      }
      expect(
        selectTradeboxIncreasePositionAmounts(state(invalidPrice, TradeMode.Market))?.sizeDeltaUsd
      ).toBeGreaterThan(0n);
    }
  }
});

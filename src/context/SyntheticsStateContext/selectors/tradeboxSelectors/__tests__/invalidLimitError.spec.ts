import { describe, expect, it } from "vitest";

import { createMockMarketInfo } from "domain/testUtils/mockMarketInfo";
import { createMockSyntheticsState } from "domain/testUtils/mockSyntheticsState";
import { ETH_TOKEN } from "domain/testUtils/mockTokens";
import { TradeMode, TradeType } from "sdk/utils/trade/types";

import { selectTradeboxIncreasePositionAmounts } from "..";
import { selectTradeboxTradeTypeError } from "../selectTradeboxTradeErrors";

describe("Solana invalid limit button errors", () => {
  it.each([
    [TradeType.Long, "110000", "1800", "Set limit price below mark price"],
    [TradeType.Short, "1", "3000", "Set limit price above mark price"],
  ])("explains %s prices before unavailable quotes and recovers", (tradeType, invalidPrice, validPrice, message) => {
    const makeState = (triggerPriceInputValue: string) =>
      createMockSyntheticsState({
        marketInfo: createMockMarketInfo(ETH_TOKEN, { tradeMath: "gmsol" }),
        tradeMode: TradeMode.Limit,
        tradeType,
        leverageOption: 2,
        triggerPriceInputValue,
      });
    const invalidState = makeState(invalidPrice);
    expect(selectTradeboxIncreasePositionAmounts(invalidState)).toBeUndefined();
    expect(selectTradeboxTradeTypeError(invalidState).buttonErrorMessage).toBe(message);
    expect(selectTradeboxIncreasePositionAmounts(makeState(validPrice))?.sizeDeltaUsd).toBeGreaterThan(0n);
    expect(selectTradeboxTradeTypeError(makeState(validPrice)).buttonErrorMessage).not.toBe(message);
  });
});

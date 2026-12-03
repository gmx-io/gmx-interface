import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import { createMockMarketInfo } from "domain/testUtils/mockMarketInfo";
import { renderHookProbe } from "domain/testUtils/renderHookProbe";
import { expandDecimals } from "lib/numbers";
import { OrderType, type PositionOrderInfo } from "sdk/utils/orders/types";

vi.mock("context/SettingsContext/SettingsContextProvider", () => ({
  useSettings: () => ({ isSetAcceptablePriceImpactEnabled: true }),
}));

import { useOrderEditorState, type OrderEditorState } from "../useOrderEditorState";

// the field shows 1968.38 for the stored 1968.384 trigger, the acceptable price is 5 % below it
const order = {
  key: "order",
  account: "0x0000000000000000000000000000000000000001",
  marketInfo: createMockMarketInfo(),
  isLong: true,
  orderType: OrderType.LimitDecrease,
  triggerPrice: expandDecimals(1968384, 27),
  acceptablePrice: expandDecimals(18699648, 26),
  indexToken: { decimals: 18 },
} as unknown as PositionOrderInfo;

let state: OrderEditorState;

function useEditor(currentOrder: PositionOrderInfo) {
  return useOrderEditorState(
    { [currentOrder.key]: currentOrder },
    { viewedAccount: currentOrder.account, walletAccount: currentOrder.account, networkId: ARBITRUM }
  );
}

function Harness() {
  state = useEditor(order);
  return null;
}

function openEditor() {
  act(() => state.setEditingOrderState({ orderKey: "order", source: "PositionsList" }));
  act(() => {
    state.setTriggerPriceInputValue("2000");
    state.setSizeInputValue("1000");
  });
}

describe("order editor reset", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("preserves the reopened order's values when the previous close timer expires", () => {
    render(<Harness />);
    openEditor();
    act(() => vi.advanceTimersByTime(100));
    act(() => state.setTriggerPriceInputValue("2200"));
    act(() => state.setEditingOrderState(undefined));
    act(() => vi.advanceTimersByTime(50));
    openEditor();
    act(() => vi.advanceTimersByTime(100));
    expect(state.triggerPriceInputValue).toBe("2000");
    expect(state.sizeInputValue).toBe("1000");
  });

  it.each([
    ["the editor closes", () => state.setEditingOrderState(undefined)],
    [
      "the same order is quickly reopened",
      () => {
        state.setEditingOrderState(undefined);
        state.setEditingOrderState({ orderKey: "order", source: "PositionsList" });
      },
    ],
    ["another order opens", () => state.setEditingOrderState({ orderKey: "other", source: "PositionsList" })],
  ])("clears inputs when %s", (_, change) => {
    render(<Harness />);
    openEditor();
    act(change);
    act(() => vi.advanceTimersByTime(100));
    expect(state.triggerPriceInputValue).toBe("");
    expect(state.sizeInputValue).toBe("");
  });

  it("keeps chart-supplied prices when dragging the open order or reopening it from the chart", () => {
    render(<Harness />);
    openEditor();
    act(() => {
      state.setEditingOrderState({ orderKey: "order", source: "PriceChart" });
      state.setTriggerPriceInputValue("2400");
    });
    expect(state.sizeInputValue).toBe("1000");
    expect(state.triggerPriceInputValue).toBe("2400");

    act(() => state.setEditingOrderState(undefined));
    act(() => {
      state.setEditingOrderState({ orderKey: "order", source: "PriceChart" });
      state.setTriggerPriceInputValue("2300");
    });
    act(() => vi.advanceTimersByTime(100));
    expect(state.triggerPriceInputValue).toBe("2300");
  });
});

describe("order editor acceptable price", () => {
  afterEach(cleanup);

  it("keeps a Solana limit increase's exact protection for size edits but prices explicit input", () => {
    const limit: PositionOrderInfo = {
      ...order,
      orderType: OrderType.LimitIncrease,
      marketInfo: { ...order.marketInfo, tradeMath: "gmsol" },
      acceptablePrice: (order.triggerPrice * 105n) / 100n + 1n,
    };
    const { result } = renderHookProbe(useEditor, limit);
    act(() => result.current.setEditingOrderState({ orderKey: limit.key, source: "PositionsList" }));
    act(() => {
      result.current.setTriggerPriceInputValue("1968.38", limit.triggerPrice);
      result.current.setSizeInputValue("1250");
    });
    expect(result.current.acceptablePrice).toBe(limit.acceptablePrice);
    act(() => result.current.setTriggerPriceInputValue("1968.38"));
    expect(result.current.acceptablePrice).toBe((expandDecimals(196838, 28) * 105n) / 100n);
  });

  it.each<[string, string | undefined, bigint]>([
    ["unchanged", undefined, order.acceptablePrice],
    ["explicitly re-entered", "1968.38", (expandDecimals(196838, 28) * 95n) / 100n],
    ["changed", "1968.39", (expandDecimals(196839, 28) * 95n) / 100n],
  ])("builds a TP's acceptable price from the %s rounded field", (_, editedPrice, expected) => {
    render(<Harness />);
    act(() => state.setEditingOrderState({ orderKey: order.key, source: "PositionsList" }));
    act(() => state.setTriggerPriceInputValue("1968.38", order.triggerPrice));
    if (editedPrice !== undefined) act(() => state.setTriggerPriceInputValue(editedPrice));

    expect(state.acceptablePrice).toBe(expected);
  });

  it.each([
    [expandDecimals(1968383, 27), "1968.38"],
    [expandDecimals(19805501, 26), "1980.55"],
  ] as const)("follows the refetched EVM trigger %s only until the trader edits it", (triggerPrice, expectedInput) => {
    const { result, rerender } = renderHookProbe(useEditor, order);
    act(() => result.current.setEditingOrderState({ orderKey: order.key, source: "PositionsList" }));
    act(() => result.current.setTriggerPriceInputValue("1968.38", order.triggerPrice));

    const currentOrder = { ...order, triggerPrice, acceptablePrice: (triggerPrice * 9n) / 10n };
    rerender(currentOrder);
    expect(result.current.triggerPriceInputValue).toBe(expectedInput);
    expect(result.current.acceptablePrice).toBe(currentOrder.acceptablePrice);

    act(() => result.current.setTriggerPriceInputValue("1968.38"));
    expect(result.current.acceptablePrice).toBe((expandDecimals(196838, 28) * 9n) / 10n);
  });
});

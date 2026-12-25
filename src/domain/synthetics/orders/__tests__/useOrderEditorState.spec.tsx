import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import { createMockMarketInfo } from "domain/testUtils/mockMarketInfo";
import { renderHookProbe } from "domain/testUtils/renderHookProbe";
import { expandDecimals, MaxUint256 } from "lib/numbers";
import { OrderType, type PositionOrderInfo } from "sdk/utils/orders/types";
import { parseContractPrice } from "sdk/utils/tokens";

const settings = vi.hoisted(() => ({ isSetAcceptablePriceImpactEnabled: true }));

vi.mock("context/SettingsContext/SettingsContextProvider", () => ({
  useSettings: () => settings,
}));

import { formatTriggerPriceInputValue, getStoredTriggerPrice } from "../triggerPriceInput";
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

it.each([
  ["Limit", OrderType.LimitIncrease],
  ["Stop Market", OrderType.StopIncrease],
])("keeps the exact size of a %s order while the field shows it rounded TRD-372", (_, orderType) => {
  const sizeDeltaUsd = 4998781040361892989625000000000n;
  const increaseOrder = { ...order, orderType, sizeDeltaUsd };
  const { result, rerender, unmount } = renderHookProbe(useEditor, { ...increaseOrder, sizeDeltaUsd: 6n * 10n ** 30n });
  const getSize = () => [result.current.sizeInputValue, result.current.storedSizeUsd];

  act(() => result.current.setEditingOrderState({ orderKey: order.key, source: "PositionsList" }));
  expect(getSize()).toEqual(["6.00", 6n * 10n ** 30n]);
  rerender(increaseOrder);
  expect(getSize()).toEqual(["5.00", sizeDeltaUsd]);
  act(() => result.current.setSizeInputValue("5.001"));
  expect(getSize()).toEqual(["5.001", undefined]);
  act(() => result.current.setSizeInputValue("5.00"));
  expect(getSize()).toEqual(["5.00", sizeDeltaUsd]);
  unmount();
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

describe("order editor acceptable price after an edit", () => {
  afterEach(() => {
    cleanup();
    settings.isSetAcceptablePriceImpactEnabled = true;
  });

  const usd = (value: number) => expandDecimals(Math.round(value * 100), 28);
  // the bound keeps its distance from the trigger in percent
  const moved = (stored: number, from: number, to: number) => (usd(stored) * usd(to)) / usd(from);
  // a max the contract stores comes back multiplied by 10^decimals
  const storedMax = parseContractPrice(MaxUint256, 18);

  type EditedOrder = { orderType: OrderType; isLong: boolean; trigger: number | bigint; stored: bigint };

  function edit(
    { orderType, isLong, trigger, stored }: EditedOrder,
    triggerPriceInputValue: string,
    impactBps?: bigint
  ) {
    const edited = {
      ...order,
      key: "edited",
      isLong,
      orderType,
      triggerPrice: typeof trigger === "bigint" ? trigger : usd(trigger),
      acceptablePrice: stored,
      sizeDeltaUsd: usd(10_000),
      indexToken: { decimals: 18, visualMultiplier: 1 },
    } as unknown as PositionOrderInfo;

    function EditedOrderHarness() {
      state = useEditor(edited);
      return null;
    }

    render(<EditedOrderHarness />);
    act(() => state.setEditingOrderState({ orderKey: edited.key, source: "PositionsList" }));
    act(() => {
      const storedPrice =
        formatTriggerPriceInputValue(edited.triggerPrice, 1) === triggerPriceInputValue
          ? edited.triggerPrice
          : undefined;
      state.setTriggerPriceInputValue(triggerPriceInputValue, storedPrice);
      state.setSizeInputValue("5000");
    });
    if (impactBps !== undefined) act(() => state.setAcceptablePriceImpactBps(impactBps));

    return state.acceptablePrice;
  }

  // the keeper executes a long decrease or a short increase at a price at or above the acceptable price, the other
  // two at or below it, so a buy at 0 or a sell at max never executes
  it.each(
    [
      {
        name: "a size-only edit keeps the bound",
        orderType: OrderType.LimitIncrease,
        isLong: true,
        trigger: 3000,
        stored: usd(3009),
        field: "3000",
        signed: usd(3009),
      },
      {
        name: "a moved stop-loss trigger moves the bound",
        orderType: OrderType.StopLossDecrease,
        isLong: true,
        trigger: 1643.99,
        stored: usd(1561.8),
        field: "1512.48",
        signed: moved(1561.8, 1643.99, 1512.48),
      },
      {
        name: "a moved take-profit trigger moves the bound",
        orderType: OrderType.LimitDecrease,
        isLong: true,
        trigger: 2000,
        stored: usd(1990),
        field: "2020",
        signed: moved(1990, 2000, 2020),
      },
      {
        name: "a moved short stop-increase trigger moves the bound",
        orderType: OrderType.StopIncrease,
        isLong: false,
        trigger: 1500,
        stored: usd(1485),
        field: "1450",
        signed: moved(1485, 1500, 1450),
      },
      {
        name: "an unbounded long stop-loss stays unbounded",
        orderType: OrderType.StopLossDecrease,
        isLong: true,
        trigger: 1600,
        stored: 0n,
        field: "1500",
        signed: 0n,
      },
      {
        name: "a size-only edit keeps a stored max as it is",
        orderType: OrderType.StopLossDecrease,
        isLong: false,
        trigger: 1500,
        stored: storedMax,
        field: "1500",
        signed: storedMax,
      },
      {
        name: "an unbounded short take-profit stays unbounded",
        orderType: OrderType.LimitDecrease,
        isLong: false,
        trigger: 1500,
        stored: storedMax,
        field: "1400",
        signed: MaxUint256,
      },
      {
        name: "a short take-profit stored with 0 gets an executable bound",
        orderType: OrderType.LimitDecrease,
        isLong: false,
        trigger: 1500,
        stored: 0n,
        field: "1400",
        signed: MaxUint256,
      },
      {
        name: "a long stop-loss stored with max gets an executable bound",
        orderType: OrderType.StopLossDecrease,
        isLong: true,
        trigger: 1600,
        stored: storedMax,
        field: "1500",
        signed: 0n,
      },
    ].flatMap((row) => [false, true].map((isImpactSettingOn) => ({ ...row, isImpactSettingOn })))
  )("$name, impact setting on: $isImpactSettingOn", ({ isImpactSettingOn, field, signed, ...editedOrder }) => {
    settings.isSetAcceptablePriceImpactEnabled = isImpactSettingOn;
    expect(edit(editedOrder, field)).toBe(signed);
  });

  it.each([
    { isImpactSettingOn: true, signed: (usd(3000) * 10050n) / 10000n },
    { isImpactSettingOn: false, signed: usd(3009) },
  ])(
    "signs a typed 50 bps impact only with the impact setting on: $isImpactSettingOn",
    ({ isImpactSettingOn, signed }) => {
      settings.isSetAcceptablePriceImpactEnabled = isImpactSettingOn;
      const limitIncrease = { orderType: OrderType.LimitIncrease, isLong: true, trigger: 3000, stored: usd(3009) };
      expect(edit(limitIncrease, "3000", 50n)).toBe(signed);
    }
  );

  it("a size-only edit keeps a trigger stored with more decimals than the field shows", () => {
    const trigger = expandDecimals(3000004, 27);
    const limitIncrease = { orderType: OrderType.LimitIncrease, isLong: true, trigger, stored: usd(3009) };
    const field = formatTriggerPriceInputValue(trigger, 1);

    expect(field).toBe("3000.00");
    expect(edit(limitIncrease, field)).toBe(usd(3009));
    const stored = {
      ...order,
      orderType: OrderType.LimitIncrease,
      triggerPrice: trigger,
      indexToken: { visualMultiplier: 1 },
    };
    expect(getStoredTriggerPrice(stored as unknown as PositionOrderInfo, field, false, undefined)).toBe(trigger);
  });

  // the stop-loss of a real Arbitrum position moved 8 % down; on a fork the keeper executed it at $1,511.93
  it("signs a moved stop-loss bound the keeper can execute", () => {
    settings.isSetAcceptablePriceImpactEnabled = false;
    const stopLoss = { orderType: OrderType.StopLossDecrease, isLong: true, trigger: 1643.99, stored: usd(1561.8) };
    expect(usd(1511.93) >= edit(stopLoss, "1512.48")).toBe(true);
  });
});

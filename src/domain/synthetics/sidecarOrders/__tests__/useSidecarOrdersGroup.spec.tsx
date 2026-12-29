import { act, cleanup, render } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { USD_DECIMALS } from "config/factors";
import {
  selectOrdersInfoData,
  selectPositionsInfoData,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import { getOrderPositionKey, type PositionOrderInfo } from "domain/synthetics/orders";
import { FULL_POSITION_CLOSE_SIZE_DELTA_USD } from "domain/tpsl/utils";
import { expandDecimals } from "lib/numbers";
import { DecreasePositionSwapType, OrderType } from "sdk/utils/orders/types";

const { selectorValues } = vi.hoisted(() => ({
  selectorValues: new Map<unknown, unknown>(),
}));

// selectors are mocked to plain keys that useSelector reads from a test-controlled map
vi.mock("context/SyntheticsStateContext/selectors/statsSelectors", () => ({
  selectSelectedMarketVisualMultiplier: "visualMultiplier",
}));

vi.mock("context/SyntheticsStateContext/selectors/tradeboxSelectors", () => ({
  selectTradeboxSelectedPositionKey: "positionKey",
}));

vi.mock("context/SyntheticsStateContext/selectors/tradeboxSelectors/selectTradeboxSidecarOrders", () => ({
  makeSelectTradeboxSidecarOrdersEntriesIsUntouched: () => "isUntouched",
  makeSelectTradeboxSidecarOrdersState: () => "ordersState",
  makeSelectTradeboxSidecarOrdersTotalPercentage: () => "totalPercentage",
  selectTradeboxSidecarEntriesSetIsUntouched: "setIsUntouched",
  selectTradeboxSidecarOrdersTotalSizeUsd: "totalSizeUsd",
  selectTradeboxSidecarOrdersExistingLimitEntries: "existingLimitEntries",
  selectTradeboxSidecarOrdersExistingSlEntries: "existingSlEntries",
  selectTradeboxSidecarOrdersExistingTpEntries: "existingTpEntries",
}));

vi.mock("context/SyntheticsStateContext/utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("context/SyntheticsStateContext/utils")>()),
  useSelector: (key: unknown) => selectorValues.get(key),
}));

import type { InitialEntry, SidecarOrderEntryGroupBase, SidecarSlTpOrderEntry } from "../types";
import { useSidecarOrdersChanged } from "../useSidecarOrdersChanged";
import { useSidecarOrdersGroup } from "../useSidecarOrdersGroup";
import {
  getDefaultEntry,
  getDefaultEntryField,
  MAX_PERCENTAGE,
  PERCENTAGE_DECIMALS,
  prepareInitialEntries,
} from "../utils";

const usd = (value: number) => expandDecimals(value, USD_DECIMALS);
const POSITION_SIZE_USD = usd(2000);
const oldOrder = { key: "0xold", orderType: OrderType.LimitDecrease, isLong: true } as PositionOrderInfo;
const newOrder = {
  ...oldOrder,
  key: "0xnew",
  isLong: false,
  triggerPrice: usd(120),
  sizeDeltaUsd: FULL_POSITION_CLOSE_SIZE_DELTA_USD,
};

const keepEntry = (entry: SidecarSlTpOrderEntry) => entry;

function makeEntry({
  price,
  txnType = null,
  order = null,
}: {
  price?: string;
  txnType?: SidecarSlTpOrderEntry["txnType"];
  order?: PositionOrderInfo | null;
}) {
  return getDefaultEntry<SidecarSlTpOrderEntry>("tp", {
    price: getDefaultEntryField(USD_DECIMALS, { input: price }),
    txnType,
    order,
    mode: "fitPercentage",
  });
}

const newPositionOrderEntries: InitialEntry[] = [
  {
    order: newOrder,
    price: getDefaultEntryField(USD_DECIMALS, { value: expandDecimals(120, USD_DECIMALS) }),
    sizeUsd: getDefaultEntryField(USD_DECIMALS, { value: POSITION_SIZE_USD }),
    percentage: getDefaultEntryField(PERCENTAGE_DECIMALS, { value: MAX_PERCENTAGE }),
    mode: "keepPercentage",
  },
];

function renderGroup(entry: SidecarSlTpOrderEntry | undefined, initialEntries?: InitialEntry[]) {
  const view = { entries: entry ? [entry] : [] } as {
    entries: SidecarSlTpOrderEntry[];
    group: SidecarOrderEntryGroupBase<SidecarSlTpOrderEntry>;
    rerender: () => SidecarOrderEntryGroupBase<SidecarSlTpOrderEntry>;
  };
  const renderedGroups: SidecarOrderEntryGroupBase<SidecarSlTpOrderEntry>[] = [];

  function Harness() {
    const [entries, setEntries] = useState<SidecarSlTpOrderEntry[]>(entry ? [entry] : []);
    view.entries = entries;
    selectorValues.set("ordersState", [entries, setEntries]);
    view.group = useSidecarOrdersGroup<SidecarSlTpOrderEntry>({
      prefix: entry?.order?.orderType === OrderType.StopLossDecrease ? "sl" : "tp",
      errorHandler: keepEntry,
      initialEntries,
      canAddEntry: false,
    });
    renderedGroups.push(view.group);
    return null;
  }

  const { rerender } = render(<Harness />);
  // The group of the render that got the new values, as an effect of that render would use it
  view.rerender = () => {
    const { length } = renderedGroups;
    rerender(<Harness />);
    return renderedGroups[length];
  };

  return view;
}

function getStopEntries(sizeDeltaUsd: bigint, overrides: Partial<PositionOrderInfo> = {}) {
  const order = {
    key: "0xsl",
    sizeDeltaUsd,
    triggerPrice: usd(2700),
    decreasePositionSwapType: DecreasePositionSwapType.SwapPnlTokenToCollateralToken,
    autoCancel: false,
    ...overrides,
  } as PositionOrderInfo;

  return prepareInitialEntries({
    positionOrders: [order],
    sort: "desc",
    positionSizeUsd: POSITION_SIZE_USD,
    onlyFullPositionClose: true,
  });
}

beforeEach(() => {
  selectorValues.set("positionKey", getOrderPositionKey(newOrder));
  selectorValues.set(selectOrdersInfoData, {});
  selectorValues.set(selectPositionsInfoData, { [getOrderPositionKey(newOrder)]: { sizeInUsd: POSITION_SIZE_USD } });
  selectorValues.set("isUntouched", false);
  selectorValues.set("setIsUntouched", vi.fn());
  selectorValues.set("totalSizeUsd", POSITION_SIZE_USD);
  selectorValues.set("visualMultiplier", 1);
  selectorValues.set("totalPercentage", MAX_PERCENTAGE);
});

afterEach(cleanup);

describe("useSidecarOrdersGroup carryOver", () => {
  const stop = { ...newOrder, orderType: OrderType.StopLossDecrease };
  const partial = { ...stop, key: "partial", sizeDeltaUsd: usd(500) };

  it.each([
    ["cancelled", {}, {}, "110", "create"],
    ["partial", {}, { [stop.key]: { ...stop, sizeDeltaUsd: usd(500) } }, "", null],
    ["replaced by a partial stop", {}, { partial }, "", null],
    [
      "cancelled alongside unrelated orders",
      { partial },
      {
        partial,
        tp: { ...partial, key: "tp", orderType: OrderType.LimitDecrease },
        other: { ...partial, key: "other", isLong: true },
      },
      "110",
      "create",
    ],
  ] as const)("handles a typed price when the stop becomes %s TRD-306", (_, previous, orders, input, txnType) => {
    selectorValues.set(selectOrdersInfoData, { [stop.key]: stop, ...previous });
    const group = renderGroup(makeEntry({ price: "110", txnType: "update", order: stop }), []);
    selectorValues.set(selectOrdersInfoData, orders);
    group.rerender();
    act(() => group.group.carryOver({ keepTypedPrice: true }));
    expect(group.entries).toMatchObject([
      { price: { input }, txnType, order: null, percentage: { value: MAX_PERCENTAGE } },
    ]);
  });

  it.each([usd(2000), FULL_POSITION_CLOSE_SIZE_DELTA_USD])(
    "does not transfer the cancelled stop's draft to a surviving order of size %s TRD-306",
    (sizeDeltaUsd) => {
      const edited = { ...newOrder, key: "0xedited", sizeDeltaUsd };
      selectorValues.set(selectOrdersInfoData, { [edited.key]: edited, [newOrder.key]: newOrder });
      const group = renderGroup(makeEntry({ price: "110", txnType: "update", order: edited }), newPositionOrderEntries);
      selectorValues.set(selectOrdersInfoData, { [newOrder.key]: newOrder });
      group.rerender();
      act(() => group.group.carryOver({ keepTypedPrice: true }));
      expect(group.entries).toMatchObject([{ price: { input: "120" }, txnType: null, order: newOrder }]);
    }
  );

  it.each([
    ["same key", newOrder.key],
    ["replacement key", "0xreplaced"],
  ])("carries the typed price onto the refreshed full close with the %s TRD-306", (_, key) => {
    const order = { ...newOrder, key, sizeDeltaUsd: usd(2500) };
    selectorValues.set(selectOrdersInfoData, { [key]: order });
    const group = renderGroup(makeEntry({ price: "110", txnType: "update", order }), newPositionOrderEntries);
    selectorValues.set(selectOrdersInfoData, { [newOrder.key]: newOrder });
    const { carryOver } = group.rerender();
    act(() => carryOver({ keepTypedPrice: true }));
    expect(group.entries).toMatchObject([
      {
        price: { input: "110" },
        txnType: "update",
        order: { key: newOrder.key, sizeDeltaUsd: FULL_POSITION_CLOSE_SIZE_DELTA_USD },
        sizeUsd: { value: POSITION_SIZE_USD },
      },
    ]);
  });

  it.each([
    {
      name: "keeps a typed price as a full-position order after a switch to the other side",
      entry: makeEntry({ price: "105", txnType: "create" }),
      keepTypedPrice: true,
      expected: { price: "105", txnType: "create", orderKey: undefined, sizeUsd: POSITION_SIZE_USD },
    },
    {
      name: "keeps a price typed over the previous position's order as a new order",
      entry: makeEntry({ price: "110", txnType: "update", order: oldOrder }),
      keepTypedPrice: true,
      expected: { price: "110", txnType: "create", orderKey: undefined, sizeUsd: POSITION_SIZE_USD },
    },
    {
      name: "shows the new position's full-position order instead of a typed price",
      entry: makeEntry({ price: "105", txnType: "create" }),
      initialEntries: newPositionOrderEntries,
      keepTypedPrice: true,
      expected: { price: "120", txnType: null, orderKey: "0xnew", sizeUsd: POSITION_SIZE_USD },
    },
    {
      name: "does not transfer a typed price to the opposite side at the same trigger",
      entry: makeEntry({ price: "110", txnType: "update", order: { ...oldOrder, triggerPrice: usd(120) } }),
      initialEntries: newPositionOrderEntries,
      keepTypedPrice: true,
      expected: { price: "120", txnType: null, orderKey: "0xnew", sizeUsd: POSITION_SIZE_USD },
    },
    {
      name: "uses the confirmed price when the same order changes its trigger elsewhere",
      entry: makeEntry({ price: "110", txnType: "update", order: { ...newOrder, triggerPrice: usd(115) } }),
      initialEntries: newPositionOrderEntries,
      keepTypedPrice: true,
      expected: { price: "120", txnType: null, orderKey: "0xnew", sizeUsd: POSITION_SIZE_USD },
    },
    {
      name: "clears a typed price after a market change",
      entry: makeEntry({ price: "105", txnType: "create" }),
      keepTypedPrice: false,
      expected: { price: "", txnType: null, orderKey: undefined, sizeUsd: POSITION_SIZE_USD },
    },
    {
      name: "does not carry a price filled in from the previous position's order",
      entry: makeEntry({ price: "110", order: oldOrder }),
      keepTypedPrice: true,
      expected: { price: "", txnType: null, orderKey: undefined, sizeUsd: POSITION_SIZE_USD },
    },
  ])("$name PRO-4416", ({ entry, initialEntries, keepTypedPrice, expected }) => {
    const group = renderGroup(entry, initialEntries);

    act(() => group.group.carryOver({ keepTypedPrice }));

    expect(
      group.entries.map((result) => ({
        price: result.price.input,
        txnType: result.txnType,
        orderKey: result.order?.key,
        sizeUsd: result.sizeUsd.value,
      }))
    ).toEqual([expected]);
  });
});

describe("useSidecarOrdersGroup trigger price edit", () => {
  it.each([
    { name: "fixed order", sizeDeltaUsd: usd(2000), totals: [3000, 3500], expected: usd(2000) },
    {
      name: "fixed order above the increased position",
      sizeDeltaUsd: usd(2500),
      totals: [2300, 3000],
      expected: usd(2500),
    },
  ])("keeps the coverage of a $name when only its price is edited during an increase TRD-306", (row) => {
    selectorValues.set("isUntouched", true);
    selectorValues.set("setIsUntouched", (_: string, value: boolean) => selectorValues.set("isUntouched", value));
    selectorValues.set("totalSizeUsd", usd(row.totals[0]));
    const group = renderGroup(undefined, getStopEntries(row.sizeDeltaUsd));

    act(() => group.group.updateEntry(group.entries[0].id, "price", "2750"));
    selectorValues.set("totalSizeUsd", usd(row.totals[1]));
    group.rerender();

    expect(group.entries[0].sizeUsd.value).toBe(row.expected);
  });
});

describe("useSidecarOrdersChanged", () => {
  it.each([
    {
      name: "a fixed stop changed to a full close at the same price",
      before: getStopEntries(POSITION_SIZE_USD),
      after: getStopEntries(FULL_POSITION_CLOSE_SIZE_DELTA_USD),
    },
    {
      name: "a full-close stop recreated under a new key at the same price",
      before: getStopEntries(FULL_POSITION_CLOSE_SIZE_DELTA_USD),
      after: getStopEntries(FULL_POSITION_CLOSE_SIZE_DELTA_USD, { key: "0xsl-recreated" }),
    },
    {
      name: "a stop switched to split receive at the same price",
      before: getStopEntries(FULL_POSITION_CLOSE_SIZE_DELTA_USD),
      after: getStopEntries(FULL_POSITION_CLOSE_SIZE_DELTA_USD, {
        decreasePositionSwapType: DecreasePositionSwapType.NoSwap,
      }),
    },
    {
      name: "a stop switched to auto-cancel at the same price",
      before: getStopEntries(FULL_POSITION_CLOSE_SIZE_DELTA_USD),
      after: getStopEntries(FULL_POSITION_CLOSE_SIZE_DELTA_USD, { autoCancel: true }),
    },
  ])("notices $name TRD-306", ({ before, after }) => {
    const changes: boolean[] = [];
    selectorValues.set("existingLimitEntries", []);
    selectorValues.set("existingTpEntries", []);
    selectorValues.set("existingSlEntries", before);

    function Harness() {
      changes.push(useSidecarOrdersChanged());
      return null;
    }

    const { rerender } = render(<Harness />);
    rerender(<Harness />);
    selectorValues.set("existingSlEntries", after);
    rerender(<Harness />);

    expect(changes.slice(1)).toEqual([false, true]);
  });
});

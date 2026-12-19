import { act, cleanup, render } from "@testing-library/react";
import { maxUint256 } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PendingOrderChangeKind } from "sdk/utils/orderChanges/types";
import type { OrderChangeConfig, PendingOrderChange, PendingOrderChangesData } from "sdk/utils/orderChanges/types";
import { OrderType } from "sdk/utils/orders/types";
import type { OrderInfo } from "sdk/utils/orders/types";
import { convertToContractPrice } from "sdk/utils/tokens";

import { type OrderChangeUiState, useFinishOrderChange, useOrderChangeUiState } from "../orderChangesHooks";

const state = vi.hoisted(() => ({ current: {} as object }));
const finishOrderChangeTxn = vi.hoisted(() => vi.fn());

vi.mock("domain/synthetics/orderChanges/finishOrderChangeTxn", () => ({ finishOrderChangeTxn }));
vi.mock("lib/wallets/useWallet", () => ({ default: () => ({ signer: {} }) }));
vi.mock("context/PendingTxnsContext/PendingTxnsContext", () => ({
  usePendingTxns: () => ({ setPendingTxns: vi.fn() }),
}));

vi.mock("context/SyntheticsStateContext/utils", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSelector: (selector: (s: object) => unknown) => selector(state.current),
}));

const LIMIT_KEY = "0x0000000000000000000000000000000000000000000000000000000000000001";
const PART_1 = "0x0000000000000000000000000000000000000000000000000000000000000002";
const PART_2 = "0x0000000000000000000000000000000000000000000000000000000000000003";
const USD = 10n ** 30n;
const EFFECTIVE_TIME = 1_000_000n;
const CONFIG: OrderChangeConfig = {
  delay: 300n,
  maxOraclePriceAge: 300n,
  pausedCancelOrderTypes: [],
  pausedUpdateOrderTypes: [],
};
const INDEX_TOKEN = { decimals: 18, visualMultiplier: 1 };

const LIMIT_ORDER = {
  key: LIMIT_KEY,
  orderType: OrderType.LimitDecrease,
  isTwap: false,
  sizeDeltaUsd: 1000n * USD,
  triggerPrice: 2000n * USD,
  triggerThresholdType: ">",
  indexToken: INDEX_TOKEN,
} as unknown as OrderInfo;

const TWAP_ORDER = {
  key: "twap",
  orderType: OrderType.LimitSwap,
  isTwap: true,
  orders: [
    { key: PART_1, orderType: OrderType.LimitSwap },
    { key: PART_2, orderType: OrderType.LimitSwap },
  ],
} as unknown as OrderInfo;

function change(orderKey: string, p: Partial<PendingOrderChange> = {}): PendingOrderChange {
  return {
    orderKey,
    kind: PendingOrderChangeKind.Cancel,
    effectiveTime: EFFECTIVE_TIME,
    sizeDeltaUsd: 0n,
    triggerPrice: 0n,
    ...p,
  };
}

function setState({
  order,
  pendingOrderChanges = {},
  loadingOrderKeys = new Set(),
  completedOrderKeys = new Set(),
  config = CONFIG,
  showsFinishTime,
}: {
  order: OrderInfo;
  pendingOrderChanges?: PendingOrderChangesData;
  loadingOrderKeys?: ReadonlySet<string>;
  completedOrderKeys?: ReadonlySet<string>;
  config?: OrderChangeConfig;
  showsFinishTime?: boolean;
}) {
  state.current = {
    globals: {
      ordersInfo: { ordersInfoData: { [order.key]: order } },
      orderChanges: {
        config,
        pendingOrderChanges,
        loadingOrderKeys,
        completedOrderKeys,
        mutatePendingOrderChanges: () => undefined,
        showsFinishTime,
      },
    },
  };
}

function renderUiState(order: OrderInfo) {
  const result: { current?: OrderChangeUiState } = {};

  function Probe() {
    result.current = useOrderChangeUiState(order);

    return null;
  }

  render(<Probe />);

  return result;
}

describe("useOrderChangeUiState", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(Number(EFFECTIVE_TIME - 60n) * 1000);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("shows one canceling state until the keeper window ends, then offers Finish without new data", () => {
    setState({ order: LIMIT_ORDER, pendingOrderChanges: { [LIMIT_KEY]: change(LIMIT_KEY) } });
    const result = renderUiState(LIMIT_ORDER);

    expect(result.current).toMatchObject({ label: "Canceling...", finishLabel: undefined, readyChanges: [] });

    // at the effective time a keeper can still complete it
    act(() => void vi.advanceTimersByTime(61_000));
    expect(result.current).toMatchObject({ label: "Canceling...", finishLabel: undefined });

    act(() => void vi.advanceTimersByTime(300_000));
    expect(result.current).toMatchObject({ label: "Cancel ready", finishLabel: "Finish cancel" });
    expect(result.current?.readyChanges).toEqual([change(LIMIT_KEY)]);
  });

  it("offers no Finish for a completed change that stays shown until the order list catches up", () => {
    vi.setSystemTime(Number(EFFECTIVE_TIME + 400n) * 1000);
    setState({
      order: LIMIT_ORDER,
      pendingOrderChanges: { [LIMIT_KEY]: change(LIMIT_KEY) },
      completedOrderKeys: new Set([LIMIT_KEY]),
    });

    expect(renderUiState(LIMIT_ORDER).current).toMatchObject({
      label: "Canceling...",
      finishLabel: undefined,
      readyChanges: [],
    });
  });

  it.each([
    { effectiveAt: [12, 0], finishAt: "1:00:00 PM" },
    { effectiveAt: [23, 30], finishAt: "16 Jan 2026, 12:30 AM" },
  ])("names when Finish becomes available after the keeper window: $finishAt", ({ effectiveAt, finishAt }) => {
    const effectiveTime = BigInt(new Date(2026, 0, 15, effectiveAt[0], effectiveAt[1]).getTime() / 1000);
    vi.setSystemTime(Number(effectiveTime + 60n) * 1000);
    setState({
      order: LIMIT_ORDER,
      pendingOrderChanges: { [LIMIT_KEY]: change(LIMIT_KEY, { effectiveTime }) },
      config: { ...CONFIG, maxOraclePriceAge: 3600n },
      showsFinishTime: true,
    });

    expect(renderUiState(LIMIT_ORDER).current?.description).toBe(
      `Cancel took effect. Waiting for a keeper. If none completes it, you can finish it at ${finishAt}.`
    );
  });

  it("finishes every ready TWAP part", () => {
    vi.setSystemTime(Number(EFFECTIVE_TIME + 400n) * 1000);
    const pendingOrderChanges = { [PART_1]: change(PART_1), [PART_2]: change(PART_2) };
    setState({ order: TWAP_ORDER, pendingOrderChanges });

    expect(renderUiState(TWAP_ORDER).current?.readyChanges).toEqual([change(PART_1), change(PART_2)]);
  });

  it("blocks edit and cancel of an order with a pending change", () => {
    setState({ order: LIMIT_ORDER, pendingOrderChanges: { [LIMIT_KEY]: change(LIMIT_KEY) } });

    expect(renderUiState(LIMIT_ORDER).current).toMatchObject({
      editDisabledReason: "A change is already pending for this order",
      cancelDisabledReason: "A change is already pending for this order",
    });
  });

  it("blocks edit and cancel without a visible line until the pending change of the order is read", () => {
    setState({ order: LIMIT_ORDER, loadingOrderKeys: new Set([LIMIT_KEY]) });

    expect(renderUiState(LIMIT_ORDER).current).toMatchObject({
      isLoading: true,
      label: undefined,
      editDisabledReason: "Loading...",
      cancelDisabledReason: "Loading...",
    });
  });

  it("blocks an order with a change of unknown kind and never offers to finish it", () => {
    vi.setSystemTime(Number(EFFECTIVE_TIME + 400n) * 1000);
    const unknown = change(LIMIT_KEY, { kind: PendingOrderChangeKind.Unknown });
    setState({ order: LIMIT_ORDER, pendingOrderChanges: { [LIMIT_KEY]: unknown } });

    expect(renderUiState(LIMIT_ORDER).current).toMatchObject({
      label: "Pending",
      description: "A change is already pending for this order",
      editDisabledReason: "A change is already pending for this order",
      cancelDisabledReason: "A change is already pending for this order",
      finishLabel: undefined,
      readyChanges: [],
    });
  });

  it("blocks only the paused kind of change", () => {
    setState({ order: LIMIT_ORDER, config: { ...CONFIG, pausedCancelOrderTypes: [OrderType.LimitDecrease] } });

    expect(renderUiState(LIMIT_ORDER).current).toMatchObject({
      label: undefined,
      editDisabledReason: undefined,
      cancelDisabledReason: "Cancels of Take-Profit orders are paused",
    });
  });

  it.each([
    {
      name: "size",
      requested: { sizeDeltaUsd: 500n * USD, triggerPrice: 2000n },
      text: "Then the size is $500.00. Until then, the order can still fill with size $1,000.00.",
    },
    {
      name: "size and trigger price",
      requested: { sizeDeltaUsd: 500n * USD, triggerPrice: 2100n },
      text: "Then the size is $500.00 and the trigger price is > $2,100.00. Until then, the order can still fill with size $1,000.00 at > $2,000.00.",
    },
    {
      name: "size of a full close and trigger price",
      activeSizeDeltaUsd: maxUint256,
      requested: { sizeDeltaUsd: 500n * USD, triggerPrice: 2100n },
      text: "Then the size is $500.00 and the trigger price is > $2,100.00. Until then, the order can still fill as a full close at > $2,000.00.",
    },
    {
      name: "full close",
      requested: { sizeDeltaUsd: maxUint256, triggerPrice: 2000n },
      text: "Then the order is a full close. Until then, the order can still fill with size $1,000.00.",
    },
  ])("shows the requested $name of an edit next to the active values", ({ activeSizeDeltaUsd, requested, text }) => {
    const order = { ...LIMIT_ORDER, sizeDeltaUsd: activeSizeDeltaUsd ?? LIMIT_ORDER.sizeDeltaUsd } as OrderInfo;
    const pendingEdit = change(LIMIT_KEY, {
      kind: PendingOrderChangeKind.Update,
      sizeDeltaUsd: requested.sizeDeltaUsd,
      triggerPrice: convertToContractPrice(requested.triggerPrice * USD, INDEX_TOKEN.decimals),
    });
    setState({ order, pendingOrderChanges: { [LIMIT_KEY]: pendingEdit } });

    // formatUsd puts a narrow space after the currency sign
    expect(renderUiState(order).current?.description?.replace(/\$\s/g, "$")).toContain(text);
  });
});

it("finishes a Solana change through its own finish only, even with an EVM signer connected", async () => {
  const finishOrderChanges = vi.fn().mockResolvedValue(undefined);
  const pendingChange = change(LIMIT_KEY);
  state.current = {
    globals: { chainId: 42161, orderChanges: { mutatePendingOrderChanges: () => undefined, finishOrderChanges } },
  };
  const result: { current?: ReturnType<typeof useFinishOrderChange> } = {};

  function Probe() {
    result.current = useFinishOrderChange([pendingChange]);

    return null;
  }

  render(<Probe />);
  await act(() => result.current!.onFinish());

  expect(finishOrderChanges).toHaveBeenCalledWith([pendingChange]);
  expect(finishOrderChangeTxn).not.toHaveBeenCalled();
  cleanup();
});

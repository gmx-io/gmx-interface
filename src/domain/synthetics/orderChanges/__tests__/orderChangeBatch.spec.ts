import { describe, expect, it } from "vitest";

import { OrderChangeBatchRoute, PendingOrderChangeKind } from "sdk/utils/orderChanges/types";
import type { OrderChangeConfig, PendingOrderChangesData } from "sdk/utils/orderChanges/types";
import { OrderType } from "sdk/utils/orders/types";
import type { OrderInfo } from "sdk/utils/orders/types";
import type { BatchOrderTxnParams } from "sdk/utils/orderTransactions";

import { getIsOrderCancelBlocked, getOrderChangeBatchError, routeOrderChangeBatch } from "../orderChangeBatch";

const DEPOSIT_KEY = "0x1111111111111111111111111111111111111111111111111111111111111111";
const MARKET_KEY = "0x2222222222222222222222222222222222222222222222222222222222222222";

const CONFIG: OrderChangeConfig = {
  delay: 300n,
  maxOraclePriceAge: 300n,
  pausedCancelOrderTypes: [],
  pausedUpdateOrderTypes: [],
};

function create(orderType: OrderType, numbers = { sizeDeltaUsd: 10n ** 30n, initialCollateralDeltaAmount: 0n }) {
  return { orderPayload: { orderType, numbers } } as BatchOrderTxnParams["createOrderParams"][number];
}

function cancel(orderKey: string, orderType: OrderType | undefined) {
  return { orderKey, orderType } as BatchOrderTxnParams["cancelOrderParams"][number];
}

// a full close with a margin deposit: the close is created, the deposit is cancelled
const CLOSE_BATCH: BatchOrderTxnParams = {
  createOrderParams: [create(OrderType.MarketDecrease)],
  updateOrderParams: [],
  cancelOrderParams: [cancel(DEPOSIT_KEY, OrderType.LimitIncrease)],
};

function getError(p: Partial<Parameters<typeof getOrderChangeBatchError>[0]>) {
  return getOrderChangeBatchError({
    batchParams: CLOSE_BATCH,
    config: CONFIG,
    isOrderChangeAvailable: true,
    pendingOrderChanges: {},
    loadingOrderKeys: new Set(),
    canCreateOrders: true,
    ...p,
  });
}

describe("routeOrderChangeBatch", () => {
  it("sends a whole batch to a relay router that creates orders", () => {
    const routing = routeOrderChangeBatch({ batchParams: CLOSE_BATCH, config: CONFIG, canCreateOrders: true });

    expect(routing.route).toBe(OrderChangeBatchRoute.OrderChange);
    expect(routing.batchParams.isDelayedOrderChange).toBe(true);
    expect(routing.delayedChangesBatchParams).toBeUndefined();
  });

  it("in Classic sends the creates first and the delayed cancel in a second batch", () => {
    const routing = routeOrderChangeBatch({ batchParams: CLOSE_BATCH, config: CONFIG, canCreateOrders: false });

    expect(routing.route).toBe(OrderChangeBatchRoute.Default);
    expect(routing.batchParams).toEqual({ ...CLOSE_BATCH, cancelOrderParams: [] });
    expect(routing.delayedChangesBatchParams).toEqual({
      createOrderParams: [],
      updateOrderParams: [],
      cancelOrderParams: [cancel(DEPOSIT_KEY, OrderType.LimitIncrease)],
      isDelayedOrderChange: true,
    });
  });

  it("in Classic keeps a market order cancel in the first batch", () => {
    const routing = routeOrderChangeBatch({
      batchParams: {
        ...CLOSE_BATCH,
        cancelOrderParams: [...CLOSE_BATCH.cancelOrderParams, cancel(MARKET_KEY, OrderType.MarketIncrease)],
      },
      config: CONFIG,
      canCreateOrders: false,
    });

    expect(routing.batchParams.cancelOrderParams).toEqual([cancel(MARKET_KEY, OrderType.MarketIncrease)]);
    expect(routing.delayedChangesBatchParams?.cancelOrderParams).toEqual([
      cancel(DEPOSIT_KEY, OrderType.LimitIncrease),
    ]);
  });

  it("changes nothing while the delay is 0", () => {
    const routing = routeOrderChangeBatch({
      batchParams: CLOSE_BATCH,
      config: { ...CONFIG, delay: 0n },
      canCreateOrders: false,
    });

    expect(routing).toEqual({
      batchParams: CLOSE_BATCH,
      route: OrderChangeBatchRoute.Default,
      delayedChangesBatchParams: undefined,
    });
  });
});

describe("getOrderChangeBatchError", () => {
  it("lets a close with a delayed deposit cancel through in Express and Classic", () => {
    expect(getError({ canCreateOrders: true })).toBeUndefined();
    expect(getError({ canCreateOrders: false })).toBeUndefined();
  });

  it("waits for the delay before a change on a chain with the contracts", () => {
    expect(getError({ config: undefined })).toBe("Loading...");
    expect(getError({ config: undefined, isOrderChangeAvailable: false })).toBeUndefined();
  });

  it("waits until the pending change of each changed order is read", () => {
    expect(getError({ loadingOrderKeys: new Set([DEPOSIT_KEY]) })).toBe("Loading...");
    expect(getError({ loadingOrderKeys: new Set([MARKET_KEY]) })).toBeUndefined();
  });

  it("blocks a second change of an order with a pending one, also after the delay is back to 0", () => {
    const pendingOrderChanges: PendingOrderChangesData = {
      [DEPOSIT_KEY]: {
        orderKey: DEPOSIT_KEY,
        kind: PendingOrderChangeKind.Cancel,
        effectiveTime: 1000n,
        sizeDeltaUsd: 0n,
        triggerPrice: 0n,
      },
    };

    const twoCancels: BatchOrderTxnParams = {
      ...CLOSE_BATCH,
      cancelOrderParams: [cancel(MARKET_KEY, OrderType.LimitIncrease), cancel(DEPOSIT_KEY, OrderType.LimitIncrease)],
    };

    expect(getError({ pendingOrderChanges, batchParams: twoCancels })).toBe(
      "A change is already pending for this order"
    );
    expect(getError({ pendingOrderChanges, config: { ...CONFIG, delay: 0n } })).toBe(
      "A change is already pending for this order"
    );
  });

  it("blocks a change of a paused order type", () => {
    expect(getError({ config: { ...CONFIG, pausedCancelOrderTypes: [OrderType.LimitIncrease] } })).toBe(
      "Cancels of Limit orders are paused"
    );
  });

  it("blocks a cancel and recreate, since both orders could fill during the delay", () => {
    const replaceBatch: BatchOrderTxnParams = {
      createOrderParams: [create(OrderType.StopLossDecrease)],
      updateOrderParams: [],
      cancelOrderParams: [cancel(DEPOSIT_KEY, OrderType.StopLossDecrease)],
    };

    expect(getError({ batchParams: replaceBatch })).toBe("Cancel current Stop-Loss first");
    expect(
      getError({ batchParams: { ...replaceBatch, createOrderParams: [create(OrderType.LimitDecrease)] } })
    ).toBeUndefined();
    expect(getError({ batchParams: replaceBatch, config: { ...CONFIG, delay: 0n } })).toBeUndefined();
  });

  it("asks to cancel a margin deposit before replacing it, and to wait while its cancel is pending", () => {
    const depositEdit: BatchOrderTxnParams = {
      createOrderParams: [create(OrderType.LimitIncrease, { sizeDeltaUsd: 0n, initialCollateralDeltaAmount: 5n })],
      updateOrderParams: [],
      cancelOrderParams: [cancel(DEPOSIT_KEY, OrderType.LimitIncrease)],
    };
    const pendingOrderChanges: PendingOrderChangesData = {
      [DEPOSIT_KEY]: {
        orderKey: DEPOSIT_KEY,
        kind: PendingOrderChangeKind.Cancel,
        effectiveTime: 1000n,
        sizeDeltaUsd: 0n,
        triggerPrice: 0n,
      },
    };
    expect(getError({ batchParams: depositEdit })).toBe("Cancel current margin deposit first");
    expect(getError({ batchParams: depositEdit, pendingOrderChanges })).toBe(
      "Wait until the previous deposit cancel completes"
    );
    expect(
      getError({
        batchParams: depositEdit,
        pendingOrderChanges: {
          [DEPOSIT_KEY]: { ...pendingOrderChanges[DEPOSIT_KEY], kind: PendingOrderChangeKind.Update },
        },
      })
    ).toBe("A change is already pending for this order");
    expect(getError({ batchParams: depositEdit, config: { ...CONFIG, delay: 0n } })).toBeUndefined();
  });

  it("blocks a cancel whose order type is unknown while the delay is on", () => {
    const unknownCancel: BatchOrderTxnParams = { ...CLOSE_BATCH, cancelOrderParams: [cancel(DEPOSIT_KEY, undefined)] };

    expect(getError({ batchParams: unknownCancel, canCreateOrders: false })).toBe("Loading...");
    expect(getError({ batchParams: unknownCancel, config: { ...CONFIG, delay: 0n } })).toBeUndefined();
    expect(routeOrderChangeBatch({ batchParams: unknownCancel, config: CONFIG, canCreateOrders: false }).route).toBe(
      OrderChangeBatchRoute.Unsupported
    );
  });

  it("blocks delayed and market changes in one Express batch", () => {
    const mixed: BatchOrderTxnParams = {
      createOrderParams: [],
      updateOrderParams: [],
      cancelOrderParams: [cancel(DEPOSIT_KEY, OrderType.LimitIncrease), cancel(MARKET_KEY, OrderType.MarketIncrease)],
    };

    expect(getError({ batchParams: mixed, canCreateOrders: true })).toBe("Change these orders one at a time");
    expect(getError({ batchParams: mixed, canCreateOrders: false })).toBeUndefined();
  });
});

describe("getIsOrderCancelBlocked", () => {
  const limit = { key: "0xlimit", orderType: OrderType.LimitDecrease, isTwap: false } as unknown as OrderInfo;
  const twap = {
    key: "0xtwap",
    orderType: OrderType.LimitIncrease,
    isTwap: true,
    orders: [
      { key: "0xpart1", orderType: OrderType.LimitIncrease },
      { key: "0xpart2", orderType: OrderType.LimitIncrease },
    ],
  } as unknown as OrderInfo;
  const isBlocked = (order: OrderInfo, loadingOrderKeys: string[]) =>
    getIsOrderCancelBlocked({
      order,
      pendingOrderChanges: {},
      loadingOrderKeys: new Set(loadingOrderKeys),
      config: CONFIG,
    });

  it("keeps an order out of select all until its pending change is read, a TWAP until every part is", () => {
    expect(isBlocked(limit, ["0xlimit"])).toBe(true);
    expect(isBlocked(limit, ["0xpart1"])).toBe(false);
    expect(isBlocked(twap, ["0xpart2"])).toBe(true);
    expect(isBlocked(twap, [])).toBe(false);
  });
});

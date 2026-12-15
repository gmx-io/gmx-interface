import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GMSOL_ORDER_CHANGES_DEBUG_STATE_KEY } from "config/localStorage";
import { PendingOrderChangeKind } from "sdk/utils/orderChanges/types";
import { OrderType } from "sdk/utils/orders/types";
import type { OrderInfo } from "sdk/utils/orders/types";

import { loadOrders, makeApiOrder, usd } from "../../orderActions/__tests__/orderBatchScenario";
import { GmsolOrderChangesDebug } from "../_debug";
import { GmsolOrderChangeErrorCode, GmsolOrderChangeProgramError } from "../gmsolOrderChangeState";
import type { GmsolOrderChangeRequest } from "../types";

vi.mock("lib/helperToast", () => ({ helperToast: { success: vi.fn(), error: vi.fn() } }));

const tp = "8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR";
const sl = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
const market = "CktRuQ2mttgRGkXJtyksdKHjUdc2C4TgDzyB98oEzy8";
const START = 1_765_000_000;

function makeDebug(search: string) {
  window.history.replaceState(null, "", `/trade${search}`);
  return new GmsolOrderChangesDebug();
}

function loadFixtureOrders() {
  const orders = loadOrders(
    makeApiOrder(tp),
    makeApiOrder(sl, { orderType: OrderType.StopLossDecrease }),
    makeApiOrder(market, { orderType: OrderType.MarketIncrease })
  );
  return { orders, list: Object.values(orders) as OrderInfo[] };
}

function cancelRequest(orderKey: string): GmsolOrderChangeRequest {
  return { kind: "cancel", orderKey, order: {} as never };
}

describe("Solana order changes debug mocks", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(START * 1000);
    localStorage.removeItem(GMSOL_ORDER_CHANGES_DEBUG_STATE_KEY);
  });

  afterEach(() => {
    vi.useRealTimers();
    window.history.replaceState(null, "", "/");
  });

  it("stays off without the URL parameter and clears its state with off", () => {
    expect(makeDebug("").getIsActive()).toBe(false);
    expect(makeDebug("?gmsolOrderChangesDebug=enabled&gmsolDebugOwner=Owner1").getOwner()).toBe("Owner1");
    const off = makeDebug("?gmsolOrderChangesDebug=off&gmsolDebugOwner=Owner1");
    expect(off.getIsActive()).toBe(false);
    expect(off.getOwner()).toBeUndefined();
  });

  it("mocks the delay, the oracle max age and the request expiration", () => {
    expect(makeDebug("?gmsolOrderChangesDebug=enabled").getSettings()).toEqual({
      requestChangeDelay: 300n,
      oracleMaxAge: 300n,
      requestExpiration: 3600n,
    });
    expect(makeDebug("?gmsolOrderChangesDebug=enabled&gmsolOrderChangesSeconds=20").getSettings()).toMatchObject({
      requestChangeDelay: 20n,
      oracleMaxAge: 20n,
    });
  });

  it.each([
    ["pendingCancel", PendingOrderChangeKind.Cancel, START + 252],
    ["pendingEdit", PendingOrderChangeKind.Update, START + 252],
    ["canceling", PendingOrderChangeKind.Cancel, START - 1],
    ["cancelReady", PendingOrderChangeKind.Cancel, START - 301],
    ["editReady", PendingOrderChangeKind.Update, START - 301],
  ])("%s gives every delayed order a change, never a market order", (mode, kind, effectiveTime) => {
    const { orders, list } = loadFixtureOrders();
    const pending = makeDebug(`?gmsolOrderChangesDebug=${mode}`).getPendingChanges(list);

    expect(Object.keys(pending).sort()).toEqual([sl, tp].sort());
    expect(pending[tp]).toMatchObject({ kind, effectiveTime: BigInt(effectiveTime) });

    if (kind === PendingOrderChangeKind.Update) {
      // the requested trigger is 2% lower than the active one
      expect(pending[tp].triggerPrice).toBe((orders[tp].contractTriggerPrice * 98n) / 100n);
    }
  });

  it("editReady: a finished fixture edit shows the applied values and is no longer pending", async () => {
    const { orders, list } = loadFixtureOrders();
    const debug = makeDebug("?gmsolOrderChangesDebug=editReady");
    const change = debug.getPendingChanges(list)[tp];

    await debug.txns.finish({ owner: "o", change });
    vi.runAllTimers();

    expect(debug.getPendingChanges(list)[tp]).toBeUndefined();
    expect(debug.getPendingChanges(list)[sl]).toBeDefined();
    expect(debug.applyToOrders(orders, debug.getOutcomes()!)[tp].contractTriggerPrice).toBe(
      (orders[tp].contractTriggerPrice * 98n) / 100n
    );
  });

  it("with a keeper: a request is pending until its effective time, then the order is canceled", async () => {
    const { orders, list } = loadFixtureOrders();
    const debug = makeDebug("?gmsolOrderChangesDebug=enabled&gmsolOrderChangesSeconds=60");
    const listener = vi.fn();
    debug.subscribe(listener);

    expect(await debug.txns.request({ owner: "o", request: cancelRequest(tp) })).toEqual({
      effectiveTime: BigInt(START + 60),
    });
    expect(listener).toHaveBeenCalled();
    expect(debug.getPendingChanges(list)[tp]).toMatchObject({ kind: PendingOrderChangeKind.Cancel });

    vi.setSystemTime((START + 59) * 1000);
    expect(debug.getPendingChanges(list)[tp]).toBeDefined();

    vi.setSystemTime((START + 60) * 1000);
    expect(debug.getPendingChanges(list)[tp]).toBeUndefined();
    expect(Object.keys(debug.applyToOrders(orders, debug.getOutcomes()!))).not.toContain(tp);
  });

  it("with a keeper: an applied edit shows the requested values", async () => {
    const { orders, list } = loadFixtureOrders();
    const debug = makeDebug("?gmsolOrderChangesDebug=enabled&gmsolOrderChangesSeconds=60");
    const order = orders[tp] as Extract<OrderInfo, { isSwap: false; isTwap: false }>;
    const decimals = order.indexToken.decimals;

    await debug.txns.request({
      owner: "o",
      request: {
        kind: "update",
        orderKey: tp,
        order: {} as never,
        changes: {
          kind: "LimitDecrease",
          indexTokenDecimals: decimals,
          isLong: true,
          sizeDeltaUsd: undefined,
          triggerPrice: 130n * usd,
          acceptablePrice: undefined,
          minOutput: undefined,
          validFromTs: undefined,
        },
        activeSizeDeltaUsd: order.sizeDeltaUsd,
        activeContractTriggerPrice: order.contractTriggerPrice,
      },
    });

    const requested = debug.getPendingChanges(list)[tp];
    expect(requested).toMatchObject({ kind: PendingOrderChangeKind.Update, sizeDeltaUsd: order.sizeDeltaUsd });
    expect(requested.triggerPrice).toBe((130n * usd) / 10n ** BigInt(decimals));

    vi.setSystemTime((START + 60) * 1000);
    debug.getPendingChanges(list);
    const applied = debug.applyToOrders(orders, debug.getOutcomes()!)[tp];
    expect(applied).toMatchObject({ sizeDeltaUsd: order.sizeDeltaUsd, triggerPrice: 130n * usd });
  });

  it("filled first: the order fills with its active values before the change takes effect", async () => {
    const { orders, list } = loadFixtureOrders();
    const debug = makeDebug(
      "?gmsolOrderChangesDebug=enabled&gmsolOrderChangesSeconds=60&gmsolOrderChangesOutcome=filledFirst"
    );

    await debug.txns.request({ owner: "o", request: cancelRequest(tp) });
    vi.setSystemTime((START + 30) * 1000);

    expect(debug.getPendingChanges(list)[tp]).toBeUndefined();
    expect(debug.getOutcomes()?.[tp]).toEqual({ result: "filled" });
    expect(Object.keys(debug.applyToOrders(orders, debug.getOutcomes()!))).not.toContain(tp);
  });

  it("failed: the request is refused like a store error and nothing becomes pending", async () => {
    const { list } = loadFixtureOrders();
    const debug = makeDebug("?gmsolOrderChangesDebug=enabled&gmsolOrderChangesOutcome=failed");

    await expect(debug.txns.request({ owner: "o", request: cancelRequest(tp) })).rejects.toEqual(
      new GmsolOrderChangeProgramError(GmsolOrderChangeErrorCode.RequestChangePending)
    );
    expect(debug.getPendingChanges(list)).toEqual({});
  });

  it("no keeper: the change stays until the owner finishes it", async () => {
    const { orders, list } = loadFixtureOrders();
    const debug = makeDebug(
      "?gmsolOrderChangesDebug=enabled&gmsolOrderChangesSeconds=60&gmsolOrderChangesOutcome=noKeeper"
    );

    await debug.txns.request({ owner: "o", request: cancelRequest(tp) });
    vi.setSystemTime((START + 600) * 1000);
    const change = debug.getPendingChanges(list)[tp];
    expect(change).toBeDefined();

    await debug.txns.finish({ owner: "o", change });
    vi.runAllTimers();
    expect(debug.getPendingChanges(list)[tp]).toBeUndefined();
    expect(Object.keys(debug.applyToOrders(orders, debug.getOutcomes()!))).not.toContain(tp);
  });

  it("marketOrder adds a market order without account metadata, created at the start", () => {
    const { orders } = loadFixtureOrders();
    delete orders[market];
    const debug = makeDebug("?gmsolOrderChangesDebug=marketOrder");
    const result = debug.applyToOrders(orders, debug.getOutcomes()!);
    const added = Object.values(result).find((order) => order.orderType === OrderType.MarketIncrease);

    expect(added).toMatchObject({ solana: undefined, updatedAtTime: BigInt(START) });
    expect(added?.key).not.toBe(tp);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { OrderBatch } from "domain/synthetics/orders/orderBatch";
import { buildCancelOrdersBatch } from "domain/synthetics/orders/positionOrderBatches";
import { helperToast } from "lib/helperToast";
import { PendingOrderChangeKind, type PendingOrderChangesData } from "sdk/utils/orderChanges/types";
import { OrderType } from "sdk/utils/orders/types";

import {
  loadOrders,
  makeApiOrder,
  makePosition,
  makeUpdate,
  marketsInfoData,
  owner,
  tokensData,
  usd,
} from "../../orderActions/__tests__/orderBatchScenario";
import { buildGmsolOrderSteps, type GmsolOrderStepsInput } from "../../orderActions/buildGmsolOrderSteps";
import {
  getGmsolOrderChangeConfig,
  GmsolOrderChangeErrorCode,
  GmsolOrderChangeProgramError,
} from "../gmsolOrderChangeState";
import { sendGmsolOrderChangeRequests, splitGmsolOrderChangeSteps } from "../sendOrderChangeRequests";
import type { GmsolOrderChangeTxns } from "../types";

vi.mock("lib/helperToast", () => ({ helperToast: { success: vi.fn(), error: vi.fn() } }));

const tp = "8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR";
const sl = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
const market = "CktRuQ2mttgRGkXJtyksdKHjUdc2C4TgDzyB98oEzy8";
const START = 1_765_000_000;
const settings = { requestChangeDelay: 5n, oracleMaxAge: 3600n, requestExpiration: 3600n };
const enabled = { isActive: true, settings, config: getGmsolOrderChangeConfig(settings), pendingOrderChanges: {} };

function loadFixture() {
  return loadOrders(
    makeApiOrder(tp),
    makeApiOrder(sl, { orderType: OrderType.StopLossDecrease }),
    // created 100 s before START, so it expires at START + 3500
    makeApiOrder(market, { orderType: OrderType.MarketIncrease, updatedAtTime: BigInt(START - 100) })
  );
}

type Orders = ReturnType<typeof loadFixture>;

function build(orderBatch: OrderBatch, orders: Orders, orderChanges?: GmsolOrderStepsInput["orderChanges"]) {
  const position = makePosition();
  return buildGmsolOrderSteps({
    orderBatch,
    session: { owner },
    marketsInfoData,
    tokensData,
    positionsInfoData: { [position.key]: position },
    ordersInfoData: orders,
    closedMarkets: undefined,
    orderChanges,
  });
}

describe("Solana order change steps", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(START * 1000);
    vi.mocked(helperToast.success).mockClear();
    vi.mocked(helperToast.error).mockClear();
  });

  afterEach(() => vi.useRealTimers());

  it("builds the same steps as before while the delay is off", () => {
    const orders = loadFixture();
    const batch = buildCancelOrdersBatch({ orders: [orders[tp], orders[market]], isEvm: false });

    const off = { isActive: false, settings: undefined, config: undefined, pendingOrderChanges: {} };

    expect(build(batch, orders, off)).toEqual(build(batch, orders));
    // a live source whose settings are not loaded yet routes nothing
    expect(build(batch, orders, { ...off, isActive: true }).refusals).toMatchObject([
      { reason: "loading" },
      { reason: "loading" },
    ]);
    // a failed read of the delay is shown as such, not as loading
    expect(build(batch, orders, { ...off, isActive: true, settingsError: new Error() }).refusals).toMatchObject([
      { reason: "orderChangeSettings" },
      { reason: "orderChangeSettings" },
    ]);
  });

  it("refuses a second change of an order with a pending change only while the delay is on, as the store", () => {
    const orders = loadFixture();
    const pendingOrderChanges: PendingOrderChangesData = {
      [tp]: {
        orderKey: tp,
        kind: PendingOrderChangeKind.Cancel,
        effectiveTime: 1n,
        sizeDeltaUsd: 0n,
        triggerPrice: 0n,
      },
    };
    const cancel = buildCancelOrdersBatch({ orders: [orders[tp], orders[sl]], isEvm: false });
    const result = build(cancel, orders, { ...enabled, pendingOrderChanges });

    expect(result.refusals).toMatchObject([{ reason: "orderChangePending", orderKey: tp }]);
    expect(result.steps).toHaveLength(1);
    expect(
      build(makeUpdate(orders[tp], { triggerPrice: 127n * usd }), orders, { ...enabled, pendingOrderChanges })
    ).toMatchObject({ steps: [], refusals: [{ reason: "orderChangePending" }] });

    // with no delay close_order_v2 and update_order_v2 take the order and drop the pending change
    const noDelay = { ...settings, requestChangeDelay: 0n };
    const off = { isActive: true, settings: noDelay, config: getGmsolOrderChangeConfig(noDelay), pendingOrderChanges };
    expect(build(cancel, orders, off)).toMatchObject({ refusals: [], steps: [{}, {}] });
  });

  it("refuses a market order cancel before updated_at + request_expiration only while the delay is on", () => {
    const orders = loadFixture();
    const cancel = buildCancelOrdersBatch({ orders: [orders[market]], isEvm: false });

    expect(build(cancel, orders, enabled).refusals).toMatchObject([{ reason: "requestNotExpired" }]);
    expect(build(cancel, orders, { ...enabled, settings: { ...settings, requestChangeDelay: 0n } }).refusals).toEqual(
      []
    );

    vi.setSystemTime((START + 3500) * 1000);
    expect(build(cancel, orders, enabled).refusals).toEqual([]);
  });

  it("splits the delayed cancels and edits from the market order cancels", () => {
    vi.setSystemTime((START + 3500) * 1000);
    const orders = loadFixture();
    const batch = buildCancelOrdersBatch({ orders: [orders[tp], orders[market], orders[sl]], isEvm: false });
    const { steps } = build(batch, orders, enabled);
    const split = splitGmsolOrderChangeSteps({
      steps,
      orderBatch: batch,
      ordersInfoData: orders,
      config: enabled.config,
    });

    expect(split.requestSteps.map(({ request }) => [request.kind, request.orderKey])).toEqual([
      ["cancel", tp],
      ["cancel", sl],
    ]);
    expect(split.otherSteps).toHaveLength(1);
    expect(
      splitGmsolOrderChangeSteps({ steps, orderBatch: batch, ordersInfoData: orders, config: undefined }).requestSteps
    ).toEqual([]);
  });

  it("an edit request carries the changed fields and the active values", () => {
    const orders = loadFixture();
    const batch = makeUpdate(orders[tp], { triggerPrice: 127n * usd });
    const { steps } = build(batch, orders, enabled);
    const [{ request }] = splitGmsolOrderChangeSteps({
      steps,
      orderBatch: batch,
      ordersInfoData: orders,
      config: enabled.config,
    }).requestSteps;

    expect(request).toMatchObject({
      kind: "update",
      orderKey: tp,
      changes: { triggerPrice: 127n * usd, sizeDeltaUsd: undefined },
      activeSizeDeltaUsd: orders[tp].sizeDeltaUsd,
      activeContractTriggerPrice: orders[tp].contractTriggerPrice,
    });
  });

  it("sends each request, names the effective time and reports a failed one without stopping the others", async () => {
    vi.setSystemTime((START + 3500) * 1000);
    const orders = loadFixture();
    const batch = buildCancelOrdersBatch({ orders: [orders[tp], orders[sl]], isEvm: false });
    const { steps } = build(batch, orders, enabled);
    const { requestSteps } = splitGmsolOrderChangeSteps({
      steps,
      orderBatch: batch,
      ordersInfoData: orders,
      config: enabled.config,
    });
    const txns: GmsolOrderChangeTxns = {
      request: vi
        .fn()
        .mockRejectedValueOnce(new GmsolOrderChangeProgramError(GmsolOrderChangeErrorCode.RequestChangePending))
        .mockResolvedValueOnce({ effectiveTime: BigInt(START + 3505) }),
      finish: vi.fn(),
    };

    const sent = await sendGmsolOrderChangeRequests({ owner: "o", requestSteps, txns, canSend: () => true });

    expect(sent).toEqual(requestSteps[1].step.entries);
    expect(helperToast.error).toHaveBeenCalledWith("A change is already pending for this order", {
      keepOtherToasts: true,
    });
    expect(vi.mocked(helperToast.success).mock.calls[0][0]).toMatch(/^Cancel request sent\. Takes effect at /);
  });

  it.each([
    ["stops the batch when the session is no longer current", [true, false], [false, false], [tp]],
    ["skips a cancel that changed since the batch was built", [true, true], [true, false], [sl]],
  ])("checks each request again before its wallet prompt: %s", async (_, canSendResults, skipResults, sentKeys) => {
    const orders = loadFixture();
    const batch = buildCancelOrdersBatch({ orders: [orders[tp], orders[sl]], isEvm: false });
    const { requestSteps } = splitGmsolOrderChangeSteps({
      steps: build(batch, orders, enabled).steps,
      orderBatch: batch,
      ordersInfoData: orders,
      config: enabled.config,
    });
    const request = vi.fn().mockResolvedValue({ effectiveTime: BigInt(START + 5) });
    const canSend = vi.fn();
    canSendResults.forEach((result) => canSend.mockReturnValueOnce(result));
    const shouldSkipStep = vi.fn();
    skipResults.forEach((result) => shouldSkipStep.mockReturnValueOnce(result));

    const sent = await sendGmsolOrderChangeRequests({
      owner: "o",
      requestSteps,
      txns: { request, finish: vi.fn() },
      canSend,
      shouldSkipStep,
    });

    expect(request.mock.calls.map(([{ request }]) => request.orderKey)).toEqual(sentKeys);
    expect(sent).toHaveLength(sentKeys.length);
  });
});

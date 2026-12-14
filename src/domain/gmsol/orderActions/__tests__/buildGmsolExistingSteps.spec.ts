import { maxUint256, zeroAddress } from "viem";
import { describe, expect, it } from "vitest";

import { getGmsolOrderContext } from "domain/gmsol/transactions/orderContext";
import { getGmsolPositionOrderKind, GMSOL_ORDER_TYPES } from "domain/gmsol/transactions/orderKinds";
import { OrderBatchEntryList as List, OrderTxnOrigin } from "domain/synthetics/orders/orderBatch";
import { buildCancelOrdersBatch } from "domain/synthetics/orders/positionOrderBatches";
import { DecreasePositionSwapType, OrderType, type PositionOrderInfo } from "sdk/utils/orders/types";

import { frozenP7 } from "./fixtures/frozenP7";
import { loadOrders, makeApiOrder, makePosition, makeUpdate, mapBatch, owner, usd } from "./orderBatchScenario";

const tp = "8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR";
const sl = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
const swap = "CktRuQ2mttgRGkXJtyksdKHjUdc2C4TgDzyB98oEzy8";
const owned = { receiver: owner, account: owner, rentReceiver: owner };

function positionOrder(raw = makeApiOrder(tp)): PositionOrderInfo {
  const order = loadOrders(raw)[raw.key];
  if (!order || order.isTwap || order.isSwap) throw Error("No position order from getOrderInfo");
  return order;
}

describe("order batch -> current Solana edit/cancel intents (P7)", () => {
  it("three cancels, one stale: never send the stale component's captured order", () => {
    const first = makeApiOrder(tp);
    const stale = makeApiOrder(sl, { orderType: OrderType.StopLossDecrease });
    const last = makeApiOrder(swap, { orderType: OrderType.LimitSwap });
    const captured = loadOrders(first, stale, last);
    const current = loadOrders({ ...first, referrer: swap }, { ...stale, actionState: "completed" }, last);
    const batch = buildCancelOrdersBatch({ orders: [captured[tp], captured[sl], captured[swap]], isEvm: false });
    const result = mapBatch(batch, makePosition(), current);
    expect(batch.origin).toBe(OrderTxnOrigin.Cancel);
    expect(result.steps).toStrictEqual([frozenP7.cancel.first, frozenP7.cancel.third]);
    expect(result.refusals).toEqual([
      { entry: { list: List.Cancel, index: 1 }, reason: "staleOrder", orderKey: sl, title: undefined },
    ]);
    expect(mapBatch(batch, makePosition(), {}).steps).toEqual([]);
  });

  it("uses the position-kind table for edits, never for a swap cancel or the wire ordinal", () => {
    const current = loadOrders(makeApiOrder(swap, { orderType: OrderType.LimitSwap }));
    const order = current[swap];
    expect(getGmsolPositionOrderKind(OrderType.LimitSwap)).toBeUndefined();
    expect(() => getGmsolOrderContext(order)).toThrow("Unsupported Solana order kind");
    expect(
      mapBatch(makeUpdate(order, { swapTriggerPrice: 124n * usd }), makePosition(), current).refusals[0].reason
    ).toBe("unsupportedKind");
    expect(mapBatch(buildCancelOrdersBatch({ orders: [order], isEvm: false }), makePosition(), current)).toStrictEqual({
      refusals: [],
      steps: [frozenP7.cancel.swap],
    });
    // close_orders needs the stored escrow/receiver, not a listed position market or its index decimals.
    const unlisted = loadOrders(makeApiOrder(swap, { orderType: OrderType.LimitSwap, marketAddress: zeroAddress }));
    expect(
      mapBatch(buildCancelOrdersBatch({ orders: [unlisted[swap]], isEvm: false }), makePosition(), unlisted)
    ).toStrictEqual({ refusals: [], steps: [frozenP7.cancel.unlisted] });
    for (const [kind, type] of Object.entries(GMSOL_ORDER_TYPES)) expect(getGmsolPositionOrderKind(type)).toBe(kind);
  });

  it.each([
    [OrderType.LimitIncrease, true, "increase"],
    [OrderType.LimitDecrease, true, "tp"],
    [OrderType.StopLossDecrease, false, "sl"],
  ] as const)("maps raw full update fields to only actual changes (kind=%s, long=%s)", (orderType, isLong, id) => {
    const order = positionOrder(makeApiOrder(tp, { orderType, isLong }));
    const triggerPrice = 127n * usd;
    const batch = makeUpdate(order, { triggerPrice });
    expect(order.triggerPrice).toBe(120n * usd); // Real getOrderInfo converts contract prices with the listed mint decimals.
    expect(batch.target).toEqual({ orderKey: tp, positionKey: undefined });
    const result = mapBatch(batch, makePosition(isLong), { [tp]: order });
    expect(result).toStrictEqual({ refusals: [], steps: [frozenP7.update.kind[id]] });
    expect(mapBatch(makeUpdate(order), makePosition(isLong), { [tp]: order }).refusals[0].reason).toBe("amounts");
  });

  it("never restores any captured field after another order edit; a $100 → $80 refresh cannot resize a price-only edit", () => {
    const raw = makeApiOrder(tp, { sizeDeltaUsd: 100n * usd });
    const original = positionOrder(raw);
    const priceOnly = makeUpdate(original, { triggerPrice: 125n * usd });
    const scale = 10n ** BigInt(original.indexToken.decimals);
    for (const refresh of [
      { sizeDeltaUsd: 80n * usd },
      { triggerPrice: (121n * usd) / scale },
      { acceptablePrice: (118n * usd) / scale },
    ]) {
      const current = loadOrders({ ...raw, ...refresh });
      const result = mapBatch(priceOnly, makePosition(), current);
      expect(result.steps).toEqual([]);
      expect(result.refusals[0].reason).toBe("orderChanged");
      // The order query can refresh before a form rerender rebuilds the batch. It is still the same open editor.
      const rebuilt = makeUpdate(current[tp], {
        initial: priceOnly.updateOrderParams[0].initial,
        sizeDeltaUsd: original.sizeDeltaUsd,
        triggerPrice: 125n * usd,
      });
      expect(rebuilt.updateOrderParams[0].initial).toEqual(priceOnly.updateOrderParams[0].initial);
      expect(mapBatch(rebuilt, makePosition(), current)).toMatchObject({
        steps: [],
        refusals: [{ reason: "orderChanged" }],
      });
    }
    const withoutSnapshot = structuredClone(priceOnly);
    delete withoutSnapshot.updateOrderParams[0].initial;
    expect(mapBatch(withoutSnapshot, makePosition(), { [tp]: original }).refusals[0].reason).toBe("orderChanged");
  });

  it.each([maxUint256, 350n * usd])("preserves a stored full-close size when a position shrinks: %s", (stored) => {
    const order = positionOrder(makeApiOrder(tp, { sizeDeltaUsd: stored }));
    const position = makePosition(); // current $200, even if an old numeric order was $350
    const batch = makeUpdate(order, {
      existingPosition: position,
      sizeDeltaUsd: position.sizeInUsd,
      triggerPrice: 130n * usd,
    });
    expect(batch.updateOrderParams[0].sizeDeltaUsd).toBe(stored);
    expect(mapBatch(batch, position, { [tp]: order })).toStrictEqual({
      refusals: [],
      steps: [frozenP7.update.full[stored === maxUint256 ? "max" : "oldSize"]],
    });
  });

  it("only sends a changed trigger-decrease size against a current matching position; never relies on program capping", () => {
    const order = positionOrder();
    const current = { [tp]: order };
    const accepted = mapBatch(makeUpdate(order, { sizeDeltaUsd: 99n * usd }), makePosition(), current);
    expect(accepted).toStrictEqual({ refusals: [], steps: [frozenP7.update.size] });
    expect(mapBatch(makeUpdate(order, { sizeDeltaUsd: 201n * usd }), makePosition(), current).refusals[0].reason).toBe(
      "amounts"
    );
    const foreign = { ...makePosition(), account: sl };
    expect(mapBatch(makeUpdate(order, { sizeDeltaUsd: 99n * usd }), foreign, current).refusals[0].reason).toBe(
      "position"
    );
  });

  it("preserves bounded size-only edits, refuses actual clears, and moves already-unlimited orders without a price write", () => {
    const bounded = positionOrder();
    for (const acceptablePrice of [0n, maxUint256]) {
      const sizeOnly = mapBatch(makeUpdate(bounded, { acceptablePrice, sizeDeltaUsd: 99n * usd }), makePosition(), {
        [tp]: bounded,
      });
      expect(sizeOnly).toStrictEqual({
        refusals: [],
        steps: [frozenP7.update.keptBound[acceptablePrice === 0n ? "zero" : "max"]],
      });
      expect(sizeOnly.steps[0].action).toMatchObject({
        changes: { acceptablePrice: undefined, sizeDeltaUsd: 99n * usd },
      });
      for (const changes of [{ triggerPrice: 125n * usd }, {}]) {
        const result = mapBatch(makeUpdate(bounded, { ...changes, acceptablePrice }), makePosition(), {
          [tp]: bounded,
        });
        expect(result.steps).toEqual([]);
        expect(result.refusals[0].reason).toBe("acceptablePrice");
      }
    }
    const unlimited = positionOrder(makeApiOrder(tp, { acceptablePrice: maxUint256 }));
    expect(unlimited.acceptablePrice).toBe(maxUint256 * 10n ** BigInt(unlimited.indexToken.decimals));
    for (const acceptablePrice of [0n, maxUint256, unlimited.acceptablePrice - 1n]) {
      const result = mapBatch(makeUpdate(unlimited, { acceptablePrice, triggerPrice: 125n * usd }), makePosition(), {
        [tp]: unlimited,
      });
      const id = acceptablePrice === 0n ? "zero" : acceptablePrice === maxUint256 ? "max" : "scaledMinusOne";
      expect(result).toStrictEqual({ refusals: [], steps: [frozenP7.update.unlimited[id]] });
      expect(result.steps[0].action).toMatchObject({
        changes: { acceptablePrice: undefined, triggerPrice: 125n * usd },
      });
    }
    const finite = mapBatch(makeUpdate(unlimited, { acceptablePrice: 124n * usd }), makePosition(), {
      [tp]: unlimited,
    });
    expect(finite).toStrictEqual({ refusals: [], steps: [frozenP7.update.finite] });
  });

  it("refuses callback, missing metadata and other owners for both operations, before emitting any step", () => {
    const stored = positionOrder();
    const callback = { version: 1, program: tp, sharedData: sl, partitionedData: swap };
    for (const [current, expected] of [
      [positionOrder(makeApiOrder(tp, { ...owned, callback })), "callback"],
      [positionOrder(makeApiOrder(tp, { ...owned, callbackContract: sl })), "callback"],
      [positionOrder(makeApiOrder(tp, { ...owned, orderAccount: undefined })), "order"],
      [positionOrder(makeApiOrder(tp, { ...owned, rentReceiver: sl })), "receiver"],
      [positionOrder(makeApiOrder(tp, { ...owned, account: sl })), "receiver"],
      [positionOrder(makeApiOrder(tp, { ...owned, receiver: sl })), "receiver"],
      [positionOrder(makeApiOrder(tp, { ...owned, cancellationReceiver: sl })), "receiver"],
    ] as const) {
      for (const batch of [
        buildCancelOrdersBatch({ orders: [stored], isEvm: false }),
        makeUpdate(stored, { triggerPrice: 125n * usd }),
      ]) {
        const result = mapBatch(batch, makePosition(), { [tp]: current });
        expect(result.steps).toEqual([]);
        expect(result.refusals[0]).toMatchObject({ orderKey: tp, reason: expected, entry: { index: 0 } });
      }
    }
  });

  it("refuses changed min output, swap type and all unsupported update fields rather than dropping them", () => {
    const order = positionOrder();
    for (const changes of [
      { minOutputAmount: 1n },
      { decreasePositionSwapType: DecreasePositionSwapType.SwapCollateralTokenToPnlToken },
      { executionFeeTopUp: 1n },
      { executionGasLimit: 1n },
      { autoCancel: true },
      { validFromTime: 1n },
      { receiver: undefined },
      { receiver: swap },
      { indexTokenAddress: swap },
      { orderType: OrderType.StopLossDecrease },
      { sizeDeltaUsd: maxUint256 + 1n },
      { triggerPrice: maxUint256, sizeDeltaUsd: 99n * usd },
    ]) {
      const batch = makeUpdate(order, { triggerPrice: 130n * usd });
      Object.assign(batch.updateOrderParams[0], changes);
      const result = mapBatch(batch, makePosition(), { [tp]: order });
      expect(result.steps).toEqual([]);
      expect(result.refusals).toHaveLength(1);
    }
  });
});

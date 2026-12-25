import { maxUint256 } from "viem";
import { describe, expect, it } from "vitest";

import { toGmsolOrderParams, toGmsolUpdateParams } from "domain/gmsol/transactions/orderInputs";
import { prepareInitialEntries, MAX_PERCENTAGE } from "domain/synthetics/sidecarOrders/utils";
import { getTpSlDecreaseAmounts, getTpSlOrderAmounts } from "domain/tpsl/sidecar";
import { getPositionCloseSizeDeltaUsdForDisplay, isFullClosePositionOrder } from "domain/tpsl/utils";
import { OrderType } from "sdk/utils/orders/types";

import {
  decrease,
  loadOrders,
  makeApiOrder,
  makePosition,
  makeTriggers,
  makeUpdate,
  mapBatch,
  sidecar,
  tradeboxForm,
  usd,
} from "./orderBatchScenario";

const key = "8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR";
const nativeMax = (1n << 128n) - 1n;

describe("Solana full-position TP/SL TRD-413", () => {
  it("stores zero withdrawal for all newly created TP/SL, including attached triggers TRD-449", () => {
    for (const isLong of [true, false]) {
      const position = makePosition(isLong);
      for (const orderType of [OrderType.LimitDecrease, OrderType.StopLossDecrease] as const) {
        const amounts = { ...decrease(position, position.sizeInUsd, orderType), collateralDeltaAmount: 123_456n };
        for (const full of [true, false]) {
          const sizeDeltaUsd = full ? maxUint256 : position.sizeInUsd / 2n;
          const standalone = makeTriggers(position, [{ amounts, sizeDeltaUsd }]).orderBatch;
          const attached = tradeboxForm(position, false).batch([sidecar(amounts)])!;
          const trigger = attached.createOrderParams[1];
          if (!("sizeDeltaUsd" in trigger)) throw Error("Expected position order");
          trigger.sizeDeltaUsd = sizeDeltaUsd;
          trigger.collateralDeltaAmount = amounts.collateralDeltaAmount;
          for (const batch of [standalone, attached]) {
            const result = mapBatch(batch, position);
            expect(result.refusals).toEqual([]);
            const action = result.steps[0].action;
            if (action.type !== "create") throw Error("Expected create");
            const order = action.orders.at(-1)!;
            expect(order.sizeDeltaUsd).toBe(sizeDeltaUsd);
            expect(order.collateralDeltaAmount).toBe(0n);
            expect(toGmsolOrderParams(order)).toMatchObject({
              size: full ? nativeMax : sizeDeltaUsd / 10n ** 10n,
              amount: 0n,
            });
          }
          expect(amounts.collateralDeltaAmount).toBe(123_456n);
        }
      }
    }
  });

  it("quotes Solana partial TP/SL without collateral withdrawal even when Keep leverage was selected TRD-449", () => {
    for (const isLong of [true, false]) {
      const position = makePosition(isLong);
      for (const triggerOrderType of [OrderType.LimitDecrease, OrderType.StopLossDecrease] as const) {
        const params = {
          position,
          closeSizeUsd: position.sizeInUsd / 4n,
          triggerPrice: (isLong ? 105n : 95n) * usd,
          triggerOrderType,
          isLimit: false,
          limitPrice: undefined,
          minCollateralUsd: usd,
          minPositionSizeUsd: usd,
          uiFeeFactor: 0n,
          userReferralInfo: undefined,
          isSetAcceptablePriceImpactEnabled: true,
        };
        const quote = getTpSlDecreaseAmounts({ ...params, keepLeverage: true })!;
        expect(quote.isFullClose).toBe(false);
        expect(quote.collateralDeltaAmount).toBe(0n);
        expect(quote).toEqual(getTpSlDecreaseAmounts({ ...params, keepLeverage: false }));
        const evmParams = {
          ...params,
          position: { ...position, marketInfo: { ...position.marketInfo, tradeMath: undefined } },
        };
        expect(getTpSlDecreaseAmounts({ ...evmParams, keepLeverage: true })!.collateralDeltaAmount).toBeGreaterThan(0n);
        expect(getTpSlDecreaseAmounts({ ...evmParams, keepLeverage: false })!.collateralDeltaAmount).toBe(0n);
      }
    }
  });

  it("keeps partial quotes intact and suppresses withdrawal only when a partial input was quoted as full", () => {
    let partial = 0;
    let promoted = 0;
    for (const isLong of [true, false]) {
      for (const keepLeverage of [true, false]) {
        for (const closeBps of [5000n, 7500n, 9000n, 9980n, 10000n]) {
          for (const [kind, price] of [
            [OrderType.StopLossDecrease, isLong ? 90n : 110n],
            [OrderType.StopLossDecrease, isLong ? 95n : 105n],
            [OrderType.StopLossDecrease, isLong ? 99n : 101n],
            [OrderType.StopLossDecrease, isLong ? 40n : 200n],
            [OrderType.LimitDecrease, isLong ? 125n : 85n],
          ] as const) {
            const base = makePosition(isLong);
            const position = {
              ...base,
              sizeInUsd: base.sizeInUsd * 5n,
              sizeInTokens: base.sizeInTokens * 5n,
              collateralAmount: base.collateralAmount * 2n,
            };
            const closeSizeUsd = (position.sizeInUsd * closeBps) / 10000n;
            const amounts = getTpSlDecreaseAmounts({
              position,
              closeSizeUsd,
              triggerPrice: price * usd,
              triggerOrderType: kind,
              keepLeverage,
              isLimit: false,
              limitPrice: undefined,
              minCollateralUsd: usd,
              minPositionSizeUsd: usd,
              uiFeeFactor: 0n,
              userReferralInfo: undefined,
              isSetAcceptablePriceImpactEnabled: true,
            });
            expect(amounts).toBeDefined();
            expect(
              getTpSlOrderAmounts({
                amounts,
                position: { ...position, marketInfo: { ...position.marketInfo, tradeMath: undefined } },
                closeSizeUsd,
              })
            ).toBe(amounts);

            const payload = getTpSlOrderAmounts({ amounts, position, closeSizeUsd })!;
            if (closeBps === 10000n || !amounts!.isFullClose) {
              expect(payload).toBe(amounts);
              partial++;
            } else {
              expect(payload.isFullClose).toBe(false);
              expect(payload.sizeDeltaUsd).toBe(closeSizeUsd);
              expect(payload.collateralDeltaAmount).toBe(0n);
              const mapped = mapBatch(makeTriggers(position, [{ amounts: payload }]).orderBatch, position);
              expect(mapped.refusals).toEqual([]);
              const action = mapped.steps[0].action;
              if (action.type !== "create") throw Error("Expected create");
              const encoded = toGmsolOrderParams(action.orders[0]);
              expect(encoded.size).toBe(closeSizeUsd / 10n ** 10n);
              expect(encoded.amount).toBe(0n);
              promoted++;
            }
          }
        }
      }
    }
    expect(partial).toBeGreaterThan(0);
    expect(promoted).toBeGreaterThan(0);
  });

  it("preserves full coverage through create, API reload, an increase and a price-only edit", () => {
    for (const isLong of [true, false])
      for (const orderType of [OrderType.LimitDecrease, OrderType.StopLossDecrease] as const) {
        const position = makePosition(isLong);
        const amounts = decrease(position, position.sizeInUsd, orderType);
        const { orderBatch } = makeTriggers(position, [{ amounts, sizeDeltaUsd: maxUint256 }]);
        const result = mapBatch(orderBatch, position);
        expect(result.refusals).toEqual([]);
        const action = result.steps[0].action;
        if (action.type !== "create") throw Error("Expected create");
        const encoded = toGmsolOrderParams(action.orders[0]);
        expect(encoded.size).toBe(nativeMax);
        const orders = loadOrders(makeApiOrder(key, { orderType, isLong, sizeDeltaUsd: maxUint256 }));
        const order = orders[key];
        if (order.isSwap || order.isTwap) throw Error("Expected position order");
        expect(order.sizeDeltaUsd).toBe(maxUint256);
        const increased = { ...position, sizeInUsd: position.sizeInUsd * 3n };
        expect(isFullClosePositionOrder(order, increased.sizeInUsd)).toBe(true);
        expect(getPositionCloseSizeDeltaUsdForDisplay(order.sizeDeltaUsd, increased.sizeInUsd)).toBe(
          increased.sizeInUsd
        );
        expect(getPositionCloseSizeDeltaUsdForDisplay(order.sizeDeltaUsd, undefined)).toBe(0n);
        expect(
          prepareInitialEntries({ positionOrders: [order], sort: "asc", positionSizeUsd: increased.sizeInUsd })?.[0]
        ).toMatchObject({
          mode: "keepPercentage",
          percentage: { value: MAX_PERCENTAGE },
          sizeUsd: { value: increased.sizeInUsd },
        });
        const updated = mapBatch(
          makeUpdate(order, { existingPosition: increased, triggerPrice: 130n * usd }),
          increased,
          orders
        );
        expect(updated.refusals).toEqual([]);
        expect(updated.steps[0].action).toMatchObject({
          type: "update",
          changes: { sizeDeltaUsd: undefined, triggerPrice: 130n * usd },
        });
      }
  });

  it("keeps fixed-size price edits fixed and only upgrades a stop on an explicit full-close update", () => {
    const position = makePosition();
    const orders = loadOrders(makeApiOrder(key, { sizeDeltaUsd: position.sizeInUsd }));
    const order = orders[key];
    const priceOnly = mapBatch(makeUpdate(order, { triggerPrice: 130n * usd }), position, orders);
    expect(priceOnly.refusals).toEqual([]);
    expect(priceOnly.steps[0].action).toMatchObject({ type: "update", changes: { sizeDeltaUsd: undefined } });
    expect(isFullClosePositionOrder(order, position.sizeInUsd * 3n)).toBe(false);
    const upgrade = mapBatch(makeUpdate(order, { sizeDeltaUsd: maxUint256 }), position, orders);
    expect(upgrade.refusals).toEqual([]);
    const action = upgrade.steps[0].action;
    if (action.type !== "update") throw Error("Expected update");
    expect(toGmsolUpdateParams(action.changes).size_delta_value).toBe(nativeMax);
    const smaller = mapBatch(makeUpdate(order, { sizeDeltaUsd: position.sizeInUsd / 2n }), position, orders);
    expect(smaller.steps[0].action).toMatchObject({
      type: "update",
      changes: { sizeDeltaUsd: position.sizeInUsd / 2n },
    });
    expect(
      mapBatch(makeUpdate(order, { sizeDeltaUsd: position.sizeInUsd + usd }), position, orders).refusals[0].reason
    ).toBe("amounts");
    const changed = loadOrders(makeApiOrder(key, { sizeDeltaUsd: position.sizeInUsd / 2n }));
    expect(mapBatch(makeUpdate(order, { sizeDeltaUsd: maxUint256 }), position, changed).refusals[0].reason).toBe(
      "orderChanged"
    );
  });

  it("preserves explicit 100% attached triggers without relaxing finite-size or non-trigger encoding", () => {
    const position = makePosition();
    const { amounts, batch } = tradeboxForm(position, false);
    const row = sidecar(decrease(position, position.sizeInUsd, OrderType.StopLossDecrease));
    row.percentage.value = MAX_PERCENTAGE;
    const result = mapBatch(batch([row])!, position);
    expect(result.refusals).toEqual([]);
    const action = result.steps[0].action;
    if (action.type !== "create") throw Error("Expected create");
    expect(toGmsolOrderParams(action.orders[1]).size).toBe(nativeMax);
    expect(() => toGmsolOrderParams({ ...action.orders[0], sizeDeltaUsd: maxUint256 })).toThrow(/exceeds u128/);
    const oversized = batch([row])!;
    const trigger = oversized.createOrderParams[1];
    if (!("sizeDeltaUsd" in trigger)) throw Error("Expected position order");
    trigger.sizeDeltaUsd = amounts.sizeDeltaUsd + position.sizeInUsd + usd;
    expect(mapBatch(oversized, position).refusals[0].reason).toBe("amounts");
    row.percentage.value = 50n;
    const fixed = mapBatch(batch([row])!, position).steps[0].action;
    if (fixed.type !== "create") throw Error("Expected create");
    expect(toGmsolOrderParams(fixed.orders[1]).size).toBe(position.sizeInUsd / 10n ** 10n);
  });
});

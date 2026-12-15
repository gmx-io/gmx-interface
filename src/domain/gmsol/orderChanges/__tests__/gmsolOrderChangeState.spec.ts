import { maxUint256 } from "viem";
import { describe, expect, it } from "vitest";

import { PendingOrderChangeKind } from "sdk/utils/orderChanges/types";
import { OrderType } from "sdk/utils/orders/types";

import {
  getGmsolMarketOrderCancelableAt,
  getGmsolOrderChangeConfig,
  getGmsolOrderChangeErrorMessage,
  getIsGmsolDelayedChange,
  GmsolOrderChangeErrorCode,
  parseGmsolPendingChange,
} from "../gmsolOrderChangeState";

const order = {
  key: "8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR",
  // $250 in app USD (10^30)
  sizeDeltaUsd: 250n * 10n ** 30n,
  contractTriggerPrice: 150n * 10n ** 21n,
};
const settings = { requestChangeDelay: 5n, oracleMaxAge: 3600n, requestExpiration: 3600n };

describe("parseGmsolPendingChange", () => {
  it("reads no change from pending_change 0", () => {
    expect(parseGmsolPendingChange(order, { pendingChange: 0, pendingEffectiveAt: 0n })).toBeUndefined();
    expect(parseGmsolPendingChange(order, { pendingChange: 7, pendingEffectiveAt: 100n })).toBeUndefined();
  });

  it("reads a cancel with its effective time and no requested values", () => {
    expect(parseGmsolPendingChange(order, { pendingChange: 1, pendingEffectiveAt: 1_765_000_000n })).toEqual({
      orderKey: order.key,
      kind: PendingOrderChangeKind.Cancel,
      effectiveTime: 1_765_000_000n,
      sizeDeltaUsd: 0n,
      triggerPrice: 0n,
    });
  });

  it("converts the set fields of an update from gmsol units and keeps the active value of unset ones", () => {
    // $120 as gmsol USD (10^20) and a unit price of 1.4e-7 USD per smallest unit (10^20)
    const update = { sizeDeltaValue: 120n * 10n ** 20n, triggerPrice: 14n * 10n ** 12n };

    expect(parseGmsolPendingChange(order, { pendingChange: 2, pendingEffectiveAt: 10n, update })).toEqual({
      orderKey: order.key,
      kind: PendingOrderChangeKind.Update,
      effectiveTime: 10n,
      sizeDeltaUsd: 120n * 10n ** 30n,
      triggerPrice: 14n * 10n ** 22n,
    });
    expect(
      parseGmsolPendingChange(order, {
        pendingChange: 2,
        pendingEffectiveAt: 10n,
        update: { sizeDeltaValue: undefined, triggerPrice: undefined },
      })
    ).toMatchObject({ sizeDeltaUsd: order.sizeDeltaUsd, triggerPrice: order.contractTriggerPrice });
  });

  it("serves u128::MAX as MaxUint256, like a full close size", () => {
    const u128Max = 2n ** 128n - 1n;

    expect(
      parseGmsolPendingChange(order, {
        pendingChange: 2,
        pendingEffectiveAt: 10n,
        update: { sizeDeltaValue: u128Max, triggerPrice: undefined },
      })?.sizeDeltaUsd
    ).toBe(maxUint256);
  });
});

describe("Solana order change rules", () => {
  it("maps the store amounts to the shared config without paused types", () => {
    expect(getGmsolOrderChangeConfig(undefined)).toBeUndefined();
    expect(getGmsolOrderChangeConfig(settings)).toEqual({
      delay: 5n,
      maxOraclePriceAge: 3600n,
      pausedCancelOrderTypes: [],
      pausedUpdateOrderTypes: [],
    });
  });

  it.each([
    [OrderType.LimitSwap, true],
    [OrderType.LimitIncrease, true],
    [OrderType.LimitDecrease, true],
    [OrderType.StopLossDecrease, true],
    [OrderType.MarketIncrease, false],
    [OrderType.MarketDecrease, false],
    [OrderType.MarketSwap, false],
  ])("delays a change of %s only while the delay is above 0: %s", (orderType, isDelayed) => {
    expect(getIsGmsolDelayedChange(getGmsolOrderChangeConfig(settings), orderType)).toBe(isDelayed);
    expect(getIsGmsolDelayedChange(getGmsolOrderChangeConfig({ ...settings, requestChangeDelay: 0n }), orderType)).toBe(
      false
    );
    expect(getIsGmsolDelayedChange(undefined, orderType)).toBe(false);
  });

  it("lets the owner cancel a market order only after updated_at + request_expiration while the delay is on", () => {
    const marketOrder = { orderType: OrderType.MarketIncrease, updatedAtTime: 1_000n };

    expect(getGmsolMarketOrderCancelableAt({ settings, order: marketOrder })).toBe(4_600n);
    expect(
      getGmsolMarketOrderCancelableAt({ settings: { ...settings, requestChangeDelay: 0n }, order: marketOrder })
    ).toBeUndefined();
    expect(getGmsolMarketOrderCancelableAt({ settings: undefined, order: marketOrder })).toBeUndefined();
    expect(
      getGmsolMarketOrderCancelableAt({ settings, order: { ...marketOrder, orderType: OrderType.LimitDecrease } })
    ).toBeUndefined();
  });

  it("explains the store errors the owner can hit", () => {
    expect(getGmsolOrderChangeErrorMessage(GmsolOrderChangeErrorCode.RequestNotExpired)).toBe(
      "Request cannot be canceled yet. Try again after the cancellation delay."
    );
    expect(getGmsolOrderChangeErrorMessage(GmsolOrderChangeErrorCode.RequestChangePending)).toBe(
      "A change is already pending for this order"
    );
    expect(getGmsolOrderChangeErrorMessage(6141)).toBe("The change hasn't taken effect yet. Try again later");
    expect(getGmsolOrderChangeErrorMessage(6000)).toBeUndefined();
  });
});

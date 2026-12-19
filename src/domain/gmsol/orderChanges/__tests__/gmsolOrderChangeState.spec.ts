import { maxUint256 } from "viem";
import { describe, expect, it } from "vitest";

import { PendingOrderChangeKind } from "sdk/utils/orderChanges/types";

import { getGmsolOrderChangeConfig, parseGmsolPendingChange } from "../gmsolOrderChangeState";

const order = {
  key: "8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR",
  // $250 in app USD (10^30)
  sizeDeltaUsd: 250n * 10n ** 30n,
  contractTriggerPrice: 150n * 10n ** 21n,
};
const settings = { requestChangeDelay: 5n, oracleMaxAge: 3600n, requestExpiration: 3600n };

describe("parseGmsolPendingChange", () => {
  it.each([
    [3, 10n, 10n],
    // without its time a cancel would read as ready to finish at once
    [1, undefined, 0n],
    [2, undefined, 0n],
  ])(
    "keeps pending_change %i with time %s blocked as a change the app does not know",
    (pendingChange, pendingEffectiveAt, effectiveTime) => {
      expect(parseGmsolPendingChange(order, { pendingChange, pendingEffectiveAt })).toEqual({
        orderKey: order.key,
        kind: PendingOrderChangeKind.Unknown,
        effectiveTime,
        sizeDeltaUsd: 0n,
        triggerPrice: 0n,
      });
    }
  );

  it("reads no change or a cancel with its effective time and no requested values", () => {
    expect(parseGmsolPendingChange(order, { pendingChange: 0, pendingEffectiveAt: 0n })).toBeUndefined();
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

describe("getGmsolOrderChangeConfig", () => {
  it.each([
    // the owner finishes from effective time + oracle_max_age while the delay is on, at once without it
    [settings, { delay: 5n, maxOraclePriceAge: 3600n }],
    [
      { ...settings, requestChangeDelay: 0n },
      { delay: 0n, maxOraclePriceAge: 0n },
    ],
  ])("maps the store amounts to the shared config", (input, expected) => {
    expect(getGmsolOrderChangeConfig(input)).toEqual({
      ...expected,
      pausedCancelOrderTypes: [],
      pausedUpdateOrderTypes: [],
    });
  });
});

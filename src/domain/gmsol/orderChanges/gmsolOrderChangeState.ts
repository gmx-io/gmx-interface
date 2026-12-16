import { t } from "@lingui/macro";
import { maxUint256 } from "viem";

import { getOrderChangePendingMessage } from "domain/synthetics/orderChanges/orderChangeTexts";
import { APP_TO_GMSOL_USD_DIVISOR, gmsolUsdToAppUsd, U128_MAX } from "sdk/utils/gmsol/units";
import { PendingOrderChangeKind } from "sdk/utils/orderChanges/types";
import type { OrderChangeConfig, PendingOrderChange } from "sdk/utils/orderChanges/types";
import { getIsOrderChangeEnabled, isDelayedOrderType } from "sdk/utils/orderChanges/utils";
import { isMarketOrderType } from "sdk/utils/orders";
import type { Order, OrderType } from "sdk/utils/orders/types";

import type { GmsolOrderChangeSettings } from "./types";

// ActionHeader.pending_change
export enum GmsolPendingChange {
  None = 0,
  Cancel = 1,
  Update = 2,
}

/**
 * An order account's pending_change and pending_effective_at, and for an update the set fields of its OrderUpdate
 * account in gmsol units (USD × 10^20, unit prices). An unset field keeps the order's active value.
 */
export type GmsolRawPendingChange = {
  pendingChange: number;
  pendingEffectiveAt: bigint | undefined;
  update?: { sizeDeltaValue: bigint | undefined; triggerPrice: bigint | undefined };
};

// u128::MAX is gmsol's "no limit", the API serves it as MaxUint256 like a full close on EVM
function toAppLimit(value: bigint, toApp: (value: bigint) => bigint) {
  return value === U128_MAX ? maxUint256 : toApp(value);
}

export function parseGmsolPendingChange(
  order: Pick<Order, "key" | "sizeDeltaUsd" | "contractTriggerPrice">,
  raw: GmsolRawPendingChange
): PendingOrderChange | undefined {
  const effectiveTime = raw.pendingEffectiveAt;

  if (raw.pendingChange === GmsolPendingChange.Cancel && effectiveTime !== undefined) {
    return {
      orderKey: order.key,
      kind: PendingOrderChangeKind.Cancel,
      effectiveTime,
      sizeDeltaUsd: 0n,
      triggerPrice: 0n,
    };
  }

  if (raw.pendingChange === GmsolPendingChange.Update && effectiveTime !== undefined) {
    const { sizeDeltaValue, triggerPrice } = raw.update ?? {};

    return {
      orderKey: order.key,
      kind: PendingOrderChangeKind.Update,
      effectiveTime,
      sizeDeltaUsd: sizeDeltaValue === undefined ? order.sizeDeltaUsd : toAppLimit(sizeDeltaValue, gmsolUsdToAppUsd),
      triggerPrice:
        triggerPrice === undefined
          ? order.contractTriggerPrice
          : toAppLimit(triggerPrice, (price) => price * APP_TO_GMSOL_USD_DIVISOR),
    };
  }

  if (raw.pendingChange === GmsolPendingChange.None) {
    return undefined;
  }

  // a newer program's change the app does not know, or one without its effective time: the store refuses another
  // change while it is pending, and with no time the app cannot tell when Finish is allowed
  return {
    orderKey: order.key,
    kind: PendingOrderChangeKind.Unknown,
    effectiveTime: effectiveTime ?? 0n,
    sizeDeltaUsd: 0n,
    triggerPrice: 0n,
  };
}

/** gmsol has no per-type pause of order changes like the EVM handler */
export function getGmsolOrderChangeConfig(
  settings: GmsolOrderChangeSettings | undefined
): OrderChangeConfig | undefined {
  if (!settings) {
    return undefined;
  }

  return {
    delay: settings.requestChangeDelay,
    // request_change_completion_delay: the owner finishes at once while the delay is 0
    maxOraclePriceAge: settings.requestChangeDelay > 0n ? settings.oracleMaxAge : 0n,
    pausedCancelOrderTypes: [],
    pausedUpdateOrderTypes: [],
  };
}

/** A cancel or edit of this order goes out as a request: LimitSwap, LimitIncrease, LimitDecrease, StopLossDecrease */
export function getIsGmsolDelayedChange(config: OrderChangeConfig | undefined, orderType: OrderType) {
  return getIsOrderChangeEnabled(config) && isDelayedOrderType(orderType);
}

/** While the delay is above 0 the owner closes a market order only after updated_at + request_expiration */
export function getGmsolMarketOrderCancelableAt({
  settings,
  order,
}: {
  settings: GmsolOrderChangeSettings | undefined;
  order: Pick<Order, "orderType" | "updatedAtTime">;
}): bigint | undefined {
  if (!settings || settings.requestChangeDelay <= 0n || !isMarketOrderType(order.orderType)) {
    return undefined;
  }

  return order.updatedAtTime + settings.requestExpiration;
}

// CoreError of the store program at gmsol-labs/gmx-solana 54beec27
export enum GmsolOrderChangeErrorCode {
  RequestNotExpired = 6138,
  RequestChangePending = 6139,
  OrderUpdateNotApplied = 6140,
  RequestChangeDelayed = 6141,
  RequestChangeNotDelayed = 6142,
  OrderInvalidatedByPosition = 6143,
  OrderNotInvalidatedByPosition = 6144,
  PositionCutRentReleased = 6145,
}

export class GmsolOrderChangeProgramError extends Error {
  constructor(readonly code: GmsolOrderChangeErrorCode) {
    super(`gmsol store error ${code}`);
    this.name = "GmsolOrderChangeProgramError";
  }
}

export function getGmsolOrderChangeErrorMessage(code: number): string | undefined {
  switch (code) {
    case GmsolOrderChangeErrorCode.RequestNotExpired:
      return t`Request cannot be canceled yet. Try again after the cancellation delay.`;
    case GmsolOrderChangeErrorCode.RequestChangePending:
    case GmsolOrderChangeErrorCode.OrderUpdateNotApplied:
      return getOrderChangePendingMessage();
    case GmsolOrderChangeErrorCode.RequestChangeDelayed:
      return t`The change hasn't taken effect yet. Try again later`;
    case GmsolOrderChangeErrorCode.RequestChangeNotDelayed:
      return t`Order changes are no longer delayed. Refresh and try again`;
    case GmsolOrderChangeErrorCode.OrderInvalidatedByPosition:
      return t`Position not found. It may have been closed.`;
    default:
      return undefined;
  }
}

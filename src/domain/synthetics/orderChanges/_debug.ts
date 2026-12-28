import { isDevelopment } from "config/env";
import { ORDER_CHANGES_DEBUG_STATE_KEY } from "config/localStorage";
import { Storage } from "lib/storage/Storage";
import {
  type OrderChangeConfig,
  type PendingOrderChange,
  PendingOrderChangeKind,
  type PendingOrderChangesData,
} from "sdk/utils/orderChanges/types";
import { DELAYED_ORDER_TYPES } from "sdk/utils/orderChanges/utils";
import type { Order } from "sdk/utils/orders/types";
import { nowInSeconds } from "sdk/utils/time";

/**
 * Shows the delayed cancel and edit states without a delay on chain. Set with `?orderChangesDebug=<mode>`,
 * `off` clears it. A forced delay sends requests to the order change routers, which revert while the delay
 * on chain is 0: that is the failed request state.
 */
export enum OrderChangesDebugMode {
  Off = "off",
  // delay above 0, no pending change: the "Takes effect" rows before a request
  Enabled = "enabled",
  PendingCancel = "pendingCancel",
  PendingEdit = "pendingEdit",
  Canceling = "canceling",
  CancelReady = "cancelReady",
  EditReady = "editReady",
  Paused = "paused",
}

type OrderChangesDebugState = {
  mode: OrderChangesDebugMode;
  // fixes the effective time of the mocked changes across reloads
  startedAt: number;
};

const DEBUG_DELAY = 300n;
const DEBUG_MAX_ORACLE_PRICE_AGE = 300n;
const PENDING_SECONDS_LEFT = 4 * 60 + 12;

class OrderChangesDebug {
  storage = new Storage<OrderChangesDebugState>(ORDER_CHANGES_DEBUG_STATE_KEY);

  constructor() {
    const mode = new URLSearchParams(self.location.search).get("orderChangesDebug");

    if (mode && Object.values(OrderChangesDebugMode).includes(mode as OrderChangesDebugMode)) {
      this.storage.set("mode", mode as OrderChangesDebugMode);
      this.storage.set("startedAt", nowInSeconds());
    }
  }

  getMode(): OrderChangesDebugMode {
    return this.storage.get("mode") ?? OrderChangesDebugMode.Off;
  }

  getConfig(config: OrderChangeConfig | undefined): OrderChangeConfig | undefined {
    const mode = this.getMode();

    if (mode === OrderChangesDebugMode.Off) {
      return config;
    }

    const isPaused = mode === OrderChangesDebugMode.Paused;

    return {
      delay: config?.delay || DEBUG_DELAY,
      maxOraclePriceAge: config?.maxOraclePriceAge || DEBUG_MAX_ORACLE_PRICE_AGE,
      pausedCancelOrderTypes: isPaused ? [...DELAYED_ORDER_TYPES] : config?.pausedCancelOrderTypes ?? [],
      pausedUpdateOrderTypes: isPaused ? [...DELAYED_ORDER_TYPES] : config?.pausedUpdateOrderTypes ?? [],
    };
  }

  getPendingOrderChanges(
    pendingOrderChanges: PendingOrderChangesData,
    orders: Order[],
    maxOraclePriceAge: bigint
  ): PendingOrderChangesData {
    const mode = this.getMode();
    const startedAt = BigInt(this.storage.get("startedAt") ?? nowInSeconds());

    let kind: PendingOrderChange["kind"];
    let effectiveTime: bigint;

    switch (mode) {
      case OrderChangesDebugMode.PendingCancel:
        kind = PendingOrderChangeKind.Cancel;
        effectiveTime = startedAt + BigInt(PENDING_SECONDS_LEFT);
        break;
      case OrderChangesDebugMode.PendingEdit:
        kind = PendingOrderChangeKind.Update;
        effectiveTime = startedAt + BigInt(PENDING_SECONDS_LEFT);
        break;
      case OrderChangesDebugMode.Canceling:
        kind = PendingOrderChangeKind.Cancel;
        effectiveTime = startedAt - 1n;
        break;
      case OrderChangesDebugMode.CancelReady:
        kind = PendingOrderChangeKind.Cancel;
        effectiveTime = startedAt - maxOraclePriceAge - 1n;
        break;
      case OrderChangesDebugMode.EditReady:
        kind = PendingOrderChangeKind.Update;
        effectiveTime = startedAt - maxOraclePriceAge - 1n;
        break;
      default:
        return pendingOrderChanges;
    }

    const mocked: PendingOrderChangesData = { ...pendingOrderChanges };

    for (const order of orders) {
      mocked[order.key] = {
        orderKey: order.key,
        kind,
        effectiveTime,
        sizeDeltaUsd: kind === PendingOrderChangeKind.Update ? order.sizeDeltaUsd : 0n,
        // a requested trigger 2% lower, so that the tooltip shows a value different from the active one
        triggerPrice: kind === PendingOrderChangeKind.Update ? (order.contractTriggerPrice * 98n) / 100n : 0n,
      };
    }

    return mocked;
  }
}

export const _debugOrderChanges = isDevelopment() ? new OrderChangesDebug() : undefined;

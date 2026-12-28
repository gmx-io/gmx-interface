import type { OrderType } from "utils/orders/types";

// PendingOrderChange.Kind of the OrderChangeHandler
export enum PendingOrderChangeKind {
  None = 0,
  Cancel = 1,
  Update = 2,
  // not a contract value: a kind the app does not know, which still blocks the order (gmsol's pending_change above 2)
  Unknown = -1,
}

export type PendingOrderChange = {
  orderKey: string;
  kind: PendingOrderChangeKind.Cancel | PendingOrderChangeKind.Update | PendingOrderChangeKind.Unknown;
  effectiveTime: bigint;
  // requested values of an update in contract units, zero for a cancel; the UI shows only these
  sizeDeltaUsd: bigint;
  triggerPrice: bigint;
};

export type PendingOrderChangesData = { [orderKey: string]: PendingOrderChange };

export enum PendingOrderChangeStatus {
  // before the effective time the order can still fill with its current values
  Pending = "pending",
  // in effect, only an order keeper can complete it until the keeper window ends
  Completing = "completing",
  // no keeper completed it in its window, anyone can
  Ready = "ready",
}

export type OrderChangeConfig = {
  delay: bigint;
  maxOraclePriceAge: bigint;
  pausedCancelOrderTypes: OrderType[];
  pausedUpdateOrderTypes: OrderType[];
};

export enum OrderChangeBatchRoute {
  // ExchangeRouter or the relay routers, as before 2.2.2
  Default = "default",
  // the order change routers
  OrderChange = "orderChange",
  // the batch mixes changes that the two kinds of routers must take apart
  Unsupported = "unsupported",
}

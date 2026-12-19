import type { OrderChangeConfig, PendingOrderChange, PendingOrderChangesData } from "sdk/utils/orderChanges/types";
import type { OrderInfo } from "sdk/utils/orders/types";

import type { GmsolOrderAccounts, GmsolOrderUpdate } from "../transactions/types";

/** Store.amount values of the gmsol program, in seconds */
export type GmsolOrderChangeSettings = {
  // request_change_delay: 0 keeps close_order_v2 and update_order_v2 as before PROT-341
  requestChangeDelay: bigint;
  // oracle_max_age: from effective time + this the owner can finish a change without a keeper
  oracleMaxAge: bigint;
  // request_expiration: while the delay is above 0 the owner closes a market order only after updated_at + this
  requestExpiration: bigint;
};

/** Where the pending state of a wallet's orders and the store settings come from */
export type GmsolOrderChangesSource = {
  id: string;
  fetchSettings: () => Promise<GmsolOrderChangeSettings>;
  // values in the units of the API order fields, keyed by the order account
  fetchPendingChanges: (params: { owner: string; orders: OrderInfo[] }) => Promise<PendingOrderChangesData>;
  // a mock source pushes its changes instead of waiting for the next poll
  subscribe?: (listener: () => void) => () => void;
};

export type GmsolOrderChangeRequest =
  | { kind: "cancel"; orderKey: string; order: GmsolOrderAccounts }
  | {
      kind: "update";
      orderKey: string;
      order: GmsolOrderAccounts;
      // undefined fields keep the active values below
      changes: GmsolOrderUpdate;
      activeSizeDeltaUsd: bigint;
      activeContractTriggerPrice: bigint;
    };

/**
 * The transactions of PROT-341 that the gmsol SDK does not build yet: request_cancel_order, request_update_order,
 * and the owner's finish from effective time + oracle_max_age (close_order_v2 for a cancel, apply_order_update for an
 * edit). The real implementation builds them with the gmsol SDK and sends them through the Solana order sender.
 */
export type GmsolOrderChangeTxns = {
  // resolves with the effective time of the confirmed request
  request: (params: { owner: string; request: GmsolOrderChangeRequest }) => Promise<{ effectiveTime: bigint }>;
  finish: (params: { owner: string; change: PendingOrderChange }) => Promise<void>;
};

export type GmsolOrderChangesState = {
  // a source serves the delay: until its settings load, no cancel or edit can be routed
  isActive: boolean;
  settings: GmsolOrderChangeSettings | undefined;
  // the last read of the settings failed: the delay is unknown, which is not the same as still loading
  settingsError?: Error;
  config: OrderChangeConfig | undefined;
  pendingOrderChanges: PendingOrderChangesData;
  txns: GmsolOrderChangeTxns;
  mutatePendingOrderChanges: () => Promise<unknown> | void;
};

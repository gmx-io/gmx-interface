import { _debugGmsolOrderChanges } from "./_debug";
import { GMSOL_LIVE_ORDER_CHANGES_SOURCE } from "./liveOrderChangesSource";
import type { GmsolOrderChangesSource, GmsolOrderChangesState, GmsolOrderChangeTxns } from "./types";

// the gmsol SDK does not build the PROT-341 instructions yet and devnet runs no store program with them (PROT-397)
const CAN_SEND_ORDER_CHANGES = false;

/**
 * Without a source the order changes stay as before PROT-341: no delay is read and cancels and edits go to
 * close_order_v2 and update_order_v2.
 */
export function getGmsolOrderChangesSource(): GmsolOrderChangesSource | undefined {
  if (_debugGmsolOrderChanges?.getIsActive()) {
    return _debugGmsolOrderChanges.source;
  }

  return CAN_SEND_ORDER_CHANGES ? GMSOL_LIVE_ORDER_CHANGES_SOURCE : undefined;
}

const UNAVAILABLE_TXNS: GmsolOrderChangeTxns = {
  request: () => Promise.reject(new Error("The gmsol SDK cannot build order change requests yet")),
  finish: () => Promise.reject(new Error("The gmsol SDK cannot build order change finishes yet")),
};

export function getGmsolOrderChangeTxns(): GmsolOrderChangeTxns {
  return _debugGmsolOrderChanges?.getIsActive() ? _debugGmsolOrderChanges.txns : UNAVAILABLE_TXNS;
}

// no delay read: cancels and edits stay as before PROT-341
export const DISABLED_GMSOL_ORDER_CHANGES: GmsolOrderChangesState = {
  isActive: false,
  settings: undefined,
  config: undefined,
  pendingOrderChanges: {},
  txns: UNAVAILABLE_TXNS,
  mutatePendingOrderChanges: () => undefined,
};

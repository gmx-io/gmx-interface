import { _debugGmsolOrderChanges } from "./_debug";
import type { GmsolOrderChangesSource, GmsolOrderChangesState, GmsolOrderChangeTxns } from "./types";

/**
 * Off until the gmsol SDK builds the PROT-341 instructions and devnet runs a store program with them (PROT-397).
 * Without a source the order changes stay as before PROT-341: no delay is read and cancels and edits go to
 * close_order_v2 and update_order_v2. The live source reads pending_change, pending_effective_at and the order's
 * OrderUpdate from gmx-api's Solana host, and the store amounts once for all wallets.
 */
export function getGmsolOrderChangesSource(): GmsolOrderChangesSource | undefined {
  return _debugGmsolOrderChanges?.getIsActive() ? _debugGmsolOrderChanges.source : undefined;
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

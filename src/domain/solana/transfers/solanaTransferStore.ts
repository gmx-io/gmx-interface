import { SOLANA_NETWORK_ID } from "config/chains";
import { Storage } from "lib/storage/Storage";

import type { SolanaTransferFailure, SolanaTransferRecord } from "./types";

// A submitted transfer outlives the modal and a page reload, so it stays tracked until it resolves.
type PersistedTransfer = {
  owner: string;
  signature: string;
  recipient: string;
  tokenAddress: string;
  tokenSymbol: string;
  tokenDecimals: number;
  // Raw token units as a string: JSON keeps no bigint.
  amount: string;
  lastValidBlockHeight: string;
  submittedAt: number;
};

const walletStoragePrefix = (owner: string) => `solana-pending-transfer:${SOLANA_NETWORK_ID}:${owner}:`;
const entryStorageKey = (owner: string, signature: string) => `${walletStoragePrefix(owner)}${signature}`;
const key = (owner: string) => `${SOLANA_NETWORK_ID}:${owner}`;

// One key per wallet + signature: saving or clearing one transfer never rewrites or erases another tab's transfer.
type PersistedEntry = { pending: PersistedTransfer | undefined };

const EMPTY_RECORDS: readonly SolanaTransferRecord[] = [];

function listStorageKeysWithPrefix(prefix: string): string[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const storageKey = localStorage.key(i);
      if (storageKey?.startsWith(prefix)) keys.push(storageKey);
    }
    return keys;
  } catch {
    return [];
  }
}

function removeStorageKey(storageKey: string) {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(storageKey);
    }
  } catch {
    // Ignore storage errors (e.g. restricted browser storage).
  }
}

export class SolanaTransferStore {
  pendingByOwner = new Map<string, Map<string, SolanaTransferRecord>>();
  pendingSnapshots = new Map<string, readonly SolanaTransferRecord[]>();
  awaitingByOwner = new Map<string, SolanaTransferRecord>();
  lastResolvedByOwner = new Map<string, SolanaTransferRecord>();
  hydratedOwners = new Set<string>();
  listeners = new Set<() => void>();

  readPersistedEntry(owner: string, signature: string): PersistedTransfer | undefined {
    return new Storage<PersistedEntry>(entryStorageKey(owner, signature)).get("pending");
  }

  writePersistedEntry(owner: string, record: SolanaTransferRecord) {
    if (!record.signature) return;
    new Storage<PersistedEntry>(entryStorageKey(owner, record.signature)).set("pending", toPersisted(record));
  }

  deletePersistedEntry(owner: string, signature: string) {
    removeStorageKey(entryStorageKey(owner, signature));
  }

  readPersistedList(owner: string): PersistedTransfer[] {
    const entries: PersistedTransfer[] = [];
    for (const storageKey of listStorageKeysWithPrefix(walletStoragePrefix(owner))) {
      const entry = new Storage<PersistedEntry>(storageKey).get("pending");
      if (entry) entries.push(entry);
    }
    return entries.sort((a, b) => a.submittedAt - b.submittedAt || a.signature.localeCompare(b.signature));
  }

  rebuildPendingSnapshot(id: string) {
    const pendingMap = this.pendingByOwner.get(id);
    if (!pendingMap || pendingMap.size === 0) {
      this.pendingSnapshots.delete(id);
      return;
    }
    this.pendingSnapshots.set(id, Array.from(pendingMap.values()));
  }

  ensureHydrated(owner: string) {
    const id = key(owner);
    if (this.hydratedOwners.has(id)) return;
    this.hydratedOwners.add(id);
    const persisted = this.readPersistedList(owner);
    if (persisted.length === 0) return;
    const pendingMap = new Map<string, SolanaTransferRecord>();
    for (const item of persisted) {
      pendingMap.set(item.signature, toRecord(item));
    }
    this.pendingByOwner.set(id, pendingMap);
    this.rebuildPendingSnapshot(id);
  }

  reconcilePendingFromPersisted(id: string, persisted: PersistedTransfer[]) {
    this.hydratedOwners.add(id);
    const existing = this.pendingByOwner.get(id);
    let changed = false;

    const next = new Map<string, SolanaTransferRecord>();
    for (const item of persisted) {
      const current = existing?.get(item.signature);
      if (current) {
        next.set(item.signature, current);
      } else {
        next.set(item.signature, toRecord(item));
        changed = true;
      }
    }
    if (existing && existing.size !== next.size) {
      changed = true;
    }

    if (next.size === 0) {
      this.pendingByOwner.delete(id);
    } else {
      this.pendingByOwner.set(id, next);
    }
    return { pendingMap: next, changed };
  }

  getPendingRecords(owner: string): readonly SolanaTransferRecord[] {
    const id = key(owner);
    this.ensureHydrated(owner);
    return this.pendingSnapshots.get(id) ?? EMPTY_RECORDS;
  }

  get(owner: string) {
    const id = key(owner);
    const awaiting = this.awaitingByOwner.get(id);
    if (awaiting) return awaiting;
    const pending = this.getPendingRecords(owner);
    if (pending.length > 0) return pending[pending.length - 1];
    return this.lastResolvedByOwner.get(id);
  }

  getBySignature(owner: string, signature: string) {
    const id = key(owner);
    this.ensureHydrated(owner);
    const pending = this.pendingByOwner.get(id)?.get(signature);
    if (pending) return pending;
    const resolved = this.lastResolvedByOwner.get(id);
    return resolved?.signature === signature ? resolved : undefined;
  }

  getPendingList(owner: string): readonly SolanaTransferRecord[] {
    // Another tab may have started or settled this wallet's transfer after this tab loaded, so read the keys as they are now.
    const id = key(owner);
    const persisted = this.readPersistedList(owner);
    const { changed } = this.reconcilePendingFromPersisted(id, persisted);
    if (changed) {
      this.rebuildPendingSnapshot(id);
      this.emit();
    }
    return this.pendingSnapshots.get(id) ?? EMPTY_RECORDS;
  }

  getPending(owner: string) {
    const pending = this.getPendingList(owner);
    return pending[pending.length - 1];
  }

  begin(
    owner: string,
    details: Pick<SolanaTransferRecord, "recipient" | "tokenAddress" | "tokenSymbol" | "tokenDecimals" | "amount">
  ) {
    this.awaitingByOwner.set(key(owner), {
      ...details,
      owner,
      status: "awaiting-signature",
      signature: undefined,
      lastValidBlockHeight: 0n,
      submittedAt: Date.now(),
      isDelayed: false,
    });
    this.emit();
  }

  submitted(owner: string, record: SolanaTransferRecord) {
    if (!record.signature) return;
    const id = key(owner);
    this.awaitingByOwner.delete(id);
    // Write only this signature's key so overlapping writes from another tab can never clobber each other.
    this.writePersistedEntry(owner, record);
    const { pendingMap } = this.reconcilePendingFromPersisted(id, this.readPersistedList(owner));
    pendingMap.set(record.signature, record);
    this.pendingByOwner.set(id, pendingMap);
    this.rebuildPendingSnapshot(id);
    this.emit();
  }

  /**
   * Settles the transfer the caller polled. Removes only that signature's own storage key,
   * so any other concurrent pending transfer for the same wallet stays untouched.
   */
  resolveSubmitted(
    owner: string,
    signature: string,
    update: { status: "confirmed" | "failed" | "expired"; failure?: SolanaTransferFailure }
  ) {
    const id = key(owner);
    const persistedEntry = this.readPersistedEntry(owner, signature);

    if (!persistedEntry) {
      const { changed } = this.reconcilePendingFromPersisted(id, this.readPersistedList(owner));
      if (changed) {
        this.rebuildPendingSnapshot(id);
        this.emit();
      }
      return undefined;
    }

    const existing = this.pendingByOwner.get(id)?.get(signature) ?? toRecord(persistedEntry);
    const resolved: SolanaTransferRecord = {
      ...existing,
      status: update.status,
      failure: update.failure,
      isDelayed: false,
    };
    this.deletePersistedEntry(owner, signature);
    this.reconcilePendingFromPersisted(id, this.readPersistedList(owner));
    this.lastResolvedByOwner.set(id, resolved);
    this.rebuildPendingSnapshot(id);
    this.emit();
    return resolved;
  }

  resolve(owner: string, update: { status: "confirmed" | "failed" | "expired" }) {
    const id = key(owner);
    const awaiting = this.awaitingByOwner.get(id);
    if (!awaiting) return;
    this.awaitingByOwner.delete(id);
    this.lastResolvedByOwner.set(id, { ...awaiting, status: update.status, isDelayed: false });
    this.emit();
  }

  markDelayed(owner: string, signature: string) {
    const id = key(owner);
    this.ensureHydrated(owner);
    const pendingMap = this.pendingByOwner.get(id);
    const record = pendingMap?.get(signature);
    if (!record || record.status !== "submitted" || record.isDelayed) return;
    pendingMap!.set(signature, { ...record, isDelayed: true });
    this.rebuildPendingSnapshot(id);
    this.emit();
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit() {
    for (const listener of this.listeners) listener();
  }
}

export const solanaTransferStore = new SolanaTransferStore();

// A stable reference, so useSyncExternalStore subscribes once instead of on every render.
export function subscribeSolanaTransfers(listener: () => void) {
  return solanaTransferStore.subscribe(listener);
}

function toPersisted(record: SolanaTransferRecord): PersistedTransfer {
  return {
    owner: record.owner,
    signature: record.signature!,
    recipient: record.recipient,
    tokenAddress: record.tokenAddress,
    tokenSymbol: record.tokenSymbol,
    tokenDecimals: record.tokenDecimals,
    amount: record.amount.toString(),
    lastValidBlockHeight: record.lastValidBlockHeight.toString(),
    submittedAt: record.submittedAt,
  };
}

function toRecord(transfer: PersistedTransfer): SolanaTransferRecord {
  return {
    owner: transfer.owner,
    status: "submitted",
    signature: transfer.signature,
    recipient: transfer.recipient,
    tokenAddress: transfer.tokenAddress,
    tokenSymbol: transfer.tokenSymbol,
    tokenDecimals: transfer.tokenDecimals,
    amount: BigInt(transfer.amount),
    lastValidBlockHeight: BigInt(transfer.lastValidBlockHeight),
    submittedAt: transfer.submittedAt,
    isDelayed: false,
  };
}

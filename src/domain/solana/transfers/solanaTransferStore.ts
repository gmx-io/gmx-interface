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

const storageKey = (owner: string) => `solana-pending-transfer:${SOLANA_NETWORK_ID}:${owner}`;
const key = (owner: string) => `${SOLANA_NETWORK_ID}:${owner}`;

// One key per wallet: a tab saving one wallet's transfer must never rewrite another wallet's checkpoint.
type PersistedState = { pending: PersistedTransfer | undefined };

export class SolanaTransferStore {
  records = new Map<string, SolanaTransferRecord>();
  listeners = new Set<() => void>();
  storages = new Map<string, Storage<PersistedState>>();

  // Created on first use, so importing the store reads nothing while Solana is off.
  storage(owner: string) {
    let storage = this.storages.get(owner);
    if (!storage) {
      storage = new Storage<PersistedState>(storageKey(owner));
      this.storages.set(owner, storage);
    }
    return storage;
  }

  get(owner: string) {
    const id = key(owner);
    const record = this.records.get(id);
    if (record) return record;
    const pending = this.storage(owner).get("pending");
    if (!pending) return undefined;
    const restored = toRecord(pending);
    this.records.set(id, restored);
    return restored;
  }

  getPending(owner: string) {
    // Another tab may have started this wallet's transfer after this tab loaded, so read the key as it is now.
    const persisted = new Storage<PersistedState>(storageKey(owner)).get("pending");
    const record = this.get(owner);
    if (persisted && record?.signature !== persisted.signature) {
      const adopted = toRecord(persisted);
      this.records.set(key(owner), adopted);
      this.emit();
      return adopted;
    }
    if (!record?.signature) return undefined;
    return record.status === "submitted" ? record : undefined;
  }

  begin(
    owner: string,
    details: Pick<SolanaTransferRecord, "recipient" | "tokenAddress" | "tokenSymbol" | "tokenDecimals" | "amount">
  ) {
    this.records.set(key(owner), {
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
    this.records.set(key(owner), record);
    this.persist(owner, record);
    this.emit();
  }

  /**
   * Settles the transfer the caller polled. A status read can return after the wallet started the next
   * transfer, so a record carrying another signature is left untouched.
   */
  resolveSubmitted(
    owner: string,
    signature: string,
    update: { status: "confirmed" | "failed" | "expired"; failure?: SolanaTransferFailure }
  ) {
    const record = this.get(owner);
    if (!record || record.signature !== signature) return undefined;
    const resolved = { ...record, status: update.status, failure: update.failure, isDelayed: false };
    this.records.set(key(owner), resolved);
    this.persist(owner, undefined);
    this.emit();
    return resolved;
  }

  resolve(owner: string, update: { status: "confirmed" | "failed" | "expired" }) {
    const record = this.get(owner);
    if (!record) return;
    this.records.set(key(owner), { ...record, status: update.status, isDelayed: false });
    this.persist(owner, undefined);
    this.emit();
  }

  markDelayed(owner: string, signature: string) {
    const record = this.get(owner);
    if (!record || record.signature !== signature || record.status !== "submitted") return;
    this.records.set(key(owner), { ...record, isDelayed: true });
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

  persist(owner: string, record: SolanaTransferRecord | undefined) {
    this.storage(owner).set(
      "pending",
      record && record.signature
        ? {
            owner: record.owner,
            signature: record.signature,
            recipient: record.recipient,
            tokenAddress: record.tokenAddress,
            tokenSymbol: record.tokenSymbol,
            tokenDecimals: record.tokenDecimals,
            amount: record.amount.toString(),
            lastValidBlockHeight: record.lastValidBlockHeight.toString(),
            submittedAt: record.submittedAt,
          }
        : undefined
    );
  }
}

export const solanaTransferStore = new SolanaTransferStore();

// A stable reference, so useSyncExternalStore subscribes once instead of on every render.
export function subscribeSolanaTransfers(listener: () => void) {
  return solanaTransferStore.subscribe(listener);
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

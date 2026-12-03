import { SOLANA_NETWORK_ID } from "config/chains";
import { Storage } from "lib/storage/Storage";

import type { SolanaTransferRecord } from "./types";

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

const storageKey = "solana-pending-transfers";
const key = (owner: string) => `${SOLANA_NETWORK_ID}:${owner}`;

export class SolanaTransferStore {
  private records: Map<string, SolanaTransferRecord> | undefined;
  private listeners = new Set<() => void>();
  private storage: Storage<Record<string, PersistedTransfer | undefined>> | undefined;

  // Loaded on first use, so importing the store reads nothing while Solana is off.
  load() {
    if (!this.records || !this.storage) {
      this.storage = new Storage<Record<string, PersistedTransfer | undefined>>(storageKey);
      this.records = new Map();
      for (const transfer of Object.values(this.storage.getState())) {
        if (transfer) this.records.set(key(transfer.owner), toRecord(transfer));
      }
    }
    return { records: this.records, storage: this.storage };
  }

  get(owner: string) {
    return this.load().records.get(key(owner));
  }

  getPending(owner: string) {
    const record = this.get(owner);
    if (!record?.signature) return undefined;
    return record.status === "submitted" ? record : undefined;
  }

  begin(
    owner: string,
    details: Pick<SolanaTransferRecord, "recipient" | "tokenAddress" | "tokenSymbol" | "tokenDecimals" | "amount">
  ) {
    this.load().records.set(key(owner), {
      ...details,
      owner,
      status: "awaiting-signature",
      signature: undefined,
      lastValidBlockHeight: 0n,
      submittedAt: Date.now(),
      isDelayed: false,
      error: undefined,
    });
    this.emit();
  }

  submitted(owner: string, record: SolanaTransferRecord) {
    this.load().records.set(key(owner), record);
    this.persist(owner, record);
    this.emit();
  }

  resolve(owner: string, update: { status: "confirmed" | "failed" | "expired"; error?: string }) {
    const record = this.get(owner);
    if (!record) return;
    this.load().records.set(key(owner), { ...record, status: update.status, error: update.error, isDelayed: false });
    this.persist(owner, undefined);
    this.emit();
  }

  markDelayed(owner: string) {
    const record = this.get(owner);
    if (!record || record.status !== "submitted") return;
    this.load().records.set(key(owner), { ...record, isDelayed: true });
    this.emit();
  }

  dismiss(owner: string) {
    this.load().records.delete(key(owner));
    this.persist(owner, undefined);
    this.emit();
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private emit() {
    for (const listener of this.listeners) listener();
  }

  private persist(owner: string, record: SolanaTransferRecord | undefined) {
    this.load().storage.set(
      key(owner),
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
    error: undefined,
  };
}

export const solanaTransferStore = new SolanaTransferStore();

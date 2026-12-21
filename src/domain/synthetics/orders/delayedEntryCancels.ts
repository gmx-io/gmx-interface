import { DELAYED_ENTRY_CANCELS_LOCAL_STORAGE_KEY } from "config/localStorage";
import { Storage } from "lib/storage/Storage";
import type { ContractsChainId } from "sdk/configs/chains";

import type { PositionSlot } from "./orphanedTriggerOrders";

// A delayed entry cancel leaves its TP/SL open: they are offered for cancel once the entry is gone, which can be
// after a reload, so the request is kept here
export type DelayedEntryCancel = PositionSlot & { entryOrderKey: string; triggerOrderKeys: string[] };

// a fresh Storage re-reads localStorage, so another tab's records are seen
const createStorage = () =>
  new Storage<Record<string, DelayedEntryCancel[] | undefined>>(DELAYED_ENTRY_CANCELS_LOCAL_STORAGE_KEY);
const getStorageKey = (chainId: ContractsChainId, account: string) => `${chainId}:${account}`;

export function getDelayedEntryCancels(chainId: ContractsChainId, account: string): DelayedEntryCancel[] {
  return createStorage().get(getStorageKey(chainId, account)) ?? [];
}

export function addDelayedEntryCancels(chainId: ContractsChainId, records: DelayedEntryCancel[]) {
  for (const record of records) {
    const storage = createStorage();
    const key = getStorageKey(chainId, record.account);
    const others = (storage.get(key) ?? []).filter((stored) => stored.entryOrderKey !== record.entryOrderKey);
    storage.set(key, [...others, record]);
  }
}

export function removeDelayedEntryCancel(chainId: ContractsChainId, account: string, entryOrderKey: string) {
  const storage = createStorage();
  const key = getStorageKey(chainId, account);
  const records = (storage.get(key) ?? []).filter((stored) => stored.entryOrderKey !== entryOrderKey);
  storage.set(key, records.length > 0 ? records : undefined);
}

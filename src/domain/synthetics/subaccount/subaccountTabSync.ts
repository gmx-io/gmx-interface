import { SOURCE_CHAIN_IDS } from "config/chains";
import { getLegacySubaccountConfigKey, getSubaccountApprovalKey, getSubaccountConfigKey } from "config/localStorage";
import { runExclusiveAcrossTabs } from "lib/runExclusiveAcrossTabs";

const STORAGE_CHANNEL_NAME = "gmx-subaccount-storage";

type SubaccountStorageMessage = {
  chainId: number;
  account: string;
};

export async function withSubaccountTabLock<T>(chainId: number, account: string, fn: () => Promise<T>): Promise<T> {
  return runExclusiveAcrossTabs(`gmx-subaccount:${chainId}:${account}`, fn);
}

function openStorageChannel() {
  try {
    return typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel(STORAGE_CHANNEL_NAME);
  } catch {
    // Firefox refuses it when site storage is blocked. The tabs share nothing then.
    return undefined;
  }
}

export function notifySubaccountStorageChanged(chainId: number, account: string): void {
  const channel = openStorageChannel();
  channel?.postMessage({ chainId, account } satisfies SubaccountStorageMessage);
  channel?.close();
}

export function subscribeSubaccountStorageChanges(chainId: number, account: string, onChange: () => void): () => void {
  const storageKeys = [
    getSubaccountConfigKey(chainId, account),
    getLegacySubaccountConfigKey(chainId, account),
    ...[undefined, ...SOURCE_CHAIN_IDS].map((srcChainId) => getSubaccountApprovalKey(chainId, account, srcChainId)),
  ].map((key) => JSON.stringify(key));

  // the channel message can come before this tab sees the new localStorage value, this event comes after
  const handleStorage = (event: StorageEvent) => {
    if (event.key && storageKeys.includes(event.key)) {
      onChange();
    }
  };

  window.addEventListener("storage", handleStorage);

  const unsubscribeStorage = () => window.removeEventListener("storage", handleStorage);
  const channel = openStorageChannel();

  if (!channel) {
    return unsubscribeStorage;
  }

  channel.onmessage = (event: MessageEvent<SubaccountStorageMessage>) => {
    if (event.data?.chainId === chainId && event.data?.account === account) {
      onChange();
    }
  };

  return () => {
    unsubscribeStorage();
    channel.close();
  };
}

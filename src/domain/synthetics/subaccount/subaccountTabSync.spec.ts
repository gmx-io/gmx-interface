import { describe, expect, it, vi } from "vitest";

import { getSubaccountApprovalKey } from "config/localStorage";

import { subscribeSubaccountStorageChanges } from "./subaccountTabSync";

const CHAIN_ID = 42161;
const ACCOUNT = "0x1234567890123456789012345678901234567890";
const OTHER_ACCOUNT = "0xaAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa";

function emitStorageEvent(chainId: number, account: string) {
  window.dispatchEvent(
    new StorageEvent("storage", { key: JSON.stringify(getSubaccountApprovalKey(chainId, account, undefined)) })
  );
}

describe("subscribeSubaccountStorageChanges", () => {
  it("reports a change of another tab once localStorage has it TRD-354", () => {
    const onChange = vi.fn();
    const unsubscribe = subscribeSubaccountStorageChanges(CHAIN_ID, ACCOUNT, onChange);

    emitStorageEvent(CHAIN_ID, OTHER_ACCOUNT);
    emitStorageEvent(1, ACCOUNT);
    expect(onChange).not.toHaveBeenCalled();

    emitStorageEvent(CHAIN_ID, ACCOUNT);
    expect(onChange).toHaveBeenCalledTimes(1);

    unsubscribe();
    emitStorageEvent(CHAIN_ID, ACCOUNT);
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

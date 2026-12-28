import { describe, expect, it, vi } from "vitest";

import { SOURCE_BASE_MAINNET } from "config/chains";
import { getSubaccountApprovalKey, getSubaccountConfigKey, getTokenPermitsKey } from "config/localStorage";

import { subscribeSubaccountStorageChanges } from "./subaccountTabSync";

const CHAIN_ID = 42161;
const ACCOUNT = "0x1234567890123456789012345678901234567890";
const OTHER_ACCOUNT = "0xaAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa";

function emitStorageEvent(key: unknown) {
  window.dispatchEvent(new StorageEvent("storage", { key: JSON.stringify(key) }));
}

describe("subscribeSubaccountStorageChanges", () => {
  it("reports a change of another tab once localStorage has it TRD-354", () => {
    const onChange = vi.fn();
    const unsubscribe = subscribeSubaccountStorageChanges(CHAIN_ID, ACCOUNT, onChange);

    emitStorageEvent(getSubaccountApprovalKey(CHAIN_ID, OTHER_ACCOUNT, undefined));
    emitStorageEvent(getSubaccountApprovalKey(1, ACCOUNT, undefined));
    emitStorageEvent(getTokenPermitsKey(CHAIN_ID, ACCOUNT));
    expect(onChange).not.toHaveBeenCalled();

    emitStorageEvent(getSubaccountApprovalKey(CHAIN_ID, ACCOUNT, undefined));
    emitStorageEvent(getSubaccountApprovalKey(CHAIN_ID, ACCOUNT, SOURCE_BASE_MAINNET));
    emitStorageEvent(getSubaccountConfigKey(CHAIN_ID, ACCOUNT));
    expect(onChange).toHaveBeenCalledTimes(3);

    unsubscribe();
    emitStorageEvent(getSubaccountConfigKey(CHAIN_ID, ACCOUNT));
    expect(onChange).toHaveBeenCalledTimes(3);
  });
});

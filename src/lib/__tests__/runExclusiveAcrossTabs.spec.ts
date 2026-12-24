import { afterEach, expect, it, vi } from "vitest";

import {
  subscribeSubaccountStorageChanges,
  withSubaccountTabLock,
} from "domain/synthetics/subaccount/subaccountTabSync";

afterEach(() => vi.unstubAllGlobals());

it("runs a One-Click change once, also when it fails or the browser refuses the lock", async () => {
  const request = vi.fn((_: string, callback: () => Promise<unknown>) => callback());
  vi.stubGlobal("navigator", { locks: { request } });
  const change = vi.fn().mockRejectedValueOnce(new Error("Rejected")).mockResolvedValue("saved");

  await expect(withSubaccountTabLock(42161, "0x1", change)).rejects.toThrow("Rejected");
  expect(change).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith("gmx-subaccount:42161:0x1", expect.any(Function));

  request.mockRejectedValue(new DOMException("The request was denied.", "SecurityError"));
  await expect(withSubaccountTabLock(42161, "0x1", change)).resolves.toBe("saved");
  expect(change).toHaveBeenCalledTimes(2);
});

it("skips the sync of tabs when the browser refuses a channel", () => {
  vi.stubGlobal("BroadcastChannel", function () {
    throw new DOMException("The operation is insecure.", "SecurityError");
  });

  expect(subscribeSubaccountStorageChanges(42161, "0x1", vi.fn())).toEqual(expect.any(Function));
});

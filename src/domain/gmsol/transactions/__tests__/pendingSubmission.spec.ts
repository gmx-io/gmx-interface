import { afterEach, describe, expect, it } from "vitest";

import { SOLANA_NETWORK_ID } from "config/chains";
import { GMSOL_LOCKLESS_BATCHES_LOCAL_STORAGE_KEY } from "config/localStorage";
import { isGmsolBatchActive, withGmsolActiveBatch } from "domain/gmsol/transactions/pendingSubmission";

import { createFakeLockManager } from "./fakeWebLocks";

const owner = "Owner111111111111111111111111111111111111111";
const browserLocks = navigator.locks;

function setLocks(value: unknown) {
  Object.defineProperty(navigator, "locks", { configurable: true, value });
}

describe("isGmsolBatchActive", () => {
  afterEach(() => {
    setLocks(browserLocks);
    localStorage.removeItem(GMSOL_LOCKLESS_BATCHES_LOCAL_STORAGE_KEY);
  });

  it.each([
    { name: "a free Web Lock", locks: "free", lockless: false, expected: false },
    { name: "a free Web Lock while a lockless sender left its marker but does not answer", locks: "free", lockless: true, expected: "unknown" },
    { name: "no Web Locks and no answer on the channel", locks: "none", lockless: false, expected: "unknown" },
    { name: "a rejected lock probe", locks: "rejected", lockless: false, expected: "unknown" },
  ] as const)("reads $name as $expected TRD-448", async ({ locks, lockless, expected }) => {
    setLocks(
      locks === "free"
        ? createFakeLockManager()
        : locks === "rejected"
          ? { request: () => Promise.reject(new Error("SecurityError")) }
          : undefined
    );
    if (lockless) {
      localStorage.setItem(
        GMSOL_LOCKLESS_BATCHES_LOCAL_STORAGE_KEY,
        JSON.stringify({ [`${SOLANA_NETWORK_ID}:${owner}`]: Date.now() + 60_000 })
      );
    }
    expect(await isGmsolBatchActive(owner)).toBe(expected);
  });

  it("marks a sender whose lock request fails, so a lock probe in another tab does not read it as idle TRD-448", async () => {
    setLocks({ request: () => Promise.reject(new Error("SecurityError")) });
    await withGmsolActiveBatch(owner, () => true, async ({ acquire }) => {
      await acquire();
      const marker = JSON.parse(localStorage.getItem(GMSOL_LOCKLESS_BATCHES_LOCAL_STORAGE_KEY) ?? "{}");
      expect(marker[`${SOLANA_NETWORK_ID}:${owner}`]).toBeGreaterThan(Date.now());
    });
    expect(JSON.parse(localStorage.getItem(GMSOL_LOCKLESS_BATCHES_LOCAL_STORAGE_KEY) ?? "{}")).toEqual({});
  });
});

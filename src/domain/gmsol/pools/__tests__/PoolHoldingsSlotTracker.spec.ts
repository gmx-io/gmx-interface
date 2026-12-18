import { afterEach, expect, it, vi } from "vitest";

import { PoolHoldingsSlotTracker } from "../PoolHoldingsSlotTracker";

const snapshot = (minSlot: bigint, maxSlot = minSlot) => ({ tokens: {}, minSlot, maxSlot });
afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

it("retains owner/RPC slot floors across reloads, races and storage failure TRD-116", async () => {
  const tracker = new PoolHoldingsSlotTracker();
  const accepted = await tracker.read("owner", "rpc-a", async () => snapshot(100n, 110n));
  expect(tracker.isCurrent("owner", "rpc-a", accepted)).toBe(true);
  await expect(
    tracker.read("owner", "rpc-a", async (floor) => {
      expect(floor).toBe(110n);
      return snapshot(105n, 115n);
    })
  ).rejects.toThrow("required slot");
  expect(tracker.isCurrent("owner", "rpc-a", accepted)).toBe(false);
  for (const [owner, rpc] of [
    ["other", "rpc-a"],
    ["owner", "rpc-b"],
  ]) {
    expect(
      await tracker.read(owner, rpc, async (floor) => {
        expect(floor).toBe(0n);
        return snapshot(1n);
      })
    ).toEqual(snapshot(1n));
  }
  tracker.requireSlot("owner", 200n, "rpc-a");
  const restored = new PoolHoldingsSlotTracker();
  expect(
    await restored.read("owner", "rpc-a", async (floor) => {
      expect(floor).toBe(200n);
      return snapshot(200n);
    })
  ).toEqual(snapshot(200n));
  const reading = restored.read("owner", "rpc-a", async () => {
    restored.requireSlot("owner", 300n, "rpc-a");
    return snapshot(250n);
  });
  await expect(reading).rejects.toThrow("required slot");
  const write = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
    throw new Error("Storage unavailable");
  });
  expect(() => restored.requireSlot("owner", 400n, "rpc-a")).toThrow("Storage unavailable");
  write.mockRestore();
  await expect(
    restored.read("owner", "rpc-a", async (floor) => {
      expect(floor).toBe(400n);
      return snapshot(399n);
    })
  ).rejects.toThrow("required slot");
  expect(await restored.read("owner", "rpc-a", async () => snapshot(400n))).toEqual(snapshot(400n));
});

it("keeps execution floors independent of ordinary polling across reloads TRD-116", async () => {
  const tracker = new PoolHoldingsSlotTracker();
  tracker.requireSlot("owner", 200n, "rpc-a");
  await tracker.read("owner", "rpc-a", async () => snapshot(500n));
  expect(tracker.getRequiredSlot("owner", "rpc-a")).toBe(200n);
  const restored = new PoolHoldingsSlotTracker();
  expect(restored.getRequiredSlot("owner", "rpc-a")).toBe(200n);
  await expect(restored.read("owner", "rpc-a", async () => snapshot(499n))).rejects.toThrow("required slot");
  expect(restored.getRequiredSlot("owner", "rpc-a")).toBe(200n);
  expect(restored.getRequiredSlot("other", "rpc-a")).toBe(0n);
  expect(restored.getRequiredSlot("owner", "rpc-b")).toBe(0n);
});

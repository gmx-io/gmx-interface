import { expect, it } from "vitest";

import { SolanaAccountSnapshotTracker } from "../accountSnapshot";
import type { SolanaAccountReadOptions } from "../rpc";

it("rejects rollback and late pre-execution results across independent read scopes TRD-116", async () => {
  const tracker = new SolanaAccountSnapshotTracker();
  let floor = 100n;
  const read = (slot: bigint, key = "owner-a:rpc-a:valuation") =>
    tracker.read({
      key,
      getMinimumSlot: () => floor,
      read: async (options) => {
        options.onContext?.({ minSlot: slot, maxSlot: slot });
        return slot;
      },
    });
  const current = await read(200n);
  await expect(read(199n)).rejects.toThrow(/required slot/);
  expect(tracker.isCurrent("owner-a:rpc-a:valuation", current, floor)).toBe(true);
  let finish!: () => void;
  const late = tracker.read({
    key: "owner-a:rpc-a:valuation",
    getMinimumSlot: () => floor,
    read: async (options: SolanaAccountReadOptions) => {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      options.onContext?.({ minSlot: 250n, maxSlot: 250n });
      return 250n;
    },
  });
  floor = 300n;
  finish();
  await expect(late).rejects.toThrow(/required slot/);
  expect(tracker.isCurrent("owner-a:rpc-a:valuation", current, floor)).toBe(false);
  for (const scope of ["owner-b:rpc-a:valuation", "owner-a:rpc-b:valuation", "owner-a:rpc-a:payment"]) {
    floor = 0n;
    expect((await read(1n, scope)).data).toBe(1n);
  }
  floor = 300n;
  expect(tracker.isCurrent("owner-a:rpc-a:valuation", await read(301n), floor)).toBe(true);
});

import { describe, expect, it } from "vitest";

import { getCreatedOrderActions } from "domain/gmsol/orderTracking/getCreatedOrderActions";
import { readOrderLifecycle, type OrderLifecycleReader } from "domain/gmsol/orderTracking/readOrderLifecycle";

import fixtures from "./__fixtures__/order-event-fixtures.json";
import {
  mutateFixtureEvent,
  readFixtureOrderCreation,
  readFixtureReceipt,
  type FixtureReceipt,
} from "./orderEventFixtures";

function action(index = 0) {
  return getCreatedOrderActions(readFixtureOrderCreation(index))[0];
}

function reader(indices: readonly number[]): OrderLifecycleReader {
  return {
    getSignatures: async () =>
      indices.map((index) => ({
        signature: fixtures.cases[index].report.signature,
        slot: BigInt(fixtures.cases[index].report.receipt.slot),
        err: null,
      })),
    getTransaction: async (signature) =>
      readFixtureReceipt(fixtures.cases.findIndex((c) => c.report.signature === signature)),
    getBlockSignatures: async () => undefined,
  };
}

const failedSignatures = Array.from({ length: 100 }, (_, i) => ({
  signature: `failed-${i}`,
  slot: 999999999n,
  err: { InstructionError: [0, "Custom"] },
}));

describe("readOrderLifecycle", () => {
  it("matches real creation identities and outcomes without equating confirmation with execution", async () => {
    for (const [indices, expected, creation] of [
      [[1, 0], "executed", 0],
      [[3, 2], "cancelled", 2],
      [[0], "unresolved", 0],
    ] as const) {
      const result = await readOrderLifecycle({
        action: action(creation),
        reader: reader(indices),
        signal: new AbortController().signal,
      });
      expect(result.execution).toBe(expected);
      expect(result.submission).toBe("submitted");
    }
  });

  it("keeps missing, failed, unavailable and unanchored observations unresolved", async () => {
    const variants: ((r: OrderLifecycleReader) => void)[] = [
      (r) => {
        r.getSignatures = reader([1]).getSignatures;
      },
      (r) => {
        r.getTransaction = async () => null;
      },
      (r) => {
        r.getTransaction = async () => {
          throw new Error("RPC unavailable");
        };
      },
      (r) => {
        const source = r.getTransaction;
        r.getTransaction = async (signature, signal) => {
          const tx = (await source(signature, signal)) as FixtureReceipt;
          if (signature === fixtures.cases[1].report.signature) {
            return { ...tx, meta: { ...tx.meta, err: { InstructionError: [0, "Custom"] } } };
          }
          return tx;
        };
      },
    ];
    for (const change of variants) {
      const source = reader([1, 0]);
      change(source);
      const result = await readOrderLifecycle({
        action: action(),
        reader: source,
        signal: new AbortController().signal,
      });
      expect(result.execution).toBe("unresolved");
    }
  });

  it("orders same-slot observations from block signatures even when RPC address history puts creation first", async () => {
    const source = reader([0, 1]);
    const original = source.getTransaction;
    const slot = BigInt(fixtures.cases[0].report.receipt.slot);
    source.getSignatures = async () =>
      [0, 1].map((i) => ({ signature: fixtures.cases[i].report.signature, slot, err: null }));
    source.getTransaction = async (signature, signal) => {
      const tx = (await original(signature, signal)) as FixtureReceipt;
      tx.slot = slot;
      // Move the historical execute observation to the creation slot, including its event slot field.
      if (signature === fixtures.cases[1].report.signature) {
        for (const event of fixtures.cases[1].expectedEvents) {
          mutateFixtureEvent({
            receipt: tx,
            event,
            mutate(bytes) {
              const offset = event.name === "TradeEvent" ? 16 + 8 + 8 + 32 * 7 + 8 : 16 + 8 + 8;
              new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).setBigUint64(offset, slot, true);
              return bytes;
            },
          });
        }
      }
      return tx;
    };
    source.getBlockSignatures = async () => [fixtures.cases[0].report.signature, fixtures.cases[1].report.signature];
    expect(
      (await readOrderLifecycle({ action: action(), reader: source, signal: new AbortController().signal })).execution
    ).toBe("executed");
    source.getBlockSignatures = async () => undefined;
    expect(
      (await readOrderLifecycle({ action: action(), reader: source, signal: new AbortController().signal })).execution
    ).toBe("unresolved");
  });

  it("paginates past failed keeper signatures to the creation anchor", async () => {
    const source = reader([1, 0]);
    const getSignatures = source.getSignatures;
    source.getSignatures = async (params) => (params.before ? getSignatures(params) : failedSignatures);
    const result = await readOrderLifecycle({ action: action(), reader: source, signal: new AbortController().signal });
    expect(result.execution).toBe("executed");
  });

  it("stops after 500 signatures when the creation anchor is missing", async () => {
    const source = reader([1, 0]);
    let signaturesRead = 0;
    source.getSignatures = async () =>
      failedSignatures.map((item) => ({ ...item, signature: `${signaturesRead++}:${item.signature}` }));
    const missing = await readOrderLifecycle({
      action: action(),
      reader: source,
      signal: new AbortController().signal,
    });
    expect(missing.execution).toBe("unresolved");
    expect(signaturesRead).toBe(500);
  });

  it("rejects a read aborted before pagination starts", async () => {
    const source = reader([1, 0]);
    const controller = new AbortController();
    controller.abort();
    await expect(readOrderLifecycle({ action: action(), reader: source, signal: controller.signal })).rejects.toThrow();
  });
});

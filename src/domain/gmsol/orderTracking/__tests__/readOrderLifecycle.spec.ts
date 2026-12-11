import { describe, expect, it, vi } from "vitest";

import { getCreatedOrderActions } from "domain/gmsol/orderTracking/getCreatedOrderActions";
import {
  readOrderLifecycle,
  type ConfirmedOrderEvidence,
  type OrderLifecycleReader,
} from "domain/gmsol/orderTracking/readOrderLifecycle";

import fixtures from "./__fixtures__/order-event-fixtures.json";
import {
  mutateFixtureEvent,
  readFixtureOrderCreation,
  readFixtureReceipt,
  type FixtureReceipt,
} from "./orderEventFixtures";

function action(index = 0) {
  return getCreatedOrderActions(readFixtureOrderCreation(index)).orders[0];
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

  it("reads a stable creation once and retries a newly indexed execution until its receipt has evidence", async () => {
    const history = [0];
    const source = reader(history);
    const receipt = vi.spyOn(source, "getTransaction");
    const confirmedEvidence = new Map<string, ConfirmedOrderEvidence>();
    const params = { action: action(), reader: source, signal: new AbortController().signal, confirmedEvidence };
    for (let poll = 0; poll < 2; poll++) {
      expect(await readOrderLifecycle(params)).toMatchObject({ execution: "unresolved", closure: "pending" });
    }
    history.unshift(1);
    const execution = readFixtureReceipt(1);
    const incomplete = [
      null,
      { ...execution, slot: execution.slot + 1n },
      { ...execution, meta: null },
      { ...execution, meta: { ...execution.meta, innerInstructions: [] } },
    ];
    for (const partial of incomplete) {
      receipt.mockResolvedValueOnce(partial);
      expect((await readOrderLifecycle(params)).execution).toBe("unresolved");
    }
    expect(await readOrderLifecycle(params)).toMatchObject({
      execution: "executed",
      trade: { signature: execution.transaction.signatures[0] },
    });
    expect(receipt.mock.calls.map(([signature]) => signature)).toEqual([
      params.action.creationSignature,
      ...Array(incomplete.length + 1).fill(execution.transaction.signatures[0]),
    ]);
  });

  it("retries a multi-order receipt when only another order's event is indexed", async () => {
    const source = reader([1, 0]);
    const full = readFixtureReceipt(1);
    const removal = fixtures.cases[1].expectedEvents.find((event) => event.name === "OrderRemoved")!;
    const group = full.meta.innerInstructions.find(({ index }) => index === Number(removal.outerIndex))!;
    const otherRemoval = { ...group.instructions[removal.innerIndex] };
    group.instructions.unshift(otherRemoval);
    mutateFixtureEvent({
      receipt: full,
      event: { ...removal, innerIndex: 0 },
      mutate(bytes) {
        // OrderRemoved layout: event header, id, timestamp, slot, store, then the order address.
        bytes[16 + 8 * 3 + 32] ^= 1;
        return bytes;
      },
    });
    const partial = {
      ...full,
      meta: { ...full.meta, innerInstructions: [{ ...group, instructions: [otherRemoval] }] },
    };
    const reads = vi.spyOn(source, "getTransaction").mockResolvedValueOnce(partial);
    const confirmedEvidence = new Map<string, ConfirmedOrderEvidence>();
    const params = { action: action(), reader: source, signal: new AbortController().signal, confirmedEvidence };
    expect(await readOrderLifecycle(params)).toMatchObject({ execution: "unresolved", closure: "pending" });
    reads.mockResolvedValueOnce(full);
    expect(await readOrderLifecycle(params)).toMatchObject({
      execution: "executed",
      trade: { signature: full.transaction.signatures[0] },
    });
    expect(reads.mock.calls.map(([signature]) => signature)).toEqual([
      full.transaction.signatures[0],
      params.action.creationSignature,
      full.transaction.signatures[0],
    ]);
  });

  it("retries a decodable but incomplete Completed removal instead of permanently losing the fill", async () => {
    const source = reader([1, 0]);
    const partial = readFixtureReceipt(1);
    const trade = fixtures.cases[1].expectedEvents.find((event) => event.name === "TradeEvent")!;
    partial.meta.innerInstructions = partial.meta.innerInstructions.filter(
      (group) => group.index !== Number(trade.outerIndex)
    );
    vi.spyOn(source, "getTransaction").mockResolvedValueOnce(partial);
    const confirmedEvidence = new Map<string, ConfirmedOrderEvidence>();
    const params = { action: action(), reader: source, signal: new AbortController().signal, confirmedEvidence };
    expect(await readOrderLifecycle(params)).toMatchObject({
      execution: "unresolved",
      reason: "Completed position order missing trade",
    });
    expect((await readOrderLifecycle(params)).execution).toBe("executed");
  });

  it.each(["removed", "failed", "moved", "unanchored"] as const)(
    "discards previously decoded evidence when confirmed history is %s",
    async (change) => {
      const source = reader([1, 0]);
      const originalHistory = source.getSignatures;
      const receipt = vi.spyOn(source, "getTransaction");
      const confirmedEvidence = new Map<string, ConfirmedOrderEvidence>();
      const params = { action: action(), reader: source, signal: new AbortController().signal, confirmedEvidence };
      // The execution receipt arrives before the creation receipt. It cannot prove a fill on its own.
      receipt.mockResolvedValueOnce(readFixtureReceipt(1)).mockResolvedValueOnce(null);
      expect((await readOrderLifecycle(params)).execution).toBe("unresolved");
      source.getSignatures = async (args) => {
        const [execution, creation] = await originalHistory(args);
        if (change === "removed") return [creation];
        if (change === "unanchored") return [execution];
        if (change === "failed") return [{ ...execution, err: "failed" }, creation];
        return [{ ...execution, slot: execution.slot + 1n }, creation];
      };
      expect((await readOrderLifecycle(params)).execution).toBe("unresolved");
      source.getSignatures = originalHistory;
      receipt.mockResolvedValueOnce(null);
      expect((await readOrderLifecycle(params)).execution).toBe("unresolved");
      expect((await readOrderLifecycle(params)).execution).toBe("executed");
    }
  );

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
    const confirmedEvidence = new Map<string, ConfirmedOrderEvidence>();
    const params = { action: action(), reader: source, confirmedEvidence, signal: new AbortController().signal };
    expect((await readOrderLifecycle(params)).execution).toBe("executed");
    source.getBlockSignatures = async () => undefined;
    expect((await readOrderLifecycle(params)).execution).toBe("unresolved");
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

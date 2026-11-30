// @vitest-environment node
import { describe, expect, it } from "vitest";

import { decodeOrderEvents } from "domain/gmsol/orderTracking/decodeOrderEvents";
import layout from "domain/gmsol/orderTracking/orderEventLayout.json";

import contract from "./__fixtures__/event-contract.json";
import fixtures from "./__fixtures__/order-event-fixtures.json";
import {
  getFixtureEventInstruction,
  mutateFixtureEvent,
  readFixtureReceipt,
  type FixtureReceipt,
} from "./orderEventFixtures";

type FixtureRequest = { network: "solana-mainnet"; signature: string; slot: bigint; receipt: FixtureReceipt };

function input(index = 1): FixtureRequest {
  const receipt = readFixtureReceipt(index);
  return { network: "solana-mainnet", signature: fixtures.cases[index].report.signature, slot: receipt.slot, receipt };
}
const serializable = (value: unknown) =>
  JSON.parse(JSON.stringify(value, (_, item) => (typeof item === "bigint" ? item.toString() : item)));

function mutateEvent(mutate: (bytes: Uint8Array) => Uint8Array, name = "TradeEvent") {
  const index = name === "OrderUpdated" ? 0 : 1;
  const request = input(index);
  const event = fixtures.cases[index].expectedEvents.find((e) => e.name === name)!;
  mutateFixtureEvent({ receipt: request.receipt, event, mutate });
  return request;
}

describe("decodeOrderEvents", () => {
  it("decodes all fields of actual finalized v0 receipts including LUTs and preserves scope and location", () => {
    for (const [index, c] of fixtures.cases.entries()) {
      const request = input(index);
      const result = decodeOrderEvents(request);
      expect(result.status).toBe("decoded");
      if (result.status !== "decoded") throw new Error("Expected decoded receipt");
      expect(result.signature).toBe(c.report.signature);
      expect(result.slot).toBe(BigInt(c.report.receipt.slot));
      expect(serializable(result.events)).toEqual(
        c.expectedEvents.map((event) => ({
          name: event.name,
          outerIndex: Number(event.outerIndex),
          innerIndex: Number(event.innerIndex),
          fields: event.decoded,
        }))
      );
    }
    const cancelled = decodeOrderEvents(input(3));
    expect(cancelled.events[0].fields).toMatchObject({ state: "Cancelled", reason: "executed", id: 6273n });
  });

  it("matches the pinned IDL hash, CPI envelope, event discriminators and field layouts", () => {
    expect(layout.idlSha256).toBe(contract.idlSha256);
    expect(layout.envelope).toEqual(contract.envelope);
    expect(layout.events).toEqual(contract.events.map(({ name, discriminatorHex }) => ({ name, discriminatorHex })));
    expect(layout.types).toEqual(Object.fromEntries(contract.types.map((t) => [t.name, stripDocs(t.type)])));
  });

  it("excludes failed transactions before inspecting event bytes", () => {
    for (const err of ["AccountNotFound", { InstructionError: [0, "Custom"] }]) {
      const request = input();
      const receipt = { ...request.receipt, meta: { err } };
      expect(decodeOrderEvents({ ...request, receipt })).toMatchObject({ status: "transaction-failed", events: [] });
    }
  });

  it("rejects malformed execution results", () => {
    for (const err of ["", {}, undefined]) {
      const request = input();
      const receipt = { ...request.receipt, meta: { ...request.receipt.meta, err } };
      expect(decodeOrderEvents({ ...request, receipt })).toMatchObject({
        status: "invalid",
        events: [],
        reason: "Invalid execution result",
      });
    }
  });

  it("distinguishes missing receipt evidence from a failed transaction", () => {
    for (const [field, reason] of [
      ["meta", "Missing metadata"],
      ["err", "Missing execution result"],
      ["innerInstructions", "Missing inner instructions"],
      ["loadedAddresses", "Missing loaded addresses"],
    ] as const) {
      const request = input();
      const meta: Partial<FixtureReceipt["meta"]> = request.receipt.meta;
      if (field !== "meta") delete meta[field];
      const receipt = { ...request.receipt, meta: field === "meta" ? null : meta };
      expect(decodeOrderEvents({ ...request, receipt })).toMatchObject({ status: "unavailable", events: [], reason });
    }
  });

  it("rejects a corrupt trade event without exposing partial valid events", () => {
    const mutations: [string, (bytes: Uint8Array) => Uint8Array][] = [
      ["Invalid event envelope", (b) => b.subarray(0, 7)],
      ["Invalid event envelope", (b) => b.subarray(0, 15)],
      ["Truncated event", (b) => b.subarray(0, b.length - 1)],
      ["Trailing event data", (b) => new Uint8Array([...b, 0])],
      [
        "Invalid event envelope",
        (b) => {
          b[0] ^= 1;
          return b;
        },
      ],
    ];
    for (const [reason, mutation] of mutations)
      expect(decodeOrderEvents(mutateEvent(mutation))).toMatchObject({ status: "invalid", events: [], reason });
  });

  it("skips an unknown event discriminator without discarding the known removal", () => {
    expect(
      decodeOrderEvents(
        mutateEvent((b) => {
          b.fill(255, 8, 16);
          return b;
        })
      )
    ).toMatchObject({
      status: "decoded",
      events: [{ name: "OrderRemoved" }],
      otherEventDiscriminators: expect.arrayContaining(["ffffffffffffffff"]),
    });
  });

  it("rejects malformed removal fields without exposing the preceding trade", () => {
    for (const [offset, value, reason] of [
      [16 + 88, 255, "Unknown event enum"],
      [16 + 153, 255, "Unknown event enum"],
      // Node's TextDecoder words this reason; the decoder passes it through.
      [16 + 158, 255, "The encoded data was not valid for encoding utf-8"],
      [16 + 154, 255, "Truncated event"],
    ] as const) {
      const request = mutateEvent((b) => {
        b[offset] = value;
        return b;
      }, "OrderRemoved");
      expect(decodeOrderEvents(request)).toMatchObject({ status: "invalid", events: [], reason });
    }
  });

  it("rejects wrong signatures, slots, versions and unresolved account indices", () => {
    const mutations = [
      [
        "Receipt signature mismatch",
        (r) => {
          r.signature = fixtures.cases[0].report.signature;
        },
      ],
      [
        "Receipt slot mismatch",
        (r) => {
          r.slot += 1n;
        },
      ],
      [
        "Unsupported transaction version",
        (r) => {
          r.receipt.version = 1;
        },
      ],
      [
        "Account or instruction index out of bounds",
        (r) => {
          r.receipt.meta.innerInstructions[0].index = 999;
        },
      ],
      [
        "Duplicate inner instruction group",
        (r) => {
          r.receipt.meta.innerInstructions.push(r.receipt.meta.innerInstructions[0]);
        },
      ],
      [
        "Account or instruction index out of bounds",
        (r) => {
          r.receipt.meta.loadedAddresses.readonly = [];
        },
      ],
      [
        "Account or instruction index out of bounds",
        (r) => {
          r.receipt.meta.innerInstructions[0].instructions[0].programIdIndex = 999;
        },
      ],
    ] satisfies [string, (r: FixtureRequest) => void][];
    for (const [reason, mutate] of mutations) {
      const request = input();
      mutate(request);
      expect(decodeOrderEvents(request)).toMatchObject({ status: "invalid", events: [], reason });
    }
  });

  it("preserves unsigned and signed 128-bit fields", () => {
    const result = decodeOrderEvents(
      mutateEvent((b) => {
        b.fill(255, 16 + 976, 16 + 1008);
        return b;
      })
    );
    expect(result.events[0].fields).toMatchObject({ execution_price: (1n << 128n) - 1n, price_impact_value: -1n });
  });

  it("rejects invalid boolean and option tags", () => {
    for (const [offset, reason] of [
      [16, "Invalid boolean tag"],
      [16 + 156, "Invalid option tag"],
    ] as const) {
      expect(
        decodeOrderEvents(
          mutateEvent((b) => {
            b[offset] = 2;
            return b;
          }, "OrderUpdated")
        )
      ).toMatchObject({ status: "invalid", events: [], reason });
    }
  });

  it("never consumes top-level instructions or log messages as events", () => {
    const request = input();
    const { transaction, meta } = request.receipt;
    const event = getFixtureEventInstruction(request.receipt, fixtures.cases[1].expectedEvents[0]);
    const receipt = {
      ...request.receipt,
      transaction: {
        ...transaction,
        message: { ...transaction.message, instructions: [...transaction.message.instructions, event] },
      },
      meta: { ...meta, logMessages: [event.data], innerInstructions: [] },
    };
    expect(decodeOrderEvents({ ...request, receipt })).toMatchObject({ status: "decoded", events: [] });
  });

  it("rejects a forged event authority", () => {
    const request = input();
    getFixtureEventInstruction(request.receipt, fixtures.cases[1].expectedEvents[0]).accounts = [0];
    expect(decodeOrderEvents(request)).toMatchObject({
      status: "invalid",
      events: [],
      reason: "Invalid event envelope",
    });
  });

  it("decodes the same events when legacy account keys contain the loaded addresses", () => {
    const request = input();
    const { loadedAddresses } = request.receipt.meta;
    request.receipt.transaction.message.accountKeys.push(...loadedAddresses.writable, ...loadedAddresses.readonly);
    const receipt = { ...request.receipt, version: "legacy", meta: { ...request.receipt.meta, loadedAddresses: null } };
    expect(decodeOrderEvents({ ...request, receipt }).events).toEqual(decodeOrderEvents(input()).events);
  });
});

function stripDocs(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripDocs);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => key !== "docs" && key !== "repr")
        .map(([key, item]) => [key, stripDocs(item)])
    );
  return value;
}

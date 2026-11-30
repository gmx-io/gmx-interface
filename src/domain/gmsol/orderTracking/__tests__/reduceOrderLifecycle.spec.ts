// @vitest-environment node
import { describe, expect, it } from "vitest";

import { GMSOL_STORE_PROGRAM_ID } from "config/gmsol/program";
import {
  decodeOrderEvents,
  OrderEventName,
  type DecodedOrderEvent,
  type OrderEventsResult,
} from "domain/gmsol/orderTracking/decodeOrderEvents";
import { reduceOrderLifecycle, type OrderLifecycleInput } from "domain/gmsol/orderTracking/reduceOrderLifecycle";

import fixtures from "./__fixtures__/order-event-fixtures.json";

function transaction(index: number): OrderEventsResult {
  const c = fixtures.cases[index];
  const receipt = JSON.parse(JSON.stringify(c.report.receipt));
  receipt.version = 0;
  receipt.slot = BigInt(receipt.slot);
  for (const group of receipt.meta.innerInstructions) {
    group.index = Number(group.index);
    for (const ix of group.instructions) {
      ix.programIdIndex = Number(ix.programIdIndex);
      ix.accounts = ix.accounts.map(Number);
    }
  }
  return decodeOrderEvents({ network: "solana-mainnet", signature: c.report.signature, slot: receipt.slot, receipt });
}
function assertFixtureEvent<Name extends OrderEventName>(
  event: DecodedOrderEvent,
  name: Name
): asserts event is Extract<DecodedOrderEvent, { name: Name }> {
  if (event.name !== name) throw new Error(`Expected ${name} fixture`);
}
function input(cancel = false): OrderLifecycleInput {
  const creation = transaction(cancel ? 2 : 0);
  const event = creation.events[0];
  assertFixtureEvent(event, OrderEventName.OrderUpdated);
  const { fields } = event;
  return {
    action: {
      network: "solana-mainnet",
      program: GMSOL_STORE_PROGRAM_ID,
      store: fields.store,
      orderAddress: fields.order,
      actionId: fields.id,
      owner: fields.owner,
      marketToken: fields.market_token,
      positionAddress: fields.params.position ?? undefined,
      kind: fields.params.kind,
      creationSignature: creation.signature,
    },
    submission: "submitted",
    historyComplete: true,
    transactions: [{ result: creation }, { result: transaction(cancel ? 3 : 1) }],
  };
}
// Structural variants below test reducer semantics, not additional observed on-chain cases.
function mutateEvent<Name extends OrderEventName>(
  request: OrderLifecycleInput,
  name: Name,
  fields: Partial<Extract<DecodedOrderEvent, { name: Name }>["fields"]>
) {
  const event = request.transactions[1].result.events.find((e) => e.name === name)!;
  Object.assign(event.fields, fields);
}

describe("offline order lifecycle evidence", () => {
  it("reduces real execution and cancellation while preserving reason and separate submission", () => {
    expect(reduceOrderLifecycle(input())).toMatchObject({
      execution: "executed",
      closure: "closed",
      submission: "submitted",
    });
    expect(reduceOrderLifecycle(input(true))).toMatchObject({
      execution: "cancelled",
      closure: "closed",
      reason: "executed",
    });
    expect(reduceOrderLifecycle(input(true)).cancelledBy).toBeUndefined();
    const ownerCancel = input(true);
    mutateEvent(ownerCancel, OrderEventName.OrderRemoved, { state: "Pending", reason: "cancel" });
    expect(reduceOrderLifecycle(ownerCancel)).toMatchObject({
      execution: "cancelled",
      closure: "closed",
      cancelledBy: "owner",
    });
    for (const kind of ["MarketSwap", "LimitSwap"] as const) {
      const swap = input(true);
      swap.action.kind = kind;
      const event = swap.transactions[0].result.events[0];
      assertFixtureEvent(event, OrderEventName.OrderUpdated);
      event.fields.params.kind = kind;
      mutateEvent(swap, OrderEventName.OrderRemoved, { kind, state: "Completed" });
      expect(reduceOrderLifecycle(swap).execution).toBe("closed-without-position-trade");
    }
    const pending = input();
    pending.transactions.pop();
    expect(reduceOrderLifecycle(pending)).toMatchObject({ execution: "unresolved", closure: "pending" });
    pending.transactions[0].result = { ...pending.transactions[0].result, status: "transaction-failed", events: [] };
    expect(reduceOrderLifecycle(pending).submission).toBe("failed");
  });

  it("uses chain order and event locations, deduplicating replay without confusing trade id with action id", () => {
    const request = input();
    request.transactions.reverse();
    request.transactions.push(structuredClone(request.transactions[0]));
    request.transactions[0].result.events.reverse();
    request.transactions[0].result.events = [
      ...request.transactions[0].result.events,
      structuredClone(request.transactions[0].result.events[0]),
    ];
    request.transactions[2].result.events.reverse();
    request.transactions[2].result.events = [
      ...request.transactions[2].result.events,
      structuredClone(request.transactions[2].result.events[0]),
    ];
    expect(reduceOrderLifecycle(request).execution).toBe("executed");
    const removal = request.transactions[2].result.events[0];
    assertFixtureEvent(removal, OrderEventName.OrderRemoved);
    removal.fields.id = 1n;
    expect(reduceOrderLifecycle(request)).toMatchObject({
      execution: "unresolved",
      reason: "Conflicting transaction evidence",
    });
  });

  it("keeps missing, failed, conflicting and incorrectly scoped evidence unresolved", () => {
    const variants: [string, (r: OrderLifecycleInput) => void][] = [
      [
        "Incomplete lifecycle history",
        (r) => {
          r.historyComplete = false;
        },
      ],
      [
        "Missing action creation",
        (r) => {
          r.action.actionId++;
        },
      ],
      [
        "Missing action creation",
        (r) => {
          r.transactions.shift();
        },
      ],
      [
        "Completed position order missing trade",
        (r) => {
          r.transactions[1].result.events.splice(0, 1);
        },
      ],
      [
        "Conflicting removal state",
        (r) => {
          mutateEvent(r, OrderEventName.OrderRemoved, { state: "Pending" });
        },
      ],
      [
        "Conflicting removal state",
        (r) => {
          mutateEvent(r, OrderEventName.OrderRemoved, { state: "Cancelled" });
        },
      ],
      [
        "Awaiting execution evidence",
        (r) => {
          r.transactions[1].result = { ...r.transactions[1].result, status: "transaction-failed", events: [] };
        },
      ],
      [
        "Unavailable transaction evidence",
        (r) => {
          r.transactions[1].result = {
            ...r.transactions[1].result,
            status: "unavailable",
            events: [],
            reason: "Missing receipt",
          };
        },
      ],
      [
        "Conflicting lifecycle trades",
        (r) => {
          const e = structuredClone(r.transactions[1].result.events[0]);
          assertFixtureEvent(e, OrderEventName.TradeEvent);
          e.innerIndex++;
          e.fields.trade_id = 999n;
          r.transactions[1].result.events = [...r.transactions[1].result.events, e];
        },
      ],
      [
        "Ambiguous same-slot transaction order",
        (r) => {
          r.transactions[1].result.slot = r.transactions[0].result.slot;
        },
      ],
    ];
    for (const [reason, mutate] of variants) {
      const request = input();
      mutate(request);
      expect(reduceOrderLifecycle(request)).toMatchObject({ execution: "unresolved", reason });
    }
  });

  it("handles execute and close in separate transactions without inventing removal", () => {
    const request = input();
    const close = structuredClone(request.transactions[1]);
    close.result.signature = "structural-close";
    close.result.slot++;
    close.result.events = close.result.events.filter((e) => e.name === "OrderRemoved");
    request.transactions[1].result.events = request.transactions[1].result.events.filter(
      (e) => e.name === "TradeEvent"
    );
    expect(reduceOrderLifecycle(request)).toMatchObject({ execution: "executed", closure: "pending" });
    expect(reduceOrderLifecycle(request).removed).toBeUndefined();
    request.transactions.unshift(close);
    expect(reduceOrderLifecycle(request)).toMatchObject({ execution: "executed", closure: "closed" });
  });

  it("isolates reused addresses and unrelated orders, requiring trustworthy same-slot order", () => {
    const request = input();
    const next = structuredClone(request.transactions[0]);
    next.result.signature = "structural-reuse";
    next.result.slot = request.transactions[1].result.slot + 1n;
    const creation = next.result.events[0];
    assertFixtureEvent(creation, OrderEventName.OrderUpdated);
    creation.fields.id = 999n;
    request.transactions.push(next);
    expect(reduceOrderLifecycle(request).execution).toBe("executed");
    next.result.slot = request.transactions[1].result.slot - 1n;
    expect(reduceOrderLifecycle(request).execution).toBe("unresolved");
    next.result.events[0].fields.order = "unrelated";
    expect(reduceOrderLifecycle(request).execution).toBe("executed");
    request.transactions.pop();
    request.transactions[1].result.slot = request.transactions[0].result.slot;
    request.transactions[0].transactionIndex = 2;
    request.transactions[1].transactionIndex = 3;
    expect(reduceOrderLifecycle(request).execution).toBe("executed");
  });
});

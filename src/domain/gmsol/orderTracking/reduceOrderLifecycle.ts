import { GMSOL_STORE_PROGRAM_ID } from "config/gmsol/program";

import { OrderEventName, type DecodedOrderEvent, type OrderEventsResult, type OrderKind } from "./decodeOrderEvents";

export type TrackedOrder = {
  network: "solana-mainnet";
  program: string;
  store: string;
  orderAddress: string;
  actionId: bigint;
  owner: string;
  marketToken: string;
  positionAddress: string | undefined;
  kind: OrderKind;
  creationSignature: string;
};
export type OrderLifecycleInput = {
  action: TrackedOrder;
  submission: "sending" | "submitted" | "failed";
  // The caller attests coverage from creation through the supplied observation horizon.
  historyComplete: boolean;
  transactions: { result: OrderEventsResult; transactionIndex?: number }[];
};
type Evidence<Name extends OrderEventName = OrderEventName> = {
  signature: string;
  event: DecodedOrderEvent & { name: Name };
};
export type OrderLifecycleResult = {
  action: TrackedOrder;
  submission: OrderLifecycleInput["submission"];
  execution: "unresolved" | "executed" | "cancelled" | "closed-without-position-trade";
  closure: "unresolved" | "pending" | "closed";
  cancelledBy?: "owner";
  reason?: string;
  trade?: Evidence<OrderEventName.TradeEvent>;
  removed?: Evidence<OrderEventName.OrderRemoved>;
};

function hasEventName<Name extends OrderEventName>(evidence: Evidence, name: Name): evidence is Evidence<Name> {
  return evidence.event.name === name;
}

function getCanonicalString(value: unknown): string {
  if (typeof value === "bigint") return `bigint:${value}`;
  if (Array.isArray(value)) return `[${value.map(getCanonicalString).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}:${getCanonicalString(v)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

/** Reduces explicit decoder evidence only; never scans RPC or owns application state. */
export function reduceOrderLifecycle(input: OrderLifecycleInput): OrderLifecycleResult {
  const { action } = input;
  // A failed keeper transaction does not change the creation submission status.
  const creationFailed = input.transactions.some(
    ({ result }) =>
      result.network === action.network &&
      result.signature === action.creationSignature &&
      result.status === "transaction-failed"
  );
  const submission = creationFailed ? "failed" : input.submission;
  const createUnresolvedResult = (reason: string): OrderLifecycleResult => ({
    action,
    submission,
    execution: "unresolved",
    closure: "unresolved",
    reason,
  });
  if (action.program !== GMSOL_STORE_PROGRAM_ID) return createUnresolvedResult("Unsupported program");
  if (!input.historyComplete) return createUnresolvedResult("Incomplete lifecycle history");
  const transactions = new Map<string, OrderLifecycleInput["transactions"][number]>();
  for (const tx of input.transactions) {
    if (tx.result.network !== action.network) continue;
    if (tx.transactionIndex !== undefined && (!Number.isSafeInteger(tx.transactionIndex) || tx.transactionIndex < 0)) {
      return createUnresolvedResult("Invalid transaction order");
    }
    const previous = transactions.get(tx.result.signature);
    if (previous && getCanonicalString(previous) !== getCanonicalString(tx))
      return createUnresolvedResult("Conflicting transaction evidence");
    transactions.set(tx.result.signature, tx);
  }
  const relevant = [...transactions.values()].filter(({ result }) => {
    if (result.status === "invalid" || result.status === "unavailable") return true;
    return result.events.some(({ fields }) => fields.store === action.store && fields.order === action.orderAddress);
  });
  if (relevant.some(({ result }) => result.status !== "decoded"))
    return createUnresolvedResult("Unavailable transaction evidence");
  for (let i = 0; i < relevant.length; i++) {
    for (let j = i + 1; j < relevant.length; j++) {
      const a = relevant[i],
        b = relevant[j];
      if (
        a.result.slot === b.result.slot &&
        (a.transactionIndex === undefined ||
          b.transactionIndex === undefined ||
          a.transactionIndex === b.transactionIndex)
      ) {
        return createUnresolvedResult("Ambiguous same-slot transaction order");
      }
    }
  }
  relevant.sort((a, b) =>
    a.result.slot < b.result.slot ? -1 : a.result.slot > b.result.slot ? 1 : a.transactionIndex! - b.transactionIndex!
  );
  const events: Evidence[] = [];
  for (const { result } of relevant) {
    const locations = new Map<string, DecodedOrderEvent>();
    for (const event of result.events) {
      const key = `${event.outerIndex}:${event.innerIndex}`;
      const previous = locations.get(key);
      if (previous && getCanonicalString(previous) !== getCanonicalString(event))
        return createUnresolvedResult("Conflicting event location");
      locations.set(key, event);
    }
    events.push(
      ...[...locations.values()]
        .sort((a, b) => a.outerIndex - b.outerIndex || a.innerIndex - b.innerIndex)
        .filter(({ fields }) => fields.store === action.store && fields.order === action.orderAddress)
        .map((event) => ({ signature: result.signature, event }))
    );
  }
  let started = false;
  let ended = false;
  let trade: OrderLifecycleResult["trade"];
  let removed: OrderLifecycleResult["removed"];
  const matchesContext = <Key extends "owner" | "user">(
    fields: { market_token: string } & Record<Key, string>,
    ownerKey: Key
  ) => fields.market_token === action.marketToken && fields[ownerKey] === action.owner;
  for (const evidence of events) {
    const { name, fields } = evidence.event;
    if (ended) continue;
    if (!started) {
      if (
        name !== OrderEventName.OrderUpdated ||
        !fields.is_create ||
        fields.id !== action.actionId ||
        evidence.signature !== action.creationSignature
      )
        continue;
      started = true;
    } else if (
      name === OrderEventName.OrderCreated ||
      (name === OrderEventName.OrderUpdated && fields.is_create === true) ||
      ((name === OrderEventName.OrderUpdated || name === OrderEventName.OrderRemoved) && fields.id !== action.actionId)
    ) {
      ended = true;
      continue;
    }
    if (name === OrderEventName.OrderUpdated) {
      const { params } = fields;
      if (
        !matchesContext(fields, "owner") ||
        (params.position ?? undefined) !== action.positionAddress ||
        params.kind !== action.kind
      ) {
        return createUnresolvedResult("Order context mismatch");
      }
      if (removed) return createUnresolvedResult("Order update after closure");
    } else if (hasEventName(evidence, OrderEventName.TradeEvent)) {
      const tradeFields = evidence.event.fields;
      if (!matchesContext(tradeFields, "user") || tradeFields.position !== action.positionAddress)
        return createUnresolvedResult("Trade context mismatch");
      if (trade || removed) return createUnresolvedResult("Conflicting lifecycle trades");
      trade = evidence;
    } else if (hasEventName(evidence, OrderEventName.OrderRemoved)) {
      const removalFields = evidence.event.fields;
      if (!matchesContext(removalFields, "owner") || removalFields.kind !== action.kind)
        return createUnresolvedResult("Removal context mismatch");
      if (removed) return createUnresolvedResult("Multiple lifecycle removals");
      removed = evidence;
    }
  }
  if (!started) return createUnresolvedResult("Missing action creation");
  if (submission === "failed") return createUnresolvedResult("Failed submission conflicts with creation evidence");
  if (removed) {
    const { state, reason } = removed.event.fields;
    if (state === "Cancelled" && !trade) {
      return { action, submission, execution: "cancelled", closure: "closed", removed, reason };
    }
    // Keepers close only completed or cancelled orders, so a pending removal is the owner's cancel.
    if (state === "Pending" && !trade) {
      return {
        action,
        submission,
        execution: "cancelled",
        closure: "closed",
        cancelledBy: "owner",
        removed,
        reason,
      };
    }
    if (state !== "Completed") return createUnresolvedResult("Conflicting removal state");
    if (trade) return { action, submission, execution: "executed", closure: "closed", trade, removed, reason };
    if (action.kind === "MarketSwap" || action.kind === "LimitSwap") {
      return {
        action,
        submission,
        execution: "closed-without-position-trade",
        closure: "closed",
        removed,
        reason,
      };
    }
    return createUnresolvedResult("Completed position order missing trade");
  }
  if (ended) return createUnresolvedResult("Lifecycle ended without removal evidence");
  if (trade) return { action, submission, execution: "executed", closure: "pending", trade };
  return { action, submission, execution: "unresolved", closure: "pending", reason: "Awaiting execution evidence" };
}

import { address, signature as solanaSignature } from "@solana/kit";

import { GMSOL_STORE_ADDRESS, GMSOL_STORE_PROGRAM_ID } from "config/gmsol/program";
import { createAnySignal } from "lib/abortSignalHelpers";
import {
  fetchSolanaTransaction,
  getSolanaRpc,
  rethrowSolanaRpcForbidden,
  SolanaRpcForbiddenError,
} from "lib/solana/rpc";

import { decodeOrderEvents, OrderEventName, type OrderEventsResult } from "./decodeOrderEvents";
import { reduceOrderLifecycle, type OrderLifecycleInput, type TrackedOrder } from "./reduceOrderLifecycle";

const PAGE_SIZE = 100;
const MAX_HISTORY_TRANSACTIONS = 500;
const GMSOL_LIFECYCLE_READ_DEADLINE_MS = 20_000;

type OrderSignature = { signature: string; slot: bigint; err: unknown };
export type ConfirmedOrderEvidence = Extract<OrderEventsResult, { status: "decoded" }>;

export type OrderLifecycleReader = {
  getSignatures: (params: {
    order: string;
    before: string | undefined;
    signal: AbortSignal;
  }) => Promise<readonly OrderSignature[]>;
  getTransaction: (signature: string, signal: AbortSignal) => Promise<unknown>;
  getBlockSignatures: (slot: bigint, signal: AbortSignal) => Promise<readonly string[] | undefined>;
};

const rpcReader: OrderLifecycleReader = {
  getSignatures: ({ order, before, signal }) =>
    getSolanaRpc()
      .getSignaturesForAddress(address(order), {
        before: before ? solanaSignature(before) : undefined,
        commitment: "confirmed",
        limit: PAGE_SIZE,
      })
      .send({ abortSignal: signal })
      .catch(rethrowSolanaRpcForbidden("getSignaturesForAddress")),
  getTransaction: (signature, signal) => fetchSolanaTransaction({ signature, signal }),
  getBlockSignatures: async (slot, signal) => {
    const block = await getSolanaRpc()
      .getBlock(slot, {
        commitment: "confirmed",
        transactionDetails: "signatures",
        rewards: false,
        maxSupportedTransactionVersion: 1,
      })
      .send({ abortSignal: signal })
      .catch(rethrowSolanaRpcForbidden("getBlock"));
    return block?.signatures;
  },
};

/** Reads only an order created by this app, bounded at its verified creation signature. */
export async function readOrderLifecycle({
  action,
  signal,
  confirmedEvidence,
  reader = rpcReader,
}: {
  action: TrackedOrder;
  signal: AbortSignal;
  confirmedEvidence?: Map<string, ConfirmedOrderEvidence>;
  reader?: OrderLifecycleReader;
}) {
  const transactions: OrderLifecycleInput["transactions"] = [];
  let historyComplete = false;
  const getLifecycleResult = () =>
    reduceOrderLifecycle({ action, submission: "submitted", historyComplete, transactions });
  if (action.program !== GMSOL_STORE_PROGRAM_ID || action.store !== GMSOL_STORE_ADDRESS) return getLifecycleResult();
  const abortSignal = createAnySignal([signal, AbortSignal.timeout(GMSOL_LIFECYCLE_READ_DEADLINE_MS)]);
  let before: string | undefined;
  try {
    const signatures = new Map<string, OrderSignature>();
    let creationSlot: bigint | undefined;
    while (signatures.size < MAX_HISTORY_TRANSACTIONS) {
      abortSignal.throwIfAborted();
      const page = await reader.getSignatures({ order: action.orderAddress, before, signal: abortSignal });
      if (!page.length) {
        historyComplete = creationSlot !== undefined;
        break;
      }
      for (const item of page) {
        if (creationSlot !== undefined && item.slot < creationSlot) {
          historyComplete = true;
          break;
        }
        if (signatures.has(item.signature)) {
          confirmedEvidence?.clear();
          return getLifecycleResult();
        }
        signatures.set(item.signature, item);
        if (item.signature === action.creationSignature) {
          creationSlot = item.slot;
        }
      }
      if (page.length < PAGE_SIZE) historyComplete = creationSlot !== undefined;
      if (historyComplete || page.length < PAGE_SIZE) break;
      before = page[page.length - 1].signature;
    }
    if (!historyComplete) {
      confirmedEvidence?.clear();
      return getLifecycleResult();
    }
    // Keep only successful observations still present at the same slot in this bounded history.
    if (confirmedEvidence) {
      for (const [signature, evidence] of confirmedEvidence) {
        const current = signatures.get(signature);
        if (current?.slot !== evidence.slot || current.err !== null) confirmedEvidence.delete(signature);
      }
    }
    // Sequential reads bound RPC pressure; the next poll retries missing/index-lagged receipts.
    for (const item of signatures.values()) {
      abortSignal.throwIfAborted();
      if (item.err !== null) {
        transactions.push({
          result: {
            network: action.network,
            signature: item.signature,
            slot: item.slot,
            status: "transaction-failed",
            events: [],
          },
        });
        continue;
      }
      let result: OrderEventsResult | undefined = confirmedEvidence?.get(item.signature);
      if (!result) {
        result = decodeOrderEvents({
          network: action.network,
          signature: item.signature,
          slot: item.slot,
          receipt: await reader.getTransaction(item.signature, abortSignal),
        });
        // An indexed update or another order's events do not prove this order's outcome is fully indexed.
        if (
          confirmedEvidence &&
          result.status === "decoded" &&
          result.events.some(
            ({ name, fields }) =>
              fields.store === action.store &&
              fields.order === action.orderAddress &&
              (item.signature === action.creationSignature ||
                name === OrderEventName.TradeEvent ||
                name === OrderEventName.OrderRemoved)
          )
        ) {
          confirmedEvidence.set(item.signature, result);
        }
      }
      transactions.push({ result });
    }
    const bySlot = new Map<bigint, typeof transactions>();
    for (const tx of transactions) {
      if (tx.result.status === "transaction-failed") continue;
      const group = bySlot.get(tx.result.slot) ?? [];
      group.push(tx);
      bySlot.set(tx.result.slot, group);
    }
    for (const [slot, group] of bySlot) {
      if (group.length < 2) continue;
      const blockSignatures = await reader.getBlockSignatures(slot, abortSignal);
      for (const tx of group) {
        const index = blockSignatures?.indexOf(tx.result.signature);
        if (index !== undefined && index >= 0) tx.transactionIndex = index;
      }
    }
    const outcome = getLifecycleResult();
    if (
      confirmedEvidence?.size &&
      outcome.closure === "unresolved" &&
      transactions.every(({ result }) => result.status === "decoded" || result.status === "transaction-failed")
    ) {
      // Even decodable receipts can omit a required event, e.g. a completed removal without its trade.
      confirmedEvidence.clear();
    }
    return outcome;
  } catch (error) {
    if (signal.aborted || error instanceof SolanaRpcForbiddenError) throw error;
    // A read failure cannot turn an incomplete lifecycle into a fill or cancellation.
    historyComplete = false;
    return getLifecycleResult();
  }
}

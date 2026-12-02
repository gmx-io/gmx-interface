import { getIsSolanaNetworkEnabled } from "config/ab";
import { isGmsolMarketKind } from "domain/gmsol/transactions/orderKinds";
import type { GmsolOrderTrackingRequest } from "domain/gmsol/transactions/sendOrderTransactions";
import { metrics } from "lib/metrics";
import { sleepWithSignal } from "lib/sleep";
import { SOLANA_RPC_TIMEOUT_MS } from "lib/solana/constants";
import { fetchSolanaTransaction, SolanaRpcForbiddenError } from "lib/solana/rpc";

import { getCreatedOrderActions } from "./getCreatedOrderActions";
import { readOrderLifecycle } from "./readOrderLifecycle";
import type { OrderLifecycleResult, TrackedOrder } from "./reduceOrderLifecycle";

const IDENTIFICATION_MAX_AGE_MS = 60_000;
const ORDER_TRACKING_RETRY_DELAY_MS = 2_000;
const MAX_TRACKING_AGE_MS = 5 * 60_000;

export async function watchSubmittedOrders({
  requests,
  signal,
}: {
  requests: readonly GmsolOrderTrackingRequest[];
  signal: AbortSignal;
}): Promise<OrderLifecycleResult | undefined> {
  const endOnForbidden = (error: unknown) => {
    if (signal.aborted || !(error instanceof SolanaRpcForbiddenError)) throw error;
    metrics.pushError(error, "solana.orderTracking");
    return undefined;
  };
  const recovered = await Promise.all(requests.map((request) => identifyCreatedOrders(request, signal))).catch(
    endOnForbidden
  );
  if (signal.aborted || !recovered || recovered.some((value) => value === undefined)) return;
  const actions = new Map(
    recovered
      .flatMap((value) => value ?? [])
      .map((action) => [`${action.creationSignature}:${action.orderAddress}`, action] as const)
  );
  const marketOrders = [...actions.values()].filter((order) => isGmsolMarketKind(order.kind));
  // The entry flow creates one primary order with optional triggers. Never report an entire batch
  // filled from one member when a future consumer submits multiple primary market orders.
  if (marketOrders.length !== 1) return;
  return pollOrderOutcome(marketOrders[0], signal).catch(endOnForbidden);
}

function waitForTrackingRetry(signal: AbortSignal) {
  return sleepWithSignal(ORDER_TRACKING_RETRY_DELAY_MS, signal).catch((error: Error) => {
    if (!signal.aborted || error?.name !== "AbortError") throw error;
  });
}

async function identifyCreatedOrders(request: GmsolOrderTrackingRequest, signal: AbortSignal) {
  const deadline = Date.now() + IDENTIFICATION_MAX_AGE_MS;
  while (!signal.aborted && getIsSolanaNetworkEnabled() && Date.now() < deadline) {
    try {
      const receipt = await fetchSolanaTransaction({
        signature: request.signature,
        signal,
        timeoutMs: SOLANA_RPC_TIMEOUT_MS,
      });
      return getCreatedOrderActions({ ...request, receipt });
    } catch (error) {
      if (signal.aborted || error instanceof SolanaRpcForbiddenError) throw error;
      // The confirmed creation receipt may still be indexing.
    }
    await waitForTrackingRetry(signal);
  }
}

async function pollOrderOutcome(action: TrackedOrder, signal: AbortSignal) {
  const deadline = Date.now() + MAX_TRACKING_AGE_MS;
  while (!signal.aborted && getIsSolanaNetworkEnabled()) {
    const result = await readOrderLifecycle({ action, signal });
    if (signal.aborted || !getIsSolanaNetworkEnabled()) return;
    if (result.execution === "executed" || result.execution === "cancelled") return result;
    if (Date.now() >= deadline) return;
    await waitForTrackingRetry(signal);
  }
}

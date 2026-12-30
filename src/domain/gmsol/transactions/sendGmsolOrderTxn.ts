import uniqueId from "lodash/uniqueId";

import type { OrderStatusTitleData } from "domain/synthetics/orders/getOrderStatusTitle";
import type { OrderBatchEntryRef, OrderBatchUpdateParams, OrderTxnTarget } from "domain/synthetics/orders/orderBatch";
import type { PartiallyConfirmedOrder } from "domain/synthetics/orders/orderTxnSender";
import { solanaActiveSession, type ActiveSolanaSession } from "lib/solana/activeSession";
import { TxnEventBuilder, type TransactionWaiterResult, type TxnCallback } from "lib/transactions/types";

import { GmsolPendingSubmissionError } from "./errors";
import {
  getIsGmsolOrderSubmitting,
  type GmsolOrderSubmission,
  type GmsolSubmissionRequest,
} from "./GmsolOrderSubmitter";
import { GMSOL_ORDER_TYPES } from "./orderKinds";
import {
  getPendingGmsolSubmission,
  type GmsolSubmissionOrigin,
  type PendingGmsolBatchRemainder,
  type PendingGmsolConfirmedOrder,
  type PendingGmsolSubmission,
} from "./pendingSubmission";
import type { GmsolOrderTrackingRequest, GmsolTransactionProgress } from "./sendOrderTransactions";
import type { GmsolOrderAction, GmsolPositionOrderKind } from "./types";

export type GmsolOrderStep = {
  action: GmsolOrderAction;
  titles: OrderStatusTitleData[];
  entries: OrderBatchEntryRef[];
  trackExecution: boolean;
};

export type GmsolOrderTxnCtx = {
  automaticRecovery?: boolean;
  batchRemainder?: PendingGmsolBatchRemainder;
  isBatchRemainderUnknown?: boolean;
  hasUnsentBatchSteps?: boolean;
  batchId: string;
  session: ActiveSolanaSession;
  origin: GmsolSubmissionOrigin | undefined;
  step: {
    index: number;
    count: number;
    operation: PendingGmsolSubmission["operation"];
    titles: OrderStatusTitleData[];
    entries: OrderBatchEntryRef[];
    trackExecution: boolean;
    batch?: {
      titles: readonly OrderStatusTitleData[];
      trackExecution: boolean;
    };
  };
  transaction: { index: number; count: number } | undefined;
};
export type GmsolTxnSentParams = { type: "solana"; signature: string };
export type GmsolTxnConfirmedParams = {
  signature: string;
  slot: bigint;
  trackingRequest: GmsolOrderTrackingRequest | undefined;
};
export type GmsolOrderTxnCallback = TxnCallback<GmsolOrderTxnCtx, GmsolTxnSentParams, GmsolTxnConfirmedParams>;

export type GmsolOrderTxnResult = { sentEntries: OrderBatchEntryRef[]; wait: () => Promise<TransactionWaiterResult> };

type SubmitParams = {
  origin: GmsolSubmissionOrigin;
  target: OrderTxnTarget;
  /** Older pending records lack trackExecution; only a market-mode TradeBox used to default to tracking. */
  legacyTrackExecution?: boolean;
  acquire: (request: GmsolSubmissionRequest) => GmsolOrderSubmission | undefined;
  callback: GmsolOrderTxnCallback;
  onCallbackError: (error: unknown) => void;
};

type Event = Parameters<GmsolOrderTxnCallback>[0];
type Emit = (event: Event) => void;
const events = (ctx: GmsolOrderTxnCtx) =>
  new TxnEventBuilder<GmsolOrderTxnCtx, GmsolTxnSentParams, GmsolTxnConfirmedParams>(ctx);

function getEventDispatch({ callback, onCallbackError }: Pick<SubmitParams, "callback" | "onCallbackError">) {
  const errors: unknown[] = [];
  return {
    emit(event: Event) {
      try {
        callback(event);
      } catch (error) {
        errors.push(error);
      }
    },
    report() {
      // Report outside the record-to-broadcast window. A UI or diagnostics failure is not a transaction failure.
      for (const error of errors) {
        try {
          onCallbackError(error);
        } catch (reportingError) {
          // eslint-disable-next-line no-console
          console.error("Unable to report a Solana order callback failure", reportingError);
        }
      }
    },
  };
}

function getResult(
  sentEntries: OrderBatchEntryRef[],
  transactionHash: string | undefined,
  entryCount: number
): GmsolOrderTxnResult {
  const status = entryCount > 0 && sentEntries.length === entryCount ? "success" : "failed";
  return {
    sentEntries,
    wait: async () => ({ transactionHash, blockNumber: undefined, relayStatus: undefined, status }),
  };
}

export function getUnsentGmsolOrderTxnResult(): GmsolOrderTxnResult {
  return getResult([], undefined, 0);
}

function ownsConfirmedRecord(
  record: PendingGmsolSubmission,
  { origin, target }: Pick<SubmitParams, "origin" | "target">
) {
  return (
    (record.origin === undefined || record.origin === origin) &&
    (record.positionKey === undefined || record.positionKey === target.positionKey) &&
    (record.orderKey === undefined || record.orderKey === target.orderKey)
  );
}

type CheckedRecordOutcome = {
  record: PendingGmsolSubmission;
  status: "confirmed" | "failed";
};

async function checkRecord({
  lease,
  record,
  batchId,
  step,
  legacyTrackExecution,
  session,
  emit,
  automatic = false,
}: {
  lease: GmsolOrderSubmission;
  record: PendingGmsolSubmission | undefined;
  batchId: string;
  step: { index: number; count: number };
  legacyTrackExecution: boolean | undefined;
  session: ActiveSolanaSession;
  emit: Emit;
  automatic?: boolean;
}): Promise<CheckedRecordOutcome | undefined> {
  let checked: PendingGmsolSubmission | undefined;
  let ctx: GmsolOrderTxnCtx | undefined;
  try {
    const result = await lease.checkPending({
      shouldCheck: automatic ? (signature) => markAutomaticCheck(session, signature) : undefined,
      onChecking(pending) {
        checked = pending;
        ctx = {
          batchId,
          session,
          origin: pending.origin,
          automaticRecovery: automatic,
          batchRemainder: pending.batchRemainder,
          step: {
            ...step,
            operation: pending.operation,
            trackExecution: pending.trackExecution ?? (!automatic && (legacyTrackExecution ?? false)),
            entries: [],
            titles: [],
          },
          transaction: undefined,
        };
        if (!automatic) emit(events(ctx).Submitted());
      },
    });
    const signature = result.signatures[0];
    if (!ctx || !checked || (automatic && !lease.isActive())) return undefined;
    if (result.batchContinued === true) {
      if (automatic) return { record: { ...checked, batchRemainder: undefined }, status: "confirmed" };
      const settledCtx = { ...ctx, batchRemainder: undefined };
      emit(
        events({ ...settledCtx, transaction: { index: 0, count: 1 } }).Confirmed({
          signature,
          slot: result.slot,
          trackingRequest: result.trackingRequests[0],
        })
      );
      return signature === record?.signature && lease.isActive()
        ? { record: { ...checked, batchRemainder: undefined }, status: "confirmed" }
        : undefined;
    }
    const nextRecord = result.batchRemainder ? { ...checked, batchRemainder: result.batchRemainder } : checked;
    const confirmedCtx = {
      ...ctx,
      ...(result.batchRemainder ? { batchRemainder: result.batchRemainder } : {}),
      ...(result.batchContinued === "unknown" ? { isBatchRemainderUnknown: true } : {}),
    };
    if (automatic) emit(events(confirmedCtx).Submitted());
    emit(
      events({ ...confirmedCtx, transaction: { index: 0, count: 1 } }).Confirmed({
        signature,
        slot: result.slot,
        trackingRequest: result.trackingRequests[0],
      })
    );
    return (automatic || signature === record?.signature) && lease.isActive()
      ? { record: nextRecord, status: "confirmed" }
      : undefined;
  } catch (error) {
    if (ctx && (!automatic || lease.isActive())) {
      if (automatic) emit(events(ctx).Submitted());
      emit(events(ctx).Error(error));
    }
    if (!automatic && checked && lease.isActive() && !(error instanceof GmsolPendingSubmissionError)) {
      return { record: checked, status: "failed" };
    }
    return undefined;
  }
}

// A wallet session survives trading route remounts. Manual checks can always retry.
const automaticallyCheckedSignatures = new WeakMap<ActiveSolanaSession, Set<string>>();

function markAutomaticCheck(session: ActiveSolanaSession, signature: string) {
  let signatures = automaticallyCheckedSignatures.get(session);
  if (!signatures) {
    signatures = new Set();
    automaticallyCheckedSignatures.set(session, signatures);
  }
  if (signatures.has(signature)) return false;
  signatures.add(signature);
  return true;
}

function parseStoredTriggerPrice(triggerPrice: string | undefined): bigint | undefined {
  if (typeof triggerPrice !== "string" || !/^\d+$/.test(triggerPrice)) return undefined;
  try {
    return BigInt(triggerPrice);
  } catch {
    return undefined;
  }
}

function toPartiallyConfirmedOrders(
  orders: readonly PendingGmsolConfirmedOrder[] | undefined,
  fallbackKinds: readonly GmsolPositionOrderKind[] | undefined
): PartiallyConfirmedOrder[] {
  if (orders?.length) {
    const parsed: PartiallyConfirmedOrder[] = [];
    for (const { kind, triggerPrice } of orders) {
      if (!(kind in GMSOL_ORDER_TYPES)) continue;
      const parsedTriggerPrice = parseStoredTriggerPrice(triggerPrice);
      parsed.push({
        orderType: GMSOL_ORDER_TYPES[kind],
        ...(parsedTriggerPrice !== undefined ? { triggerPrice: parsedTriggerPrice } : {}),
      });
    }
    return parsed;
  }
  return (fallbackKinds ?? [])
    .filter((kind): kind is GmsolPositionOrderKind => kind in GMSOL_ORDER_TYPES)
    .map((kind) => ({ orderType: GMSOL_ORDER_TYPES[kind] }));
}

type CheckParams = Pick<SubmitParams, "acquire" | "callback" | "onCallbackError"> &
  (
    | { automatic: true }
    | (Pick<SubmitParams, "origin" | "target" | "legacyTrackExecution"> & {
        automatic?: false;
        onPartialConfirm?: (confirmedOrders: PartiallyConfirmedOrder[]) => void;
      })
  );

/** A stale status button is a read, never a request to submit the current form. */
export async function checkGmsolOrderTxn(params: CheckParams): Promise<boolean> {
  const session = solanaActiveSession.getSession();
  if (!session || getIsGmsolOrderSubmitting()) return false;
  const record = getPendingGmsolSubmission(session.owner);
  if (!record || (params.automatic && automaticallyCheckedSignatures.get(session)?.has(record.signature))) {
    return false;
  }
  const lease = params.acquire({ owner: session.owner, holder: "check" });
  if (!lease) return false;
  const dispatch = getEventDispatch(params);
  try {
    const outcome = await checkRecord({
      lease,
      record,
      session,
      batchId: uniqueId("gmsol-order-batch-"),
      step: { index: 0, count: 1 },
      legacyTrackExecution: params.automatic ? undefined : params.legacyTrackExecution,
      emit: dispatch.emit,
      automatic: params.automatic,
    });
    if (outcome === undefined) return false;
    if (params.automatic) return outcome.status === "confirmed";
    if (!ownsConfirmedRecord(outcome.record, params)) return false;
    if (outcome.status === "failed") {
      const priorConfirmed = toPartiallyConfirmedOrders(
        outcome.record.batchRemainder?.priorConfirmedOrders,
        outcome.record.batchRemainder?.priorConfirmedOrderKinds
      );
      if (priorConfirmed.length) {
        params.onPartialConfirm?.(priorConfirmed);
      }
      return false;
    }
    if (outcome.record.batchRemainder && outcome.record.batchRemainder.unsentCount > 0) {
      params.onPartialConfirm?.(
        toPartiallyConfirmedOrders(
          outcome.record.batchRemainder.confirmedOrders,
          outcome.record.batchRemainder.confirmedOrderKinds
        )
      );
      return false;
    }
    return true;
  } finally {
    lease.release();
    dispatch.report();
  }
}

function createStepCtx({
  batchId,
  session,
  origin,
  step,
  index,
  count,
  batch,
}: {
  batchId: string;
  session: ActiveSolanaSession;
  origin: GmsolSubmissionOrigin;
  step: GmsolOrderStep;
  index: number;
  count: number;
  batch?: GmsolOrderTxnCtx["step"]["batch"];
}): GmsolOrderTxnCtx {
  return {
    batchId,
    session,
    origin,
    step: {
      index,
      count,
      operation: step.action.type,
      titles: step.titles,
      entries: step.entries,
      trackExecution: step.trackExecution,
      batch,
    },
    transaction: undefined,
  };
}

function createStepProgressObserver({
  ctx,
  emit,
  onSent,
}: {
  ctx: GmsolOrderTxnCtx;
  emit: Emit;
  onSent: (signature: string) => void;
}) {
  let transaction: GmsolOrderTxnCtx["transaction"];
  let submitted = false;
  const ensureSubmitted = () => {
    if (submitted) return;
    submitted = true;
    emit(events(ctx).Submitted());
  };
  const onProgress = (progress: GmsolTransactionProgress) => {
    transaction = progress.transaction;
    const builder = events({ ...ctx, transaction });
    switch (progress.type) {
      case "simulated":
        return emit(builder.Simulated());
      case "sending":
        return emit(builder.Sending());
      case "sent":
        onSent(progress.signature);
        return emit(builder.Sent({ type: "solana", signature: progress.signature }));
      case "confirmed":
        // The following transaction can fail while refreshing its blockhash, before its first progress event.
        if (transaction.index + 1 < transaction.count) {
          transaction = { index: transaction.index + 1, count: transaction.count };
        }
        return emit(
          builder.Confirmed({
            signature: progress.signature,
            slot: progress.slot,
            trackingRequest: progress.trackingRequest,
          })
        );
    }
  };
  const emitError = (
    error: Parameters<ReturnType<typeof events>["Error"]>[0],
    options?: { hasUnsentBatchSteps?: boolean }
  ) => {
    ensureSubmitted();
    emit(events({ ...ctx, transaction, ...(options?.hasUnsentBatchSteps ? { hasUnsentBatchSteps: true } : {}) }).Error(error));
  };
  return { ensureSubmitted, onProgress, emitError };
}

export async function sendGmsolOrderTxn(
  params: SubmitParams & {
    steps: readonly GmsolOrderStep[];
    updateOrderParams?: readonly OrderBatchUpdateParams[];
    entryCount: number;
    canSend: (step?: GmsolOrderStep) => boolean;
    shouldSkipStep?: (step: GmsolOrderStep) => boolean;
  }
): Promise<GmsolOrderTxnResult> {
  const { origin, target, steps, updateOrderParams, entryCount, legacyTrackExecution } = params;
  const sentEntries: OrderBatchEntryRef[] = [];
  let lastSignature: string | undefined;
  const result = () => getResult(sentEntries, lastSignature, entryCount);
  const session = solanaActiveSession.getSession();
  if (!session || getIsGmsolOrderSubmitting() || !params.canSend()) return result();
  const record = getPendingGmsolSubmission(session.owner);
  if (!steps.length && !record) return result();
  const lease = params.acquire({ owner: session.owner, holder: record ? "check" : "send" });
  if (!lease) return result();
  const batchId = uniqueId("gmsol-order-batch-");
  const dispatch = getEventDispatch(params);
  const { emit } = dispatch;
  try {
    if (record) {
      await checkRecord({ lease, record, session, batchId, step: { index: 0, count: 1 }, legacyTrackExecution, emit });
      return result();
    }
    if (steps.length > 1 && lease.submitBatch && solanaActiveSession.getBatchSigner()) {
      const executableSteps = steps.filter(
        (step) => params.canSend(step) && lease.isActive() && !params.shouldSkipStep?.(step)
      );
      if (executableSteps.length > 1) {
        const batchSummary: NonNullable<GmsolOrderTxnCtx["step"]["batch"]> = {
          titles: executableSteps.flatMap((step) => step.titles),
          trackExecution: executableSteps.some((step) => step.trackExecution),
        };
        const observers = executableSteps.map((step, index) => {
          const ctx = createStepCtx({
            batchId,
            session,
            origin,
            step,
            index,
            count: executableSteps.length,
            batch: batchSummary,
          });
          return {
            step,
            ...createStepProgressObserver({
              ctx,
              emit,
              onSent: (signature) => {
                lastSignature = signature;
              },
            }),
          };
        });
        try {
          const batchResult = await lease.submitBatch(
            observers.map(({ step, ensureSubmitted, onProgress }) => ({
              action: step.action,
              options: {
                origin,
                target,
                triggerPrice:
                  step.action.type === "update"
                    ? step.action.changes.triggerPrice ?? updateOrderParams?.[step.entries[0]?.index]?.triggerPrice
                    : undefined,
                onBroadcastStart: ensureSubmitted,
                onProgress,
              },
            }))
          );
          if (batchResult !== undefined) {
            for (let i = 0; i < batchResult.results.length; i++) {
              sentEntries.push(...executableSteps[i].entries);
            }
            if (batchResult.error !== undefined) {
              const failedIndex = batchResult.failedIndex;
              if (failedIndex !== undefined && observers[failedIndex]) {
                observers[failedIndex].emitError(batchResult.error, {
                  hasUnsentBatchSteps: failedIndex < observers.length - 1,
                });
              } else {
                observers[0].emitError(batchResult.error);
              }
            }
            return result();
          }
        } catch (error) {
          observers[0].emitError(error);
          return result();
        }
      }
    }
    for (const [index, step] of steps.entries()) {
      if (!params.canSend(step) || !lease.isActive()) break;
      const intervening = getPendingGmsolSubmission(session.owner);
      if (intervening) {
        await checkRecord({
          lease,
          record: intervening,
          session,
          batchId,
          step: { index, count: steps.length },
          legacyTrackExecution,
          emit,
        });
        break;
      }
      if (params.shouldSkipStep?.(step)) continue;
      const ctx = createStepCtx({ batchId, session, origin, step, index, count: steps.length });
      const observer = createStepProgressObserver({
        ctx,
        emit,
        onSent: (signature) => {
          lastSignature = signature;
        },
      });
      observer.ensureSubmitted();
      try {
        await lease.submit(step.action, { origin, target, onProgress: observer.onProgress });
        sentEntries.push(...step.entries);
      } catch (error) {
        observer.emitError(error);
        break;
      }
    }
    return result();
  } finally {
    lease.release();
    dispatch.report();
  }
}

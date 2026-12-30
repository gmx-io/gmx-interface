import { signature as solanaSignature } from "@solana/kit";

import { getIsSolanaNetworkEnabled } from "config/ab";
import { SOLANA_NETWORK_ID } from "config/chains";
import {
  GMSOL_LOCKLESS_BATCHES_LOCAL_STORAGE_KEY,
  GMSOL_PENDING_SUBMISSIONS_LOCAL_STORAGE_KEY,
} from "config/localStorage";
import { getSolanaRpc } from "lib/solana/rpc";
import {
  fetchSolanaSignatureStatus,
  isSolanaStatusConfirmed,
  recheckSolanaTransactionExpiry,
} from "lib/solana/transactionExpiry";
import { fetchSolanaTransactionLogs } from "lib/solana/transactionFailure";
import { Storage } from "lib/storage/Storage";

import { GmsolPendingSubmissionError } from "./errors";
import type { GmsolCreateOrder, GmsolPositionOrderKind } from "./types";

// The order flow that sent a submission: a status check closes a modal only for a submission of its own origin.
export type GmsolSubmissionOrigin = "tradebox" | "close" | "editCollateral" | "triggers" | "update" | "cancel";

export type GmsolSubmissionTarget = { positionKey: string | undefined; orderKey: string | undefined };

export type PendingGmsolConfirmedOrder = {
  kind: GmsolPositionOrderKind;
  // 30-decimal USD decimal string from the signed plan, used to match only the confirmed trigger price.
  triggerPrice?: string;
};

export type PendingGmsolNextBatchStep = {
  signature: string;
  isCancel?: boolean;
  createKinds?: GmsolCreateOrder["kind"][];
  updateKinds?: GmsolPositionOrderKind[];
  changedOrders?: PendingGmsolConfirmedOrder[];
};

export type PendingGmsolBatchRemainder = {
  unsentCount: number;
  hasConfirmedSteps?: boolean;
  // Of unsentCount, the cancellations: their orders stay open.
  unsentCancelCount?: number;
  unsentOrderKinds?: GmsolCreateOrder["kind"][];
  unsentUpdateOrderKinds?: GmsolPositionOrderKind[];
  // What this batch step itself creates, updates or cancels, used when this step did not land.
  isStepCancel?: boolean;
  stepOrderKinds?: GmsolCreateOrder["kind"][];
  stepUpdateOrderKinds?: GmsolPositionOrderKind[];
  // Pre-signed remaining steps in execution order.
  nextSignatures?: string[];
  nextSteps?: PendingGmsolNextBatchStep[];
  // Kinds and prices confirmed in earlier steps before this one was recorded.
  priorConfirmedOrderKinds?: GmsolPositionOrderKind[];
  priorConfirmedOrders?: PendingGmsolConfirmedOrder[];
  // Kinds and prices confirmed so far in the batch once this step confirms.
  confirmedOrderKinds?: GmsolPositionOrderKind[];
  confirmedOrders?: PendingGmsolConfirmedOrder[];
};

// Older records have neither key; keep their original wire shape and origin.
export type PendingGmsolSubmission = Partial<GmsolSubmissionTarget> & {
  signature: string;
  orderAddresses: string[];
  trackExecution?: boolean;
  operation: "create" | "swap" | "update" | "cancel" | "wrap" | "unwrapAll" | "prepare";
  // A value written by another build counts as another flow, never as a malformed record.
  origin?: GmsolSubmissionOrigin;
  // A decimal string, because the record is JSON; records written before it was stored lack it.
  lastValidBlockHeight?: string;
  confirmedSignatures?: string[];
  wrappedLamports?: string;
  // Only a "prepare" record has it: what its own transaction wraps, while wrappedLamports counts earlier ones.
  ownWrapLamports?: string;
  // Written before each batch step so an unclear send or session switch still knows what failed or remained unsent.
  batchRemainder?: PendingGmsolBatchRemainder;
};

const activeBatchSessions = new Map<string, Set<() => boolean>>();
const activeBatchReleaseListeners = new Set<() => void>();
const pendingSubmissionListeners = new Set<() => void>();
const getActiveBatchLockName = (owner: string) => `gmsol-active-batch:${SOLANA_NETWORK_ID}:${owner}`;
const ACTIVE_BATCH_CHANNEL_NAME = "gmsol-active-batch";
const ACTIVE_BATCH_PING_TIMEOUT_MS = 100;
const ACTIVE_BATCH_PING_INTERVAL_MS = 500;
// Longer than any batch can stay active: a 120 s wallet prompt plus each step's send and confirmation.
const LOCKLESS_BATCH_TTL_MS = 10 * 60 * 1000;

function isRealTimerAvailable() {
  const timer = setTimeout as unknown as { clock?: unknown; _isMockFunction?: boolean };
  return !timer.clock && !timer._isMockFunction;
}

// A sender whose Web Lock request failed answers only on the BroadcastChannel; the marker tells lock probes to ask there.
const createLocklessBatchesStorage = () =>
  new Storage<Record<string, number | undefined>>(GMSOL_LOCKLESS_BATCHES_LOCAL_STORAGE_KEY);

function hasLocklessBatch(owner: string) {
  const expiresAt = createLocklessBatchesStorage().get(getPendingSubmissionKey(owner));
  return typeof expiresAt === "number" && expiresAt > Date.now();
}

function hasActiveLocalBatch(owner: string) {
  const localSessions = activeBatchSessions.get(owner);
  if (localSessions) {
    for (const isActive of localSessions) {
      if (isActive()) return true;
    }
  }
  return false;
}

/** True while any tab in this origin is actively broadcasting or confirming a recorded batch for owner in a live session. */
export async function isGmsolBatchActive(owner: string): Promise<boolean | "unknown"> {
  if (hasActiveLocalBatch(owner)) return true;
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (locks?.request) {
    let isHeld: boolean;
    try {
      isHeld = await locks.request(
        getActiveBatchLockName(owner),
        { mode: "exclusive", ifAvailable: true },
        (lock) => lock === null
      );
    } catch {
      return "unknown";
    }
    if (isHeld || !hasLocklessBatch(owner)) return isHeld;
  } else if (typeof window === "undefined" || !isRealTimerAvailable()) {
    return false;
  }
  return pingActiveBatch(owner);
}

// No answer within the timeout is not proof: the sender may be busy, throttled or frozen in the background.
function pingActiveBatch(owner: string): Promise<true | "unknown"> {
  if (typeof BroadcastChannel === "undefined") {
    return Promise.resolve("unknown");
  }
  return new Promise<true | "unknown">((resolve) => {
    let channel: BroadcastChannel | undefined;
    try {
      channel = new BroadcastChannel(ACTIVE_BATCH_CHANNEL_NAME);
    } catch {
      resolve("unknown");
      return;
    }
    const requestId = `${owner}:${Date.now()}:${Math.random()}`;
    let settled = false;
    const finish = (active: true | "unknown") => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      channel?.close();
      resolve(active);
    };
    const timeoutId = setTimeout(() => finish("unknown"), ACTIVE_BATCH_PING_TIMEOUT_MS);
    channel.onmessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; requestId?: string } | undefined;
      if (data?.type === "pong" && data.requestId === requestId) {
        finish(true);
      }
    };
    try {
      channel.postMessage({ type: "ping", owner, requestId });
    } catch {
      finish("unknown");
    }
  });
}

function waitForActiveBatchRelease(signal: AbortSignal, timeoutMs?: number) {
  return new Promise<void>((resolve) => {
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const done = () => {
      clearTimeout(timeoutId);
      activeBatchReleaseListeners.delete(done);
      signal.removeEventListener("abort", done);
      resolve();
    };
    activeBatchReleaseListeners.add(done);
    signal.addEventListener("abort", done);
    if (timeoutMs !== undefined) timeoutId = setTimeout(done, timeoutMs);
  });
}

/**
 * Waits until no tab is sending a batch for owner. True only when that is proven;
 * false when the signal aborts or the wait cannot tell, so the caller reads the outcome as unknown.
 */
export async function waitForGmsolBatchIdle(owner: string, signal: AbortSignal): Promise<boolean> {
  while (hasActiveLocalBatch(owner)) {
    if (signal.aborted) return false;
    await waitForActiveBatchRelease(signal);
  }
  if (signal.aborted) return false;
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (locks?.request) {
    try {
      await locks.request(getActiveBatchLockName(owner), { mode: "exclusive", signal }, () => undefined);
    } catch {
      return false;
    }
    if (!hasLocklessBatch(owner)) return !signal.aborted;
  } else if (typeof window === "undefined" || !isRealTimerAvailable()) {
    return true;
  }
  // A BroadcastChannel sender can only answer while alive; silence cannot prove it finished.
  while (!signal.aborted) {
    if ((await pingActiveBatch(owner)) !== true) return false;
    await waitForActiveBatchRelease(signal, ACTIVE_BATCH_PING_INTERVAL_MS);
  }
  return false;
}

export type GmsolActiveBatchLock = {
  acquire: () => Promise<void>;
  release: () => void;
};

export async function withGmsolActiveBatch<T>(
  owner: string,
  isSessionActive: () => boolean,
  run: (batchLock: GmsolActiveBatchLock) => Promise<T>
): Promise<T> {
  let acquirePromise: Promise<void> | undefined;
  let released = false;
  let localSessions: Set<() => boolean> | undefined;
  let releaseWebLock: (() => void) | undefined;
  let resolveAcquire: (() => void) | undefined;
  let channel: BroadcastChannel | undefined;
  let isLockless = false;

  const markLockless = () => {
    if (released || isLockless) return;
    isLockless = true;
    createLocklessBatchesStorage().set(getPendingSubmissionKey(owner), Date.now() + LOCKLESS_BATCH_TTL_MS);
  };

  const activateLocalSession = () => {
    if (released || localSessions) return;
    let sessions = activeBatchSessions.get(owner);
    if (!sessions) {
      sessions = new Set();
      activeBatchSessions.set(owner, sessions);
    }
    sessions.add(isSessionActive);
    localSessions = sessions;
  };

  const openChannelResponder = () => {
    if (released || channel || typeof window === "undefined" || typeof BroadcastChannel === "undefined") return;
    try {
      channel = new BroadcastChannel(ACTIVE_BATCH_CHANNEL_NAME);
      channel.onmessage = (event: MessageEvent) => {
        const data = event.data as { type?: string; owner?: string; requestId?: string } | undefined;
        if (!released && data?.type === "ping" && data.owner === owner && data.requestId && isSessionActive()) {
          channel?.postMessage({ type: "pong", owner, requestId: data.requestId });
        }
      };
    } catch {
      channel = undefined;
    }
  };

  const release = () => {
    if (released) return;
    released = true;
    if (localSessions) {
      localSessions.delete(isSessionActive);
      if (localSessions.size === 0 && activeBatchSessions.get(owner) === localSessions) {
        activeBatchSessions.delete(owner);
      }
      localSessions = undefined;
    }
    const unlock = releaseWebLock;
    releaseWebLock = undefined;
    unlock?.();
    channel?.close();
    channel = undefined;
    if (isLockless) {
      isLockless = false;
      createLocklessBatchesStorage().set(getPendingSubmissionKey(owner), undefined);
    }
    const finishAcquire = resolveAcquire;
    resolveAcquire = undefined;
    finishAcquire?.();
    activeBatchReleaseListeners.forEach((listener) => listener());
  };

  const acquire = (): Promise<void> => {
    if (released || !isSessionActive()) {
      release();
      return Promise.resolve();
    }
    if (acquirePromise) return acquirePromise;

    const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
    if (locks?.request) {
      acquirePromise = new Promise<void>((resolveReady) => {
        let settled = false;
        const ready = () => {
          if (!settled) {
            settled = true;
            resolveAcquire = undefined;
            resolveReady();
          }
        };
        const onLockError = () => {
          if (released || !isSessionActive()) {
            release();
            ready();
            return;
          }
          activateLocalSession();
          openChannelResponder();
          markLockless();
          ready();
        };
        resolveAcquire = ready;
        try {
          void Promise.resolve(
            locks.request(getActiveBatchLockName(owner), { mode: "shared" }, () => {
              if (released || !isSessionActive()) {
                release();
                ready();
                return Promise.resolve();
              }
              activateLocalSession();
              return new Promise<void>((resolveHold) => {
                releaseWebLock = resolveHold;
                ready();
              });
            })
          ).catch(onLockError);
        } catch {
          onLockError();
        }
      });
    } else {
      activateLocalSession();
      openChannelResponder();
      acquirePromise = Promise.resolve();
    }
    return acquirePromise;
  };

  try {
    return await run({ acquire, release });
  } finally {
    release();
  }
}

export function subscribeToPendingGmsolSubmissions(listener: () => void) {
  pendingSubmissionListeners.add(listener);
  if (typeof window === "undefined") {
    return () => {
      pendingSubmissionListeners.delete(listener);
    };
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === GMSOL_PENDING_SUBMISSIONS_LOCAL_STORAGE_KEY) {
      listener();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    pendingSubmissionListeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

// A fresh Storage re-reads localStorage, so reads see other tabs and the read-back before broadcast proves the write.
const createPendingSubmissionsStorage = () =>
  new Storage<Record<string, PendingGmsolSubmission | undefined>>(GMSOL_PENDING_SUBMISSIONS_LOCAL_STORAGE_KEY);
const getPendingSubmissionKey = (owner: string) => `${SOLANA_NETWORK_ID}:${owner}`;

export function getPendingGmsolSubmission(owner: string) {
  return createPendingSubmissionsStorage().get(getPendingSubmissionKey(owner));
}

// With undefined, removes the owner's record whichever flow wrote it.
export function setPendingGmsolSubmission(
  owner: string,
  pending: (PendingGmsolSubmission & { origin: GmsolSubmissionOrigin | undefined }) | undefined
) {
  createPendingSubmissionsStorage().set(getPendingSubmissionKey(owner), pending);
  // Runs between the record and its broadcast: a UI listener failure must not abort the send.
  pendingSubmissionListeners.forEach((listener) => {
    try {
      listener();
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error("Pending Solana submission listener failed", error);
    }
  });
}

// Removes the record only while it still holds this signature, so it never removes a record another flow wrote.
export function clearPendingGmsolSubmission(owner: string, signature: string) {
  if (getPendingGmsolSubmission(owner)?.signature === signature) setPendingGmsolSubmission(owner, undefined);
}

function parsePreparation({ confirmedSignatures, wrappedLamports }: PendingGmsolSubmission) {
  if (confirmedSignatures === undefined && wrappedLamports === undefined) return undefined;
  if (!Array.isArray(confirmedSignatures) || !confirmedSignatures.length || typeof wrappedLamports !== "string") {
    throw new Error("Malformed pending submission");
  }
  return {
    signatures: confirmedSignatures.map((value) => solanaSignature(value)),
    wrappedLamports: BigInt(wrappedLamports),
  };
}

function parseOwnWrapLamports({ ownWrapLamports }: PendingGmsolSubmission) {
  if (ownWrapLamports === undefined) return undefined;
  if (typeof ownWrapLamports !== "string") throw new Error("Malformed pending submission");
  return BigInt(ownWrapLamports);
}

/**
 * A missing status proves nothing until the blockhash has expired at a finalized block;
 * an RPC failure never proves anything.
 */
export async function reconcileGmsolSubmission(
  owner: string,
  observer?: {
    shouldCheck?: (signature: string) => boolean;
    onChecking?: (record: PendingGmsolSubmission) => void;
    refreshErrors: unknown[];
  }
) {
  const pending = getPendingGmsolSubmission(owner);
  if (!pending || observer?.shouldCheck?.(pending.signature) === false) return undefined;
  if (observer?.onChecking) {
    try {
      // Observe this read, not the caller's earlier snapshot; keep the observer out of the RPC's input.
      observer.onChecking(structuredClone(pending));
    } catch (error) {
      observer.refreshErrors.push(error);
    }
  }
  if (!getIsSolanaNetworkEnabled()) throw new GmsolPendingSubmissionError({ pendingSignature: pending.signature });
  let status;
  let preparation;
  let ownWrapLamports;
  try {
    const { value } = await fetchSolanaSignatureStatus({
      rpc: getSolanaRpc(),
      signature: solanaSignature(pending.signature),
    });
    status = value[0];
    const lastValidBlockHeight =
      pending.lastValidBlockHeight === undefined ? undefined : BigInt(pending.lastValidBlockHeight);
    preparation = parsePreparation(pending);
    ownWrapLamports = parseOwnWrapLamports(pending);
    if (!status) {
      const recheck = await recheckSolanaTransactionExpiry(pending.signature, lastValidBlockHeight);
      if (recheck.expired) return { ...pending, preparation, ownWrapLamports, expired: true as const };
      status = recheck.status ?? status;
    }
  } catch (parentError) {
    throw new GmsolPendingSubmissionError({ pendingSignature: pending.signature, parentError });
  }
  if (!status || !isSolanaStatusConfirmed(status)) {
    throw new GmsolPendingSubmissionError({ pendingSignature: pending.signature });
  }
  return {
    ...pending,
    preparation,
    ownWrapLamports,
    expired: false as const,
    failure:
      status.err === null
        ? undefined
        : {
            error: status.err,
            logs: await fetchSolanaTransactionLogs({
              rpc: getSolanaRpc(),
              signature: solanaSignature(pending.signature),
              error: status.err,
            }),
          },
    slot: status.slot,
  };
}

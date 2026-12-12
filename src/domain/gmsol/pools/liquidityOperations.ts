import { t } from "@lingui/macro";

import { getIsSolanaNetworkEnabled } from "config/ab";
import { getSolanaRpcUrl } from "config/rpc";
import { solanaSubmissionGate } from "lib/solana/submissionGate";
import { solanaActiveSession, type ActiveSolanaSession } from "lib/wallets/activeSolanaSession";

import { getGmsolLiquidityErrorMessage } from "./liquidityErrorMessage";
import { GmsolLiquidityError } from "./liquidityErrors";
import { showGmsolLiquidityNotification } from "./liquidityNotifications";
import {
  clearGmsolLiquiditySubmission,
  confirmLiquidityPreparation,
  toPreparedLiquiditySubmission,
  getGmsolLiquiditySubmission,
  GmsolLiquidityPendingError,
  reconcileGmsolLiquiditySubmission,
  saveGmsolLiquiditySubmission,
  type GmsolLiquiditySubmission,
} from "./liquiditySubmission";
import { poolHoldingsSlotTracker } from "./PoolHoldingsSlotTracker";
import type { prepareGmsolLiquidityTransactions } from "./prepareLiquidityTransactions";
import { sendGmsolLiquidityTransactions } from "./sendLiquidityTransactions";
import { fetchGmsolLiquidityRequestOutcome, type GmsolLiquidityRequestIdentity } from "./trackLiquidityRequest";

type Stage =
  | "idle"
  | "simulating"
  | "signing"
  | "confirming"
  | "unknown"
  | "dismissed"
  | "executionPending"
  | "completed"
  | "cancelled"
  // Recovery only: older clients could confirm setup separately from the request.
  | "prepared"
  | "failed";
export type LiquidityOperation = {
  stage: Stage;
  busy: boolean;
  submission: GmsolLiquiditySubmission | undefined;
  error: string | undefined;
  completedIntent: string | undefined;
  failedIntent?: string;
  terminalSignature?: string;
  creationSignature?: string;
  terminalIdentity?: GmsolLiquidityRequestIdentity;
};
const EMPTY: LiquidityOperation = {
  stage: "idle",
  busy: false,
  submission: undefined,
  error: undefined,
  completedIntent: undefined,
};

// View lifetime never owns a broadcast request. All pool entry points subscribe to
// one owner-scoped operation, while the shared gate serializes wallet prompts with orders.
export class LiquidityOperations {
  private operations = new Map<string, LiquidityOperation>();
  private listeners = new Set<() => void>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private checking = new Map<string, Promise<boolean>>();
  private refreshers = new Map<string, () => Promise<unknown>>();
  private intents = new Map<string, string>();
  private notifications = new Map<
    string,
    { request: string; session: NonNullable<ReturnType<typeof solanaActiveSession.getSession>> }
  >();

  get(owner: string | undefined) {
    return owner ? this.operations.get(owner) ?? EMPTY : EMPTY;
  }
  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  update(owner: string, next: Partial<LiquidityOperation>) {
    this.operations.set(owner, { ...this.get(owner), ...next });
    this.listeners.forEach((listener) => listener());
  }
  setGlobalError(owner: string, error: string) {
    const state = this.get(owner);
    this.update(owner, {
      error,
      failedIntent: undefined,
      terminalIdentity: state.stage === "failed" ? undefined : state.terminalIdentity,
    });
  }
  read(owner: string) {
    const submission = getGmsolLiquiditySubmission(owner);
    this.update(owner, { submission });
    const session = solanaActiveSession.getSession();
    const notification = this.notifications.get(owner);
    if (
      getIsSolanaNetworkEnabled() &&
      session?.owner === owner &&
      submission?.kind === "request" &&
      submission.signature &&
      submission.identity &&
      (notification?.request !== submission.request || notification.session !== session)
    ) {
      this.notifications.set(owner, { request: submission.request, session });
      showGmsolLiquidityNotification({ operations: this, identity: submission.identity, session });
    }
    return submission;
  }
  restore(owner: string, refresh: () => Promise<unknown>) {
    this.refreshers.set(owner, refresh);
    try {
      const submission = this.read(owner);
      if (submission) {
        if (!submission.signature) this.update(owner, { stage: "prepared" });
        else {
          this.update(owner, { stage: "confirming" });
          this.schedule(owner);
        }
      }
    } catch (error) {
      this.setGlobalError(owner, getGmsolLiquidityErrorMessage(error));
    }
  }
  schedule(owner: string) {
    if (this.timers.has(owner)) return;
    this.timers.set(
      owner,
      setTimeout(() => {
        this.timers.delete(owner);
        void this.check(owner);
      }, 5000)
    );
  }
  async refresh(owner: string) {
    try {
      await this.refreshers.get(owner)?.();
    } catch (error) {
      this.setGlobalError(owner, t`Pool balances could not be refreshed. Please refresh the page.`);
    }
  }
  check(owner: string): Promise<boolean> {
    const current = this.checking.get(owner);
    if (current) return current;
    const checking = this.checkPending(owner).finally(() => {
      this.checking.delete(owner);
      if (this.get(owner).submission?.signature) this.schedule(owner);
    });
    this.checking.set(owner, checking);
    return checking;
  }
  private async checkPending(owner: string): Promise<boolean> {
    if (this.get(owner).busy) return false;
    if (!getIsSolanaNetworkEnabled() || document.visibilityState === "hidden") {
      this.schedule(owner);
      return false;
    }
    const rpcUrl = getSolanaRpcUrl();
    let before: GmsolLiquiditySubmission | undefined;
    try {
      before = getGmsolLiquiditySubmission(owner);
      if (!before) {
        this.update(owner, { submission: undefined });
        return false;
      }
      const outcome =
        before.kind === "request" && before.identity
          ? await fetchGmsolLiquidityRequestOutcome(before.identity, before.signature)
          : undefined;
      const current = getGmsolLiquiditySubmission(owner);
      if (current?.request !== before.request || current.signature !== before.signature || getSolanaRpcUrl() !== rpcUrl)
        return false;
      if (outcome && outcome.status !== "pending") {
        poolHoldingsSlotTracker.requireSlot(owner, outcome.slot, rpcUrl);
        clearGmsolLiquiditySubmission(owner, before.request);
        this.update(owner, {
          stage: outcome.status,
          terminalSignature: outcome.signature,
          creationSignature: before.signature,
          terminalIdentity: before.identity,
          completedIntent: this.intents.get(owner),
          error:
            outcome.status === "cancelled"
              ? t`Pool transaction cancelled. Please review your balances before retrying.`
              : undefined,
        });
        this.intents.delete(owner);
        await this.refresh(owner);
        this.read(owner);
        return true;
      }
      const result = await reconcileGmsolLiquiditySubmission(owner);
      const latest = getGmsolLiquiditySubmission(owner);
      if (
        !result ||
        latest?.request !== before.request ||
        latest.signature !== before.signature ||
        getSolanaRpcUrl() !== rpcUrl
      )
        return false;
      if ("slot" in result && result.slot !== undefined)
        poolHoldingsSlotTracker.requireSlot(owner, result.slot, rpcUrl);
      if (result.status === "prepared") this.update(owner, { stage: "prepared" });
      else if (result.status === "failed" || result.status === "expired") {
        if (result.confirmedSignatures?.length) {
          saveGmsolLiquiditySubmission(toPreparedLiquiditySubmission(result));
          this.update(owner, { stage: "prepared" });
        } else {
          clearGmsolLiquiditySubmission(owner, result.request);
          this.update(owner, {
            stage: "failed",
            failedIntent: this.intents.get(owner),
            terminalIdentity: result.identity,
          });
          this.intents.delete(owner);
        }
        this.update(owner, {
          error:
            result.status === "failed"
              ? t`Pool transaction failed on chain`
              : t`Pool transaction expired before it landed`,
        });
        await this.refresh(owner);
      } else if (result.status === "unknown") {
        this.update(owner, { stage: "unknown", error: undefined });
      } else if (result.kind === "prepare") {
        saveGmsolLiquiditySubmission(confirmLiquidityPreparation(result));
        this.update(owner, { stage: "prepared" });
        await this.refresh(owner);
      } else if (outcome) {
        this.update(owner, {
          stage:
            result.status === "confirmed" || result.confirmedRequestSlot !== undefined
              ? "executionPending"
              : "confirming",
          error:
            outcome.historyComplete === false
              ? t`Pool transaction history is still synchronizing. Check status again.`
              : undefined,
        });
      }
      this.read(owner);
      return true;
    } catch (error) {
      // Storage may have changed in another tab before this runtime reads it.
      if (getSolanaRpcUrl() !== rpcUrl) return false;
      let current: GmsolLiquiditySubmission | undefined;
      try {
        current = getGmsolLiquiditySubmission(owner);
      } catch (storageError) {
        this.setGlobalError(owner, getGmsolLiquidityErrorMessage(storageError));
        return false;
      }
      if (before && (current?.request !== before.request || current.signature !== before.signature)) return false;
      if (error instanceof GmsolLiquidityPendingError) this.update(owner, { stage: "confirming", error: undefined });
      else this.setGlobalError(owner, getGmsolLiquidityErrorMessage(error));
      return false;
    }
  }
  async dismissUnknown({
    submission,
    session,
  }: {
    submission: GmsolLiquiditySubmission;
    session: ActiveSolanaSession;
  }) {
    const owner = submission.owner;
    if (
      !getIsSolanaNetworkEnabled() ||
      !solanaActiveSession.getIsCurrent(session) ||
      session.owner !== owner ||
      this.get(owner).busy
    )
      return false;
    if (!(await this.check(owner))) return false;
    const current = getGmsolLiquiditySubmission(owner);
    if (
      !getIsSolanaNetworkEnabled() ||
      !solanaActiveSession.getIsCurrent(session) ||
      this.get(owner).busy ||
      this.get(owner).stage !== "unknown" ||
      current?.request !== submission.request ||
      current.signature !== submission.signature
    )
      return false;
    clearGmsolLiquiditySubmission(owner, submission.request);
    const timer = this.timers.get(owner);
    if (timer !== undefined) clearTimeout(timer);
    this.timers.delete(owner);
    this.intents.delete(owner);
    this.update(owner, {
      ...EMPTY,
      busy: true,
      stage: "dismissed",
      terminalIdentity: submission.identity,
      creationSignature: submission.signature,
      terminalSignature: undefined,
      failedIntent: undefined,
    });
    await this.refresh(owner);
    this.update(owner, { busy: false });
    return true;
  }
  async submit(
    plan: Awaited<ReturnType<typeof prepareGmsolLiquidityTransactions>>,
    intent: string,
    isIntentCurrent: () => boolean
  ) {
    const owner = plan.owner;
    const session = solanaActiveSession.getSession();
    if (!session || session.owner !== owner || this.get(owner).busy) return;
    const release = solanaSubmissionGate.acquire(session);
    if (!release) {
      this.setGlobalError(owner, t`Another Solana transaction is awaiting the wallet`);
      return;
    }
    try {
      const pending = this.read(owner);
      if (pending) {
        release();
        this.update(owner, {
          stage: pending.signature ? "confirming" : "prepared",
          error: new GmsolLiquidityPendingError(pending).message,
        });
        if (pending.signature) this.schedule(owner);
        return;
      }
    } catch (error) {
      release();
      this.setGlobalError(owner, getGmsolLiquidityErrorMessage(error));
      return;
    }
    this.intents.set(owner, intent);
    this.update(owner, {
      busy: true,
      error: undefined,
      completedIntent: undefined,
      failedIntent: undefined,
      terminalSignature: undefined,
      creationSignature: undefined,
      terminalIdentity: undefined,
    });
    try {
      await sendGmsolLiquidityTransactions({
        plan,
        isCurrentSession: () => solanaActiveSession.getSession() === session,
        isIntentCurrent,
        signTransaction: async (bytes) => {
          const signer = solanaActiveSession.getSigner();
          if (!signer || solanaActiveSession.getSession() !== session)
            throw new GmsolLiquidityError("session", "Connected Solana wallet changed");
          return signer(bytes);
        },
        onProgress: ({ stage }) => {
          this.update(owner, { stage });
          this.read(owner);
        },
      });
      this.update(owner, { stage: "executionPending" });
      this.read(owner);
      await this.refresh(owner);
    } catch (error) {
      this.update(owner, { error: getGmsolLiquidityErrorMessage(error) });
      try {
        const pending = this.read(owner);
        this.update(owner, {
          stage: pending ? (pending.signature ? "confirming" : "prepared") : "failed",
          failedIntent: pending ? undefined : intent,
        });
      } catch (storageError) {
        this.setGlobalError(owner, getGmsolLiquidityErrorMessage(storageError));
      }
    } finally {
      release();
      this.update(owner, { busy: false });
      if (this.get(owner).submission?.signature) this.schedule(owner);
    }
  }
  acknowledge(owner: string, request: string) {
    const submission = getGmsolLiquiditySubmission(owner);
    if (this.get(owner).busy || !submission || submission.signature || submission.request !== request) return;
    clearGmsolLiquiditySubmission(owner, request);
    this.update(owner, { stage: "idle", error: undefined, submission: undefined });
    void this.refresh(owner);
  }
}

export const liquidityOperations = new LiquidityOperations();

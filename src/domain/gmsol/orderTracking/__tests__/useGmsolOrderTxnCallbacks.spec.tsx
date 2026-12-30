import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { isJsonRpcPayload, type RpcTransport } from "@solana/kit";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { toast, ToastContainer, type ToastTransitionProps } from "react-toastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setAbFlagEnabled } from "config/ab";
import { setIsSolanaNetworkSelected } from "config/solanaNetwork";
import { GmxSdkProvider } from "context/GmxSdkContext/GmxSdkContext";
import {
  createPreparedSubmissionError,
  GmsolPendingSubmissionError,
  GmsolSignatureExpiredError,
  GmsolSubmissionExpiredError,
  GmsolTransactionError,
} from "domain/gmsol/transactions/errors";
import { gmsolOrderSubmitter } from "domain/gmsol/transactions/GmsolOrderSubmitter";
import {
  getPendingGmsolSubmission,
  setPendingGmsolSubmission,
  type GmsolSubmissionOrigin,
  type PendingGmsolBatchRemainder,
} from "domain/gmsol/transactions/pendingSubmission";
import {
  checkGmsolOrderTxn,
  type GmsolOrderTxnCallback,
  type GmsolOrderTxnCtx,
  type GmsolTxnConfirmedParams,
  type GmsolTxnSentParams,
} from "domain/gmsol/transactions/sendGmsolOrderTxn";
import { metrics } from "lib/metrics/Metrics";
import { solanaActiveSession } from "lib/solana/activeSession";
import { createSolanaRpcClient, SolanaRpcTracker } from "lib/solana/rpc";
import { TxnEventBuilder } from "lib/transactions/types";
import { GmxApiSdk } from "sdk/clients/v2";
import { OrderType } from "sdk/utils/orders/types";

import * as createdOrders from "../getCreatedOrderActions";
import { gmsolOrderNotifications } from "../GmsolOrderNotificationStore";
import * as lifecycle from "../readOrderLifecycle";
import { useGmsolOrderTxnCallbacks } from "../useGmsolOrderTxnCallbacks";
import * as tracking from "../watchSubmittedOrders";
// Mainnet receipts captured on 2026-12-09; only slot/version, transaction and event metadata are retained.
import v1Creation from "./__fixtures__/keeper-v1-creation.json";
import v1Execution from "./__fixtures__/keeper-v1-receipt.json";
import { readFixtureOrderCreation, readFixtureReceipt } from "./orderEventFixtures";

const { receipt: creationReceipt, ...creation } = readFixtureOrderCreation(0);
const executionReceipt = readFixtureReceipt(1);
const { receipt: otherCreationReceipt, ...otherCreation } = readFixtureOrderCreation(2);
const cancellationReceipt = readFixtureReceipt(3);
const otherSignature = otherCreation.signature;

// The real container delivers onClose synchronously, without relying on a CSS animation in the test DOM.
function WithoutAnimation({ children, isIn, done }: ToastTransitionProps) {
  useEffect(() => {
    if (!isIn) done();
  }, [done, isIn]);
  return <>{children}</>;
}

function mount(onNativePayWrapped?: (origin: GmsolSubmissionOrigin | undefined) => boolean) {
  let callback!: GmsolOrderTxnCallback;
  const ids: number[] = [];
  function Probe() {
    callback = useGmsolOrderTxnCallbacks({ onNativePayWrapped });
    useEffect(
      () =>
        toast.onChange(({ status, id }) => {
          if (status === "added" && typeof id === "number") ids.push(id);
        }),
      []
    );
    return <ToastContainer transition={WithoutAnimation} />;
  }
  render(
    <I18nProvider i18n={i18n}>
      <GmxSdkProvider>
        <Probe />
      </GmxSdkProvider>
    </I18nProvider>
  );
  return {
    callback,
    emit: (event: Parameters<GmsolOrderTxnCallback>[0]) => act(() => callback(event)),
    state: () => gmsolOrderNotifications.getNotification(ids[ids.length - 1]),
    ids,
  };
}

function events({
  step,
  ...overrides
}: Omit<Partial<GmsolOrderTxnCtx>, "step"> & { step?: Partial<GmsolOrderTxnCtx["step"]> } = {}) {
  return new TxnEventBuilder<GmsolOrderTxnCtx, GmsolTxnSentParams, GmsolTxnConfirmedParams>({
    batchId: "batch",
    origin: "tradebox",
    session: solanaActiveSession.getSession()!,
    step: { index: 0, count: 1, operation: "create", titles: [], entries: [], trackExecution: true, ...step },
    transaction: undefined,
    ...overrides,
  });
}

// Only the I/O is replaced. The RPC client, receipt decoder, watcher, account refresh and toast store are real.
function replayOrderRpc() {
  const histories = new Map([
    [creation.orderAddresses[0], [executionReceipt, creationReceipt]],
    [otherCreation.orderAddresses[0], [cancellationReceipt, otherCreationReceipt]],
  ]);
  const receipts = [...histories.values()].flat();
  const receiptReads: string[] = [];
  async function transport<T>({ payload, signal }: Parameters<RpcTransport>[0]): Promise<T> {
    signal?.throwIfAborted();
    if (!isJsonRpcPayload(payload) || !Array.isArray(payload.params) || !("id" in payload)) {
      throw new Error("Invalid recorded RPC request");
    }
    const { method, params } = payload;
    let result: unknown;
    if (method === "getSignatureStatuses" && params[0][0] === creation.signature) {
      result = {
        context: { slot: creation.slot },
        value: [{ slot: creation.slot, confirmationStatus: "confirmed", confirmations: 1, err: null }],
      };
    } else if (method === "getSignaturesForAddress") {
      result = histories
        .get(params[0])
        ?.map(({ transaction, slot }) => ({ signature: transaction.signatures[0], slot, err: null }));
    } else if (method === "getTransaction") {
      receiptReads.push(params[0]);
      result = receipts.find(({ transaction }) => transaction.signatures[0] === params[0]);
    }
    if (!result) throw new Error(`Unexpected replay request: ${method} ${params[0]}`);
    return { jsonrpc: "2.0", id: "replay", result } as T;
  }
  vi.spyOn(SolanaRpcTracker.prototype, "getRpc").mockReturnValue(createSolanaRpcClient(transport));
  return receiptReads;
}

function observeOrderTracking() {
  const receiptReads = replayOrderRpc();
  const watch = vi.spyOn(tracking, "watchSubmittedOrders");
  const refreshes: [string, number | undefined][] = [];
  const readAccount = async ({ address, minContextSlot, onResponse }: Parameters<GmxApiSdk["fetchOrders"]>[0]) => {
    refreshes.push([address, minContextSlot]);
    onResponse?.({ slot: Number(address === creation.owner ? executionReceipt.slot : cancellationReceipt.slot) });
    return [];
  };
  vi.spyOn(GmxApiSdk.prototype, "fetchOrders").mockImplementation(readAccount);
  vi.spyOn(GmxApiSdk.prototype, "fetchPositionsInfo").mockImplementation(readAccount);
  return { watch, refreshes, receiptReads };
}

beforeEach(() => {
  i18n.load("en", {});
  i18n.activate("en");
  setAbFlagEnabled("solanaNetwork", true);
  setIsSolanaNetworkSelected(true);
  solanaActiveSession.publishWallet({ address: creation.owner, signTransaction: undefined });
});
afterEach(() => {
  act(() => solanaActiveSession.publishWallet(undefined));
  cleanup();
  setPendingGmsolSubmission(creation.owner, undefined);
  setIsSolanaNetworkSelected(false);
  setAbFlagEnabled("solanaNetwork", false);
  vi.restoreAllMocks();
});

describe("GMSOL order notifications from transaction events", () => {
  it("uses the GMX card throughout market order submission and execution", async () => {
    const { refreshes } = observeOrderTracking();
    const { emit, ids } = mount();
    const order = events({
      step: {
        titles: [
          {
            txnType: "create",
            orderType: OrderType.MarketIncrease,
            isLong: true,
            isTwap: false,
            sizeDeltaUsd: 12n * 10n ** 30n,
            initialCollateralDeltaAmount: 0n,
            minOutputAmount: 0n,
            shouldUnwrapNativeToken: false,
            marketInfo: undefined,
            initialCollateralToken: undefined,
            targetCollateralToken: undefined,
          },
        ],
      },
    });

    emit(order.Submitted());
    const card = screen.getByRole("alert").closest(".Toastify__toast");
    expect(card?.classList.contains("Toastify__toast--success")).toBe(true);
    expect(card?.textContent).toContain("Sending order request...");
    expect(
      screen.getByText("Fulfilling order request...").parentElement?.querySelector("[aria-hidden=true]")
    ).not.toBeNull();

    emit(order.Confirmed({ ...creation, trackingRequest: creation }));
    expect(screen.getByRole("alert").closest(".Toastify__toast")).toBe(card);
    expect(card?.classList.contains("Toastify__toast--success")).toBe(true);
    expect(card?.textContent).toContain("Order request sent");
    expect(screen.getByText("Fulfilling order request...").parentElement?.querySelector(".spin")).not.toBeNull();

    await screen.findByText("Order filled");
    expect(screen.getByRole("alert").closest(".Toastify__toast")).toBe(card);
    expect(card?.classList.contains("Toastify__toast--success")).toBe(true);
    expect(ids).toHaveLength(1);
    await waitFor(() => expect(refreshes).toHaveLength(2));

    emit(events({ batchId: "failed", step: { titles: order.Submitted().data.step.titles } }).Submitted());
    emit(events({ batchId: "failed" }).Error(new GmsolSignatureExpiredError()));
    await waitFor(() =>
      expect(screen.getByText("Order request failed").closest(".Toastify__toast--error")).not.toBeNull()
    );
  });

  it("recognizes the real v1 keeper execution and refreshes the account TRD-72", async () => {
    const owner = "3AJ51G2X6ah3mkxt7PcEfqXduJjCcBut2TjxJCEEpSjd";
    const request = {
      owner,
      signature: v1Creation.transaction.signatures[0],
      slot: BigInt(v1Creation.slot),
      orderAddresses: ["HK74ehezJehW8JkB2crzr34NZTwdFiy2aVLwMf4LoTrW"],
    };
    const client = createSolanaRpcClient(async <T,>({ payload }: Parameters<RpcTransport>[0]) => {
      if (!isJsonRpcPayload(payload)) throw new Error("Expected RPC payload");
      const params = payload.params as [string, { maxSupportedTransactionVersion?: number }];
      const receipts = [v1Execution, v1Creation];
      const result =
        payload.method === "getSignaturesForAddress"
          ? receipts.map((r) => ({ signature: r.transaction.signatures[0], slot: r.slot, err: null }))
          : receipts.find((r) => r.transaction.signatures[0] === params[0]);
      if (!result) throw new Error("Unexpected RPC request");
      if (payload.method === "getTransaction" && params[1].maxSupportedTransactionVersion !== 1)
        return {
          jsonrpc: "2.0",
          id: "replay",
          error: { code: -32015, message: "Unsupported transaction version" },
        } as T;
      return { jsonrpc: "2.0", id: "replay", result } as T;
    });
    vi.spyOn(SolanaRpcTracker.prototype, "getRpc").mockReturnValue(client);
    const refresh = vi.spyOn(GmxApiSdk.prototype, "fetchOrders").mockResolvedValue([]);
    vi.spyOn(GmxApiSdk.prototype, "fetchPositionsInfo").mockResolvedValue([]);
    act(() => solanaActiveSession.publishWallet({ address: owner, signTransaction: undefined }));
    const { emit, state } = mount();
    const e = events();
    emit(e.Submitted());
    emit(e.Confirmed({ ...request, trackingRequest: request }));
    await waitFor(() =>
      expect(state()).toMatchObject({
        execution: "executed",
        isTracking: false,
        executionSignature: v1Execution.transaction.signatures[0],
      })
    );
    expect(refresh.mock.calls.some(([args]) => args.address === owner && args.minContextSlot === 479198497)).toBe(true);
  });

  it.each([
    ["before send", new Error("before send"), false, "failed", undefined],
    ["accepted", new Error("accepted"), true, "unknown", undefined],
    ["submission expired", new GmsolSubmissionExpiredError(creation.signature), true, "failed", "expired"],
    ["signature expired", new GmsolSignatureExpiredError(), false, "failed", "signatureExpired"],
  ] as const)("keeps only conclusive failure evidence: %s", async (_, error, sent, submission, failure) => {
    const { emit, state } = mount();
    const report = vi.spyOn(metrics, "pushError");
    const e = events();
    emit(e.Submitted());
    if (sent) emit(e.Sent({ type: "solana", signature: creation.signature }));
    expect(state()).toMatchObject({ submission: "sending", signatures: [] });
    emit(e.Error(error));
    expect(state()).toMatchObject({
      submission,
      signatures: submission === "unknown" || failure === "expired" ? [creation.signature] : [],
      failure,
    });
    if (failure === "signatureExpired") {
      expect(await screen.findByText("The transaction expired and was not sent. Please try again.")).toBeDefined();
    }
    expect(report.mock.calls).toEqual([[error, "solana.order"]]);
  });

  it.each([
    ["tradebox", 7n, "current", "paySetToWsol"],
    ["editCollateral", 7n, "current", "prepared"],
    [undefined, 7n, "current", "prepared"],
    ["tradebox", 0n, "current", "prepared"],
    ["tradebox", 7n, "no handler", "prepared"],
    ["tradebox", 7n, "ended", undefined],
  ] as const)("routes prepared Pay by record origin: %s, %s, %s", (origin, wrappedLamports, mode, failure) => {
    const origins: (GmsolSubmissionOrigin | undefined)[] = [];
    const onWrapped = (recordOrigin: GmsolSubmissionOrigin | undefined) => {
      origins.push(recordOrigin);
      return recordOrigin === "tradebox";
    };
    const { emit, state, ids } = mount(mode === "no handler" ? undefined : onWrapped);
    const e = events({ origin });
    const report = vi.spyOn(metrics, "pushError");
    emit(e.Submitted());
    if (mode === "ended") {
      act(() => solanaActiveSession.publishWallet(undefined));
      act(() => solanaActiveSession.publishWallet({ address: creation.owner, signTransaction: undefined }));
      emit(e.Submitted()); // even a late toast opener has the old identity
    }
    const error = createPreparedSubmissionError({
      parentError: new Error("prepared"),
      confirmedSignatures: [creation.signature],
      wrappedLamports,
    });
    emit(e.Error(error));
    expect(ids).toHaveLength(1);
    expect(origins).toEqual(wrappedLamports > 0n && mode === "current" ? [origin] : []);
    if (mode === "ended") expect(state()).toBeUndefined();
    else expect(state()).toMatchObject({ submission: "failed", failure, signatures: [creation.signature] });
    expect(report.mock.calls).toEqual([[error, "solana.order"]]);
  });

  it("reports a throwing Pay handler separately from the reconciled preparation that called it", async () => {
    replayOrderRpc();
    setPendingGmsolSubmission(creation.owner, {
      signature: creation.signature,
      orderAddresses: [],
      operation: "prepare",
      origin: "tradebox",
      ownWrapLamports: "7",
    });
    const handlerError = new Error("Pay handler failed");
    const callbackErrors: unknown[] = [];
    const { callback, state } = mount((origin) => {
      expect(origin).toBe("tradebox");
      throw handlerError;
    });
    const report = vi.spyOn(metrics, "pushError");
    await act(async () => {
      const confirmed = await checkGmsolOrderTxn({
        origin: "close",
        target: { positionKey: undefined, orderKey: undefined },
        acquire: (request) =>
          gmsolOrderSubmitter.acquire({
            ...request,
            onConfirmed: () => {
              throw new Error("A preparation is not a placed order");
            },
          }),
        callback,
        onCallbackError: (error) => callbackErrors.push(error),
      });
      expect(confirmed).toBe(false);
    });
    expect(getPendingGmsolSubmission(creation.owner)).toBeUndefined();
    expect(state()).toMatchObject({ submission: "failed", failure: "prepared", signatures: [creation.signature] });
    expect(callbackErrors).toEqual([handlerError]);
    expect(report.mock.calls).toEqual([[expect.any(GmsolTransactionError), "solana.order"]]);
  });

  it.each([
    ["visible", true],
    ["dismissed", true],
    ["visible", false],
    ["dismissed", false],
    ["later unknown", true],
  ] as const)("consumes a terminal step once: %s, trackExecution=%s", async (outcome, trackExecution) => {
    const { watch, refreshes, receiptReads } = observeOrderTracking();
    const report = vi.spyOn(metrics, "pushError");
    const { emit, state, ids } = mount();
    const first = events({ transaction: { index: 0, count: 2 }, step: { trackExecution } });
    const last = events({ transaction: { index: 1, count: 2 }, step: { trackExecution } });
    emit(first.Submitted());
    const firstSignature = outcome === "later unknown" ? creation.signature : otherSignature;
    emit(first.Sent({ type: "solana", signature: firstSignature }));
    emit(
      first.Confirmed({
        signature: firstSignature,
        slot: creation.slot,
        trackingRequest: outcome === "later unknown" ? creation : undefined,
      })
    );
    expect(state()).toMatchObject({ submission: "sending", isTracking: false });
    if (outcome === "dismissed") act(() => toast.dismiss(ids[0]));
    const confirmed = last.Confirmed({ ...creation, trackingRequest: creation });
    let financialError: GmsolTransactionError | undefined;
    if (outcome === "later unknown") {
      emit(last.Sent({ type: "solana", signature: otherSignature }));
      financialError = new GmsolTransactionError({
        parentError: new Error("confirmation timed out"),
        errorContext: "pending",
        confirmedSignatures: [creation.signature],
        submittedSignatures: [creation.signature, otherSignature],
        pendingSignature: otherSignature,
        failedSignature: undefined,
        wrappedLamports: 0n,
        trackingRequests: [{ ...creation, owner: "other-owner" }, { ...creation, signature: otherSignature }, creation],
      });
      emit(last.Error(financialError));
    } else {
      emit(last.Sent({ type: "solana", signature: creation.signature }));
      emit(confirmed);
    }
    emit(confirmed);
    emit(last.Error(new Error("Already terminal")));
    expect(watch).toHaveBeenCalledTimes(trackExecution ? 1 : 0);
    expect(report.mock.calls).toEqual(financialError ? [[financialError, "solana.order"]] : []);
    if (trackExecution) {
      const floor = Number(executionReceipt.slot);
      await waitFor(() =>
        expect(refreshes).toEqual([
          [creation.owner, floor],
          [creation.owner, floor],
        ])
      );
      expect(receiptReads).toEqual([creation.signature, executionReceipt.transaction.signatures[0]]);
    } else {
      expect(receiptReads).toEqual([]);
      expect(refreshes).toEqual([]);
    }
    expect(ids).toHaveLength(1);
    if (outcome === "dismissed") {
      expect(state()).toBeUndefined();
    } else {
      expect(state()).toMatchObject({
        execution: trackExecution ? "executed" : "unresolved",
        executionSignature: trackExecution ? executionReceipt.transaction.signatures[0] : undefined,
        submission: outcome === "later unknown" ? "unknown" : "submitted",
        signatures: [firstSignature, outcome === "later unknown" ? otherSignature : creation.signature],
      });
    }
  });

  it("tracks distinct steps and batches and a second wallet's order, even when its step ID is reused", async () => {
    const { watch } = observeOrderTracking();
    const report = vi.spyOn(metrics, "pushError");
    const { emit, state, ids } = mount();
    const first = events({ batchId: "A", step: { index: 0, count: 2 } });
    const second = events({ batchId: "A", step: { index: 1, count: 2 } });
    const anotherBatch = events({ batchId: "B" });
    for (const step of [first, second, anotherBatch]) {
      emit(step.Submitted());
      emit(step.Confirmed({ ...creation, trackingRequest: creation }));
      await waitFor(() => expect(state()).toMatchObject({ execution: "executed", isTracking: false }));
    }
    act(() => solanaActiveSession.publishWallet({ address: otherCreation.owner, signTransaction: undefined }));
    const next = events({ batchId: "A" });
    emit(next.Submitted());
    emit(first.Confirmed({ ...creation, trackingRequest: creation }));
    emit(first.Error(new Error("Old completed session")));
    expect(state()).toMatchObject({ submission: "sending" });
    emit(next.Confirmed({ ...otherCreation, trackingRequest: otherCreation }));
    await waitFor(() => expect(state()).toMatchObject({ execution: "cancelled", isTracking: false }));
    expect(watch.mock.calls.map(([{ requests }]) => requests)).toEqual([
      [creation],
      [creation],
      [creation],
      [otherCreation],
    ]);
    expect(report).not.toHaveBeenCalled();
    expect(ids).toHaveLength(4);
  });

  it.each(["confirmed", "error"] as const)("only consumes the first stale terminal after dismissal: %s", (first) => {
    const { watch, receiptReads, refreshes } = observeOrderTracking();
    const report = vi.spyOn(metrics, "pushError");
    const wrapped: (GmsolSubmissionOrigin | undefined)[] = [];
    const { emit, state, ids } = mount((origin) => {
      wrapped.push(origin);
      return true;
    });
    const old = events();
    emit(old.Submitted());
    act(() => toast.dismiss(ids[0]));
    act(() => solanaActiveSession.publishWallet(undefined));
    act(() => solanaActiveSession.publishWallet({ address: creation.owner, signTransaction: undefined }));
    const current = events({ step: { trackExecution: false } });
    emit(current.Submitted());
    const confirmed = old.Confirmed({ ...creation, trackingRequest: creation });
    const error = createPreparedSubmissionError({
      parentError: new Error("Old account preparation confirmed"),
      confirmedSignatures: [creation.signature],
      wrappedLamports: 7n,
    });
    if (first === "confirmed") emit(confirmed);
    emit(old.Error(error));
    emit(confirmed);
    emit(old.Error(new Error("Already terminal")));
    expect(state()).toMatchObject({ submission: "sending" });
    emit(current.Confirmed({ ...creation, trackingRequest: creation }));
    expect(state()).toMatchObject({ submission: "submitted", signatures: [creation.signature] });
    expect(report.mock.calls).toEqual(first === "error" ? [[error, "solana.order"]] : []);
    expect(watch).not.toHaveBeenCalled();
    expect(receiptReads).toEqual([]);
    expect(refreshes).toEqual([]);
    expect(wrapped).toEqual([]);
    expect(ids).toHaveLength(2);
  });

  it.each([
    { outcome: "closed-without-position-trade" as const, expectedExecution: "executed" as const },
    { outcome: "cancelled" as const, expectedExecution: "cancelled" as const },
  ])("tracks MarketSwap $outcome through watchSubmittedOrders into the toast TRD-110", async ({
    outcome,
    expectedExecution,
  }) => {
    observeOrderTracking();
    const created = createdOrders.getCreatedOrderActions({ ...creation, receipt: creationReceipt });
    const marketSwapOrder = {
      ...created.orders[0],
      kind: "MarketSwap" as const,
      positionAddress: undefined,
    };
    vi.spyOn(createdOrders, "getCreatedOrderActions").mockReturnValue({
      orders: [marketSwapOrder],
      evidence: created.evidence,
    });
    vi.spyOn(lifecycle, "readOrderLifecycle").mockResolvedValue({
      action: marketSwapOrder,
      submission: "submitted",
      execution: outcome,
      closure: "closed",
      removed: {
        signature: executionReceipt.transaction.signatures[0],
        event: {
          name: "OrderRemoved",
          outerIndex: 0,
          innerIndex: 0,
          fields: { slot: executionReceipt.slot },
        } as never,
      },
    });
    const { emit, state } = mount();
    const swap = events({ step: { operation: "swap", trackExecution: true } });
    emit(swap.Submitted());
    emit(swap.Confirmed({ ...creation, trackingRequest: creation }));
    await waitFor(() =>
      expect(state()).toMatchObject({
        execution: expectedExecution,
        executionSignature: executionReceipt.transaction.signatures[0],
        isTracking: false,
      })
    );
  });

  it("marks remaining batch steps as notSent on ambiguous TP and preserves batchRemainder on recovery check TRD-412", () => {
    const { emit, state } = mount();
    const baseTitle = {
      txnType: "create" as const,
      isLong: true,
      isTwap: false,
      sizeDeltaUsd: 100n,
      initialCollateralDeltaAmount: 0n,
      minOutputAmount: 0n,
      shouldUnwrapNativeToken: false,
      marketInfo: undefined,
      initialCollateralToken: undefined,
      targetCollateralToken: undefined,
    };
    const tpTitle = { ...baseTitle, orderType: OrderType.LimitDecrease };
    const slTitle = { ...baseTitle, orderType: OrderType.StopLossDecrease };
    const batchTitles = [tpTitle, slTitle];
    const tpEvent = events({
      hasUnsentBatchSteps: true,
      step: {
        index: 0,
        count: 2,
        titles: [tpTitle],
        batch: { titles: batchTitles, trackExecution: false },
      },
    });
    emit(tpEvent.Submitted());
    emit(
      tpEvent.Error(
        new GmsolTransactionError({
          parentError: new Error("504 Gateway Timeout"),
          errorContext: "sending",
          submittedSignatures: [],
          pendingSignature: creation.signature,
          failedSignature: undefined,
          confirmedSignatures: [],
          trackingRequests: [],
          wrappedLamports: 0n,
        })
      )
    );
    expect(state()?.stepStates).toEqual([{ submission: "unknown", signature: undefined }, { submission: "notSent" }]);

    const batchRemainder = { unsentCount: 1, unsentOrderKinds: ["StopLossDecrease" as const] };
    const recovery = events({
      batchId: "recovery-batch",
      automaticRecovery: true,
      batchRemainder,
      step: { trackExecution: false },
    });
    emit(recovery.Submitted());
    emit(recovery.Confirmed({ ...creation, trackingRequest: creation }));
    expect(state()).toMatchObject({
      submission: "submitted",
      signatures: [creation.signature],
      batchRemainder,
    });
  });

  it.each([
    {
      label: "unconfirmed TP in another tab",
      outcome: "pending" as const,
      batchRemainder: { unsentCount: 1, unsentOrderKinds: ["StopLossDecrease" as const] },
      expectedText: "Stop-Loss order may not have been sent. Check your orders.",
      isErrorToast: false,
    },
    {
      label: "confirmed TP with unsent SL creation",
      outcome: "confirmed" as const,
      batchRemainder: { unsentCount: 1, unsentOrderKinds: ["StopLossDecrease" as const] },
      expectedText: "Stop-Loss order was not created. Submit it separately to protect your position.",
      isErrorToast: true,
    },
    {
      label: "confirmed TP with unknown SL remainder",
      outcome: "confirmed" as const,
      isBatchRemainderUnknown: true,
      batchRemainder: { unsentCount: 1, unsentOrderKinds: ["StopLossDecrease" as const] },
      expectedText: "Stop-Loss order may not have been sent. Check your orders.",
      isErrorToast: false,
    },
    {
      label: "confirmed TP with unsent SL edit",
      outcome: "confirmed" as const,
      batchRemainder: { unsentCount: 1, unsentUpdateOrderKinds: ["StopLossDecrease" as const] },
      expectedText: "Stop-Loss order was not updated. Submit it separately to protect your position.",
      isErrorToast: true,
    },
    {
      label: "unconfirmed SL step after switch",
      outcome: "pending" as const,
      batchRemainder: { unsentCount: 0, hasConfirmedSteps: true, stepOrderKinds: ["StopLossDecrease" as const] },
      expectedText: "Stop-Loss order may not have been sent. Check your orders.",
      isErrorToast: false,
    },
    {
      label: "expired SL creation step after TP confirmed",
      outcome: "expired" as const,
      batchRemainder: { unsentCount: 0, hasConfirmedSteps: true, stepOrderKinds: ["StopLossDecrease" as const] },
      expectedText: "Stop-Loss order was not created. Submit it separately to protect your position.",
      isErrorToast: true,
      omitsNothingExecuted: true,
    },
    {
      label: "expired SL update step after TP confirmed",
      outcome: "expired" as const,
      batchRemainder: { unsentCount: 0, hasConfirmedSteps: true, stepUpdateOrderKinds: ["StopLossDecrease" as const] },
      expectedText: "Stop-Loss order was not updated. Submit it separately to protect your position.",
      isErrorToast: true,
      omitsNothingExecuted: true,
    },
    {
      label: "failed SL step on chain after TP confirmed",
      outcome: "failed" as const,
      batchRemainder: { unsentCount: 0, hasConfirmedSteps: true, stepOrderKinds: ["StopLossDecrease" as const] },
      expectedText: "Stop-Loss order was not created. Submit it separately to protect your position.",
      isErrorToast: true,
    },
    {
      label: "expired replacement cancel step after TP confirmed",
      outcome: "expired" as const,
      batchRemainder: { unsentCount: 0, hasConfirmedSteps: true, isStepCancel: true },
      expectedText: "1 signed cancellation was not sent; that order is still open.",
      isErrorToast: true,
      omitsNothingExecuted: true,
    },
  ])(
    "renders remainder detail for $label TRD-448",
    ({
      outcome,
      batchRemainder,
      isBatchRemainderUnknown,
      expectedText,
      isErrorToast,
      omitsNothingExecuted,
    }: {
      outcome: "pending" | "confirmed" | "expired" | "failed";
      batchRemainder: PendingGmsolBatchRemainder;
      isBatchRemainderUnknown?: boolean;
      expectedText: string;
      isErrorToast: boolean;
      omitsNothingExecuted?: boolean;
    }) => {
      const { emit } = mount();
      const recovery = events({
        batchId: `remainder-${labelToId(expectedText, `${outcome}-${Boolean(isBatchRemainderUnknown)}`)}`,
        automaticRecovery: true,
        batchRemainder,
        isBatchRemainderUnknown,
        step: { trackExecution: false },
      });
      emit(recovery.Submitted());
      if (outcome === "confirmed") {
        emit(recovery.Confirmed({ ...creation, trackingRequest: undefined }));
      } else if (outcome === "pending") {
        emit(recovery.Error(new GmsolPendingSubmissionError({ pendingSignature: creation.signature })));
      } else if (outcome === "expired") {
        emit(recovery.Error(new GmsolSubmissionExpiredError(creation.signature)));
      } else {
        emit(
          recovery.Error(
            createPreparedSubmissionError({
              parentError: new Error("The previous transaction failed."),
              confirmedSignatures: [],
              failedSignature: creation.signature,
              wrappedLamports: 0n,
            })
          )
        );
      }
      const detail = screen.getByText(expectedText);
      const toastEl = detail.closest(".Toastify__toast");
      expect(Boolean(toastEl?.classList.contains("Toastify__toast--error"))).toBe(isErrorToast);
      if (omitsNothingExecuted) {
        expect(toastEl?.textContent).toContain("The transaction expired before it landed.");
        expect(toastEl?.textContent).not.toContain("Nothing was executed.");
      }
    }
  );

  it("omits remainder detail when the final SL step confirmed TRD-448", () => {
    const { emit } = mount();
    const recovery = events({
      batchId: "remainder-final-sl-confirmed",
      automaticRecovery: true,
      batchRemainder: { unsentCount: 0, hasConfirmedSteps: true, stepOrderKinds: ["StopLossDecrease" as const] },
      step: { trackExecution: false },
    });
    emit(recovery.Submitted());
    emit(recovery.Confirmed({ ...creation, trackingRequest: undefined }));
    const status = screen.getByText("Order request sent");
    const toastEl = status.closest(".Toastify__toast");
    expect(Boolean(toastEl?.classList.contains("Toastify__toast--error"))).toBe(false);
    expect(toastEl?.textContent).not.toContain("Stop-Loss");
  });

  it("omits 'Nothing was executed.' when SL expires in the live batch toast after TP confirmed TRD-448", () => {
    const { emit } = mount();
    const baseTitle = {
      txnType: "create" as const,
      isLong: true,
      isTwap: false,
      sizeDeltaUsd: 100n,
      initialCollateralDeltaAmount: 0n,
      minOutputAmount: 0n,
      shouldUnwrapNativeToken: false,
      marketInfo: undefined,
      initialCollateralToken: undefined,
      targetCollateralToken: undefined,
    };
    const tpTitle = { ...baseTitle, orderType: OrderType.LimitDecrease };
    const slTitle = { ...baseTitle, orderType: OrderType.StopLossDecrease };
    const batchSummary = { titles: [tpTitle, slTitle], trackExecution: false };
    const tpStep = events({
      batchId: "live-batch-sl-expired",
      step: { index: 0, count: 2, titles: [tpTitle], trackExecution: false, batch: batchSummary },
    });
    const slStep = events({
      batchId: "live-batch-sl-expired",
      step: { index: 1, count: 2, titles: [slTitle], trackExecution: false, batch: batchSummary },
    });
    emit(tpStep.Submitted());
    emit(tpStep.Confirmed({ ...creation, trackingRequest: undefined }));
    emit(
      slStep.Error(
        new GmsolTransactionError({
          parentError: new GmsolSubmissionExpiredError("sl-expired-sig"),
          errorContext: "pending",
          submittedSignatures: [creation.signature],
          pendingSignature: undefined,
          failedSignature: undefined,
          confirmedSignatures: [creation.signature],
          trackingRequests: [],
          wrappedLamports: 0n,
        })
      )
    );
    const expiredText = screen.getByText("The transaction expired before it landed.");
    expect(expiredText.closest(".Toastify__toast")?.textContent).not.toContain("Nothing was executed.");
  });
});

function labelToId(text: string, outcome: string) {
  return `${outcome}-${text}-${Math.random()}`;
}

import { beforeEach, expect, it, vi } from "vitest";

import { OrderBatchEntryList, OrderTxnOrigin } from "domain/synthetics/orders/orderBatch";
import { TxnEventName } from "lib/transactions/types";
import { OrderType } from "sdk/utils/orders/types";

import type { GmsolOrderSubmission } from "../GmsolOrderSubmitter";
import type { PendingGmsolSubmission } from "../pendingSubmission";
import {
  checkGmsolOrderTxn,
  sendGmsolOrderTxn,
  type GmsolOrderStep,
  type GmsolOrderTxnCallback,
} from "../sendGmsolOrderTxn";
import { order } from "./orderFixtures";

const session = vi.hoisted(() => ({ owner: "owner" }));
const state = vi.hoisted(() => ({
  busy: false,
  record: undefined as PendingGmsolSubmission | undefined,
  batchSigner: undefined as (() => Promise<Uint8Array[]>) | undefined,
}));
vi.mock("lib/solana/activeSession", () => ({
  solanaActiveSession: { getSession: () => session, getBatchSigner: () => state.batchSigner },
}));
vi.mock("../GmsolOrderSubmitter", () => ({ getIsGmsolOrderSubmitting: () => state.busy }));
vi.mock("../pendingSubmission", () => ({ getPendingGmsolSubmission: () => state.record }));

const target = { positionKey: "position-A", orderKey: undefined };
const record: PendingGmsolSubmission = {
  signature: "previous",
  operation: "update",
  orderAddresses: [],
  origin: "editCollateral",
  positionKey: target.positionKey,
};
const step = (index: number): GmsolOrderStep => ({
  action: { type: "create", orders: [order()], atomic: true, existingPositionSizeUsd: undefined },
  titles: [],
  entries: [{ list: OrderBatchEntryList.Create, index }],
  trackExecution: true,
});

function setup() {
  const lease: GmsolOrderSubmission & {
    submit: ReturnType<typeof vi.fn<GmsolOrderSubmission["submit"]>>;
    checkPending: ReturnType<typeof vi.fn<GmsolOrderSubmission["checkPending"]>>;
    release: ReturnType<typeof vi.fn<GmsolOrderSubmission["release"]>>;
  } = {
    owner: session.owner,
    isActive: () => true,
    submit: vi.fn<GmsolOrderSubmission["submit"]>(),
    checkPending: vi.fn<GmsolOrderSubmission["checkPending"]>(),
    release: vi.fn<GmsolOrderSubmission["release"]>(),
  };
  const acquire = vi.fn(() => lease);
  const callback = vi.fn<GmsolOrderTxnCallback>();
  const onCallbackError = vi.fn();
  return { lease, params: { acquire, origin: OrderTxnOrigin.EditCollateral, target, callback, onCallbackError } };
}

beforeEach(() => {
  state.busy = false;
  state.record = undefined;
  state.batchSigner = undefined;
});

it("returns the refs of complete steps only and settles a partial batch with the most recent sent signature", async () => {
  const { lease, params } = setup();
  lease.submit
    .mockImplementationOnce(async (_, options) => {
      for (const [index, signature] of ["setup", "orders"].entries()) {
        const transaction = { index, count: 2 };
        options!.onProgress!({ type: "simulated", transaction });
        options!.onProgress!({ type: "sending", transaction });
        options!.onProgress!({ type: "sent", transaction, signature });
        options!.onProgress!({ type: "confirmed", transaction, signature, slot: 2n, trackingRequest: undefined });
      }
      return { signatures: ["setup", "orders"], slot: 2n, refreshErrors: [], trackingRequests: [] };
    })
    .mockImplementationOnce(async (_, options) => {
      options!.onProgress!({ type: "sent", transaction: { index: 0, count: 1 }, signature: "still-pending" });
      throw new Error("confirmation unavailable");
    });
  const result = await sendGmsolOrderTxn({
    ...params,
    steps: [step(0), step(1), step(2)],
    entryCount: 3,
    canSend: () => true,
  });
  expect(lease.submit).toHaveBeenCalledTimes(2);
  expect(params.callback.mock.calls.map(([e]) => [e.event, e.data.step.index, e.data.transaction?.index])).toEqual([
    ["Submitted", 0, undefined],
    ["Simulated", 0, 0],
    ["Sending", 0, 0],
    ["Sent", 0, 0],
    ["Confirmed", 0, 0],
    ["Simulated", 0, 1],
    ["Sending", 0, 1],
    ["Sent", 0, 1],
    ["Confirmed", 0, 1],
    ["Submitted", 1, undefined],
    ["Sent", 1, 0],
    ["Error", 1, 0],
  ]);
  expect(result.sentEntries).toEqual([{ list: OrderBatchEntryList.Create, index: 0 }]);
  expect(await result.wait()).toEqual({
    transactionHash: "still-pending",
    blockNumber: undefined,
    relayStatus: undefined,
    status: "failed",
  });
  expect(lease.release).toHaveBeenCalledOnce();
});

it("keeps a throwing status observer out of the transaction failure path", async () => {
  const { lease, params } = setup();
  const uiError = new Error("toast subscriber failed");
  params.callback.mockImplementation(({ event }) => {
    if (event === TxnEventName.Sent) throw uiError;
  });
  lease.submit.mockImplementation(async (_, options) => {
    const transaction = { index: 0, count: 1 };
    options!.onProgress!({ type: "sent", signature: "accepted", transaction });
    expect(params.onCallbackError).not.toHaveBeenCalled();
    options!.onProgress!({
      type: "confirmed",
      signature: "accepted",
      slot: 1n,
      trackingRequest: undefined,
      transaction,
    });
    return { signatures: ["accepted"], slot: 1n, refreshErrors: [], trackingRequests: [] };
  });
  const result = await sendGmsolOrderTxn({ ...params, steps: [step(0)], entryCount: 1, canSend: () => true });
  expect((await result.wait()).status).toBe("success");
  expect(params.callback.mock.calls.map(([e]) => e.event)).toEqual(["Submitted", "Sent", "Confirmed"]);
  expect(params.onCallbackError.mock.calls).toEqual([[uiError]]);
  expect(lease.release).toHaveBeenCalledOnce();
  expect(lease.release.mock.invocationCallOrder[0]).toBeLessThan(params.onCallbackError.mock.invocationCallOrder[0]);
});

it("reconciles an intervening record without submitting the next step", async () => {
  const { lease, params } = setup();
  lease.submit.mockImplementation(async () => {
    state.record = record;
    return { signatures: ["first"], slot: 1n, refreshErrors: [], trackingRequests: [] };
  });
  lease.checkPending.mockImplementation(async (options) => {
    options!.onChecking!(record);
    return { signatures: [record.signature], slot: 2n, refreshErrors: [], trackingRequests: [] };
  });
  const result = await sendGmsolOrderTxn({ ...params, steps: [step(0), step(1)], entryCount: 2, canSend: () => true });
  expect(result.sentEntries).toEqual([{ list: OrderBatchEntryList.Create, index: 0 }]);
  expect(lease.submit).toHaveBeenCalledOnce();
  expect(lease.checkPending).toHaveBeenCalledOnce();
  expect(params.acquire).toHaveBeenCalledOnce();
  expect(new Set(params.callback.mock.calls.map(([e]) => e.data.batchId)).size).toBe(1);
  expect(
    params.callback.mock.calls.map(([e]) => [e.event, e.data.step.operation, e.data.step.index, e.data.step.count])
  ).toEqual([
    ["Submitted", "create", 0, 2],
    ["Submitted", "update", 1, 2],
    ["Confirmed", "update", 1, 2],
  ]);
});

it("rechecks the record and readiness after acquiring a send lease, before the first prompt", async () => {
  for (const ready of [true, false]) {
    const { lease, params } = setup();
    state.record = undefined;
    params.acquire.mockImplementation(() => {
      state.record = record;
      return lease;
    });
    lease.checkPending.mockImplementation(async (options) => {
      options!.onChecking!(record);
      return { signatures: [record.signature], slot: 1n, refreshErrors: [], trackingRequests: [] };
    });
    const canSend = vi.fn().mockReturnValueOnce(true).mockReturnValue(ready);
    const result = await sendGmsolOrderTxn({ ...params, steps: [step(0)], entryCount: 1, canSend });
    expect(lease.submit).not.toHaveBeenCalled();
    expect(lease.checkPending).toHaveBeenCalledTimes(ready ? 1 : 0);
    expect(result.sentEntries).toEqual([]);
    expect(lease.release).toHaveBeenCalledOnce();
  }
});

it("attributes a blockhash failure after confirmed setup to the upcoming orders transaction", async () => {
  const { lease, params } = setup();
  lease.submit.mockImplementation(async (_, options) => {
    options!.onProgress!({
      type: "confirmed",
      signature: "setup",
      transaction: { index: 0, count: 2 },
      slot: 1n,
      trackingRequest: undefined,
    });
    throw new Error("blockhash refresh failed");
  });
  const result = await sendGmsolOrderTxn({ ...params, steps: [step(0)], entryCount: 1, canSend: () => true });
  expect(result.sentEntries).toEqual([]);
  expect(params.callback.mock.calls.map(([e]) => [e.event, e.data.transaction?.index])).toEqual([
    ["Submitted", undefined],
    ["Confirmed", 0],
    ["Error", 1],
  ]);
});

it("reconciles six origins while closing only a matching target or a legacy keyless record", async () => {
  for (const origin of Object.values(OrderTxnOrigin)) {
    const foreign = origin === OrderTxnOrigin.EditCollateral ? OrderTxnOrigin.Close : OrderTxnOrigin.EditCollateral;
    for (const [identity, closes] of [
      [{ origin, positionKey: "position-A", orderKey: "order-A" }, true],
      [{ origin, positionKey: "position-B", orderKey: "order-A" }, false],
      [{ origin, orderKey: "order-B" }, false],
      [{ origin: foreign, positionKey: "position-A" }, false],
      [{ origin }, true],
      [{ origin: undefined }, true],
      [JSON.parse('{"origin":"unknown-flow"}'), false],
    ] as const) {
      const { lease, params } = setup();
      const current: PendingGmsolSubmission = {
        signature: "record",
        operation: "update",
        orderAddresses: [],
        ...identity,
      };
      state.record = current;
      lease.checkPending.mockImplementation(async (options) => {
        options!.onChecking!(current);
        return { signatures: [current.signature], slot: 2n, refreshErrors: [], trackingRequests: [] };
      });
      expect(
        await checkGmsolOrderTxn({ ...params, origin, target: { positionKey: "position-A", orderKey: "order-A" } })
      ).toBe(closes);
      expect(lease.submit).not.toHaveBeenCalled();
    }
  }
});

it("binds notifications to the actual replace-at-click record and never closes for the old signature", async () => {
  const { lease, params } = setup();
  state.record = record;
  const replacement: PendingGmsolSubmission = { ...record, origin: "close", signature: "replacement" };
  lease.checkPending.mockImplementation(async (options) => {
    options!.onChecking!(replacement);
    return { signatures: [replacement.signature], slot: 2n, refreshErrors: [], trackingRequests: [] };
  });
  expect(await checkGmsolOrderTxn(params)).toBe(false);
  expect(params.callback.mock.calls.map(([e]) => [e.event, e.data.origin])).toEqual([
    ["Submitted", "close"],
    ["Confirmed", "close"],
  ]);
  state.record = undefined;
  params.callback.mockClear();
  expect(await checkGmsolOrderTxn(params)).toBe(false);
  expect(params.callback).not.toHaveBeenCalled();
  expect(lease.submit).not.toHaveBeenCalled();
});

it("emits batch error only for the failing step with hasUnsentBatchSteps and keeps modal open on partial check TRD-412", async () => {
  const { lease, params } = setup();
  const batchError = new Error("504 Gateway Timeout");
  const submitBatch = vi.fn().mockResolvedValue({
    results: [],
    failedIndex: 0,
    error: batchError,
  });
  lease.submitBatch = submitBatch;
  state.batchSigner = vi.fn();

  const sendResult = await sendGmsolOrderTxn({
    ...params,
    steps: [step(0), step(1)],
    entryCount: 2,
    canSend: () => true,
  });

  expect(sendResult.sentEntries).toEqual([]);
  const errorEvents = params.callback.mock.calls.filter(([e]) => e.event === "Error");
  expect(errorEvents).toHaveLength(1);
  expect(errorEvents[0][0].data.step.index).toBe(0);
  expect(errorEvents[0][0].data.hasUnsentBatchSteps).toBe(true);

  params.callback.mockClear();
  const partialRecord: PendingGmsolSubmission = {
    ...record,
    origin: OrderTxnOrigin.Triggers,
    positionKey: "position-A",
    batchRemainder: {
      unsentCount: 1,
      unsentOrderKinds: ["StopLossDecrease"],
      confirmedOrderKinds: ["LimitDecrease"],
      confirmedOrders: [{ kind: "LimitDecrease", triggerPrice: (70n * 10n ** 30n).toString() }],
    },
  };
  state.record = partialRecord;
  lease.checkPending.mockImplementation(async (options) => {
    options!.onChecking!(partialRecord);
    return { signatures: [partialRecord.signature], slot: 2n, refreshErrors: [], trackingRequests: [] };
  });
  const onPartialConfirm = vi.fn();

  const shouldClose = await checkGmsolOrderTxn({
    ...params,
    origin: OrderTxnOrigin.Triggers,
    target: { positionKey: "position-A", orderKey: undefined },
    onPartialConfirm,
  });

  expect(shouldClose).toBe(false);
  expect(onPartialConfirm).toHaveBeenCalledWith([
    { orderType: OrderType.LimitDecrease, triggerPrice: 70n * 10n ** 30n },
  ]);
  const confirmedEvent = params.callback.mock.calls.find(([e]) => e.event === "Confirmed")?.[0];
  expect(confirmedEvent?.data.batchRemainder).toEqual(partialRecord.batchRemainder);
});

it("suppresses unsent-SL remainder when another tab continues the batch, and clears prior confirmed TP when SL fails TRD-448", async () => {
  const { lease, params } = setup();
  const tpPrice = 70n * 10n ** 30n;
  const tpRecord: PendingGmsolSubmission = {
    ...record,
    origin: OrderTxnOrigin.Triggers,
    positionKey: "position-A",
    batchRemainder: {
      unsentCount: 1,
      unsentOrderKinds: ["StopLossDecrease"],
      stepOrderKinds: ["LimitDecrease"],
      confirmedOrderKinds: ["LimitDecrease"],
      confirmedOrders: [{ kind: "LimitDecrease", triggerPrice: tpPrice.toString() }],
    },
  };
  state.record = tpRecord;
  lease.checkPending.mockImplementation(async (options) => {
    options!.onChecking!(tpRecord);
    return {
      signatures: [tpRecord.signature],
      slot: 2n,
      refreshErrors: [],
      trackingRequests: [],
      batchContinued: true,
    };
  });

  const automaticClose = await checkGmsolOrderTxn({
    acquire: params.acquire,
    callback: params.callback,
    onCallbackError: params.onCallbackError,
    automatic: true,
  });
  expect(automaticClose).toBe(true);
  expect(params.callback).not.toHaveBeenCalled();

  const onPartialConfirm = vi.fn();
  const manualClose = await checkGmsolOrderTxn({
    ...params,
    origin: OrderTxnOrigin.Triggers,
    target: { positionKey: "position-A", orderKey: undefined },
    onPartialConfirm,
  });
  expect(manualClose).toBe(true);
  expect(onPartialConfirm).not.toHaveBeenCalled();
  const confirmedEvent = params.callback.mock.calls.find(([e]) => e.event === "Confirmed")?.[0];
  expect(confirmedEvent?.data.batchRemainder).toBeUndefined();

  params.callback.mockClear();
  const unknownTpRecord: PendingGmsolSubmission = { ...tpRecord, signature: "tp-unknown-sig" };
  state.record = unknownTpRecord;
  lease.checkPending.mockImplementation(async (options) => {
    options!.onChecking!(unknownTpRecord);
    return {
      signatures: [unknownTpRecord.signature],
      slot: 2n,
      refreshErrors: [],
      trackingRequests: [],
      batchContinued: "unknown" as const,
    };
  });
  const automaticUnknown = await checkGmsolOrderTxn({
    acquire: params.acquire,
    callback: params.callback,
    onCallbackError: params.onCallbackError,
    automatic: true,
  });
  expect(automaticUnknown).toBe(true);
  const autoUnknownConfirmed = params.callback.mock.calls.find(([e]) => e.event === "Confirmed")?.[0];
  expect(autoUnknownConfirmed?.data.batchRemainder).toEqual(unknownTpRecord.batchRemainder);
  expect(autoUnknownConfirmed?.data.isBatchRemainderUnknown).toBe(true);

  params.callback.mockClear();
  const manualUnknownClose = await checkGmsolOrderTxn({
    ...params,
    origin: OrderTxnOrigin.Triggers,
    target: { positionKey: "position-A", orderKey: undefined },
    onPartialConfirm,
  });
  expect(manualUnknownClose).toBe(false);
  expect(onPartialConfirm).toHaveBeenCalledWith([{ orderType: OrderType.LimitDecrease, triggerPrice: tpPrice }]);
  const manualUnknownConfirmed = params.callback.mock.calls.find(([e]) => e.event === "Confirmed")?.[0];
  expect(manualUnknownConfirmed?.data.batchRemainder).toEqual(unknownTpRecord.batchRemainder);
  expect(manualUnknownConfirmed?.data.isBatchRemainderUnknown).toBe(true);

  onPartialConfirm.mockClear();
  params.callback.mockClear();
  const slPrice = 50n * 10n ** 30n;
  const narrowedRemainder = {
    unsentCount: 1,
    hasConfirmedSteps: true,
    unsentCancelCount: 1,
    confirmedOrderKinds: ["LimitDecrease" as const, "StopLossDecrease" as const],
    confirmedOrders: [
      { kind: "LimitDecrease" as const, triggerPrice: tpPrice.toString() },
      { kind: "StopLossDecrease" as const, triggerPrice: slPrice.toString() },
    ],
  };
  lease.checkPending.mockImplementationOnce(async (options) => {
    options!.onChecking!(unknownTpRecord);
    return {
      signatures: [unknownTpRecord.signature],
      slot: 2n,
      refreshErrors: [],
      trackingRequests: [],
      batchRemainder: narrowedRemainder,
    };
  });
  const narrowedClose = await checkGmsolOrderTxn({
    ...params,
    origin: OrderTxnOrigin.Triggers,
    target: { positionKey: "position-A", orderKey: undefined },
    onPartialConfirm,
  });
  expect(narrowedClose).toBe(false);
  expect(onPartialConfirm).toHaveBeenCalledWith([
    { orderType: OrderType.LimitDecrease, triggerPrice: tpPrice },
    { orderType: OrderType.StopLossDecrease, triggerPrice: slPrice },
  ]);
  const narrowedConfirmed = params.callback.mock.calls.find(([e]) => e.event === "Confirmed")?.[0];
  expect(narrowedConfirmed?.data.batchRemainder).toEqual(narrowedRemainder);

  onPartialConfirm.mockClear();
  params.callback.mockClear();
  const slRecord: PendingGmsolSubmission = {
    ...record,
    signature: "sl-sig",
    origin: OrderTxnOrigin.Triggers,
    positionKey: "position-A",
    batchRemainder: {
      unsentCount: 0,
      hasConfirmedSteps: true,
      stepOrderKinds: ["StopLossDecrease"],
      priorConfirmedOrderKinds: ["LimitDecrease"],
      priorConfirmedOrders: [{ kind: "LimitDecrease", triggerPrice: tpPrice.toString() }],
      confirmedOrderKinds: ["LimitDecrease", "StopLossDecrease"],
    },
  };
  state.record = slRecord;
  lease.checkPending.mockImplementationOnce(async (options) => {
    options!.onChecking!(slRecord);
    throw new Error("The previous transaction failed.");
  });
  const slFailedClose = await checkGmsolOrderTxn({
    ...params,
    origin: OrderTxnOrigin.Triggers,
    target: { positionKey: "position-A", orderKey: undefined },
    onPartialConfirm,
  });
  expect(slFailedClose).toBe(false);
  expect(onPartialConfirm).toHaveBeenCalledWith([{ orderType: OrderType.LimitDecrease, triggerPrice: tpPrice }]);
});

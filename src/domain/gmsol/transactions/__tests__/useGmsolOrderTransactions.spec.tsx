import { i18n } from "@lingui/core";
import { getBase58Decoder } from "@solana/kit";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { useContext } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setAbFlagEnabled } from "config/ab";
import { GMSOL_MARKETS } from "config/gmsol/markets";
import { GMSOL_NATIVE_TOKEN } from "config/gmsol/tokens";
import { setIsSolanaNetworkSelected } from "config/solanaNetwork";
import { GmxSdkProvider } from "context/GmxSdkContext/GmxSdkContext";
import { GmsolOrderActionsProvider } from "domain/gmsol/orderActions/GmsolOrderActionsProvider";
import { classifyOrderFailure, getPreparedWrappedLamports } from "domain/gmsol/orderTracking/classifyOrderFailure";
import { refreshGmsolAccountDataAfterTransaction } from "domain/gmsol/useGmsolAccountData";
import {
  SolanaOrderActionsContext,
  type SolanaOrderActions,
  type SolanaTriggerEntry,
} from "domain/solana/solanaOrderActions";
import { solanaActiveSession } from "lib/solana/activeSession";
import { solanaSubmissionGate } from "lib/solana/submissionGate";
import { DecreasePositionSwapType, OrderType, type OrderInfo, type PositionOrderInfo } from "sdk/utils/orders/types";
import type { PositionInfo } from "sdk/utils/positions/types";
import type { DecreasePositionAmounts } from "sdk/utils/trade/types";

import {
  getPendingGmsolSubmission,
  setPendingGmsolSubmission,
  type GmsolSubmissionOrigin,
  type PendingGmsolSubmission,
} from "../pendingSubmission";
import { GmsolTransactionError, GmsolWalletPromptTimeoutError, type GmsolSendResult } from "../sendOrderTransactions";
import type { GmsolOrderAction } from "../types";
import { getIsGmsolOrderSubmitting, useGmsolOrderTransactions } from "../useGmsolOrderTransactions";

const { wrappedAddress: WRAPPED_SOL_MINT } = GMSOL_NATIVE_TOKEN;

const mocks = vi.hoisted(() => ({ prepare: vi.fn(), send: vi.fn(), sign: vi.fn(), toast: vi.fn(), status: vi.fn() }));
vi.mock("lib/solana/rpc", () => ({
  getSolanaRpc: () => ({
    getSignatureStatuses: () => ({ send: async () => ({ context: { slot: 3n }, value: [mocks.status()] }) }),
    getEpochInfo: () => ({ send: async () => ({ blockHeight: 2n, absoluteSlot: 3n }) }),
  }),
}));
vi.mock("lib/wallets/solanaWalletSession", () => ({
  useSolanaWalletSession: () => ({ address: "owner", signTransaction: mocks.sign }),
}));
vi.mock("react-toastify", () => ({
  toast: Object.assign(mocks.toast, { dismiss: mocks.toast, error: mocks.toast, update: mocks.toast }),
}));
vi.mock("domain/gmsol/transactions/sendOrderTransactions", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  prepareGmsolOrderTransactions: (...args: unknown[]) => mocks.prepare(...args),
  sendGmsolOrderTransactions: (...args: unknown[]) => mocks.send(...args),
}));
vi.mock("domain/gmsol/useGmsolAccountData", () => ({ refreshGmsolAccountDataAfterTransaction: vi.fn() }));
vi.mock("domain/gmsol/useGmsolWalletBalances", () => ({ getSolanaBalancesKey: vi.fn() }));
vi.mock("domain/gmsol/useSolanaTradingEnabled", () => ({
  useSolanaTradingEnabled: () => ({ isSolanaTradingEnabled: true, isLoading: false }),
}));
vi.mock("lib/useHasOutdatedUi", () => ({ useHasOutdatedUi: () => false }));

const action: GmsolOrderAction = { type: "create", orders: [], atomic: false };
const sent = { signatures: ["sent"] } as unknown as GmsolSendResult;
let state!: ReturnType<typeof useGmsolOrderTransactions>;
let actions: SolanaOrderActions | undefined;
function Probe() {
  state = useGmsolOrderTransactions();
  actions = useContext(SolanaOrderActionsContext);
  return null;
}

// The sender's own checks: sign through the adapter, then send only while the adapter still reports the owner.
function sendAfterSigning() {
  let finishSigning!: () => void;
  mocks.sign.mockReturnValue(new Promise((resolve) => (finishSigning = () => resolve(new Uint8Array()))));
  mocks.prepare.mockResolvedValue({});
  mocks.send.mockImplementation(
    async (p: { getWalletAddress: () => string | undefined; signTransaction: (bytes: Uint8Array) => unknown }) => {
      await p.signTransaction(new Uint8Array());
      if (p.getWalletAddress() !== "owner") throw new Error("Solana session changed before sending");
      return sent;
    }
  );
  return () => act(async () => finishSigning());
}

beforeEach(() => {
  i18n.load("en", {});
  i18n.activate("en");
  setAbFlagEnabled("solanaNetwork", true);
  setIsSolanaNetworkSelected(true);
  solanaActiveSession.publishWallet({ address: "owner", signTransaction: mocks.sign });
  vi.mocked(refreshGmsolAccountDataAfterTransaction).mockReset();
});
afterEach(() => {
  cleanup();
  setPendingGmsolSubmission("owner", undefined);
  solanaActiveSession.publishWallet(undefined);
  vi.clearAllMocks();
});

it("keeps a signed TradeBox order sending after the TradeBox remounts mid-sign FESOL-56", async () => {
  const finishSigning = sendAfterSigning();
  const view = render(
    <GmxSdkProvider>
      <Probe />
    </GmxSdkProvider>
  );
  const submission = state.acquire("owner")!;
  const result = submission.submit(action);
  await waitFor(() => expect(mocks.sign).toHaveBeenCalledTimes(1));
  view.unmount();
  render(
    <GmxSdkProvider>
      <Probe />
    </GmxSdkProvider>
  );
  expect(state.isSubmitting).toBe(true);
  await finishSigning();
  await expect(result).resolves.toBe(sent);
  act(() => submission.release());
  expect(state.isSubmitting).toBe(false);
});

it("refuses a second submission before the wallet and before any toast FESOL-56", async () => {
  const finishSigning = sendAfterSigning();
  render(
    <GmxSdkProvider>
      <GmsolOrderActionsProvider>
        <Probe />
      </GmsolOrderActionsProvider>
    </GmxSdkProvider>
  );
  const submission = state.acquire("owner")!;
  const result = submission.submit(action);
  await waitFor(() => expect(mocks.sign).toHaveBeenCalledTimes(1));
  expect(state.acquire("owner")).toBeUndefined();
  // An order this provider cannot change would show an error toast, which also closes the open order toast.
  await expect(actions!.cancelOrders([{} as OrderInfo])).resolves.toBe(false);
  expect(mocks.toast).not.toHaveBeenCalled();
  await finishSigning();
  await expect(result).resolves.toBe(sent);
  expect(mocks.prepare).toHaveBeenCalledTimes(1);
  expect(mocks.sign).toHaveBeenCalledTimes(1);
  act(() => submission.release());
});

it("shares the wallet prompt gate with Pools and keeps a successor locked after a stale release TRD-116", () => {
  render(
    <GmxSdkProvider>
      <Probe />
    </GmxSdkProvider>
  );
  let releasePool!: () => void;
  act(() => {
    releasePool = solanaSubmissionGate.acquire(solanaActiveSession.getSession()!)!;
  });
  expect(state.acquire("owner")).toBeUndefined();
  expect(mocks.prepare).not.toHaveBeenCalled();
  expect(mocks.sign).not.toHaveBeenCalled();
  act(() => releasePool());
  let order!: NonNullable<ReturnType<typeof state.acquire>>;
  act(() => {
    order = state.acquire("owner")!;
  });
  expect(order).toBeDefined();
  expect(solanaSubmissionGate.acquire(solanaActiveSession.getSession()!)).toBeUndefined();
  act(() => releasePool());
  expect(state.isSubmitting).toBe(true);
  act(() => order.release());
  expect(state.isSubmitting).toBe(false);
});

it.each(["wallet", "network", "connector"] as const)(
  "drops a signed order after the wallet or the network switches away and back FESOL-56: %s",
  async (change) => {
    const finishSigning = sendAfterSigning();
    render(
      <GmxSdkProvider>
        <Probe />
      </GmxSdkProvider>
    );
    const submission = state.acquire("owner")!;
    const result = submission.submit(action);
    await waitFor(() => expect(mocks.sign).toHaveBeenCalledTimes(1));
    act(() => {
      if (change === "wallet") {
        solanaActiveSession.publishWallet({ address: "other" });
        solanaActiveSession.publishWallet({ address: "owner", signTransaction: mocks.sign });
      }
      if (change === "connector") {
        solanaActiveSession.publishWallet({ address: "owner", walletId: "other", signTransaction: mocks.sign });
        solanaActiveSession.publishWallet({ address: "owner", signTransaction: mocks.sign });
      }
      for (const isSelected of change === "network" ? [false, true] : []) {
        setIsSolanaNetworkSelected(isSelected);
        document.dispatchEvent(new CustomEvent("networkChange", { detail: { chainId: 42161 } }));
      }
    });
    expect(state.isSubmitting).toBe(false);
    const rejected = expect(result).rejects.toThrow("Solana session changed before sending");
    await finishSigning();
    await rejected;
  }
);

it("frees the shared submitter when the wallet prompt times out TRD-72", async () => {
  let isHeldDuringSend: boolean | undefined;
  mocks.prepare.mockResolvedValue({});
  mocks.send.mockImplementationOnce(async () => {
    isHeldDuringSend = getIsGmsolOrderSubmitting();
    throw new GmsolTransactionError(new GmsolWalletPromptTimeoutError(), [], undefined);
  });
  render(
    <GmxSdkProvider>
      <GmsolOrderActionsProvider>
        <Probe />
      </GmsolOrderActionsProvider>
    </GmxSdkProvider>
  );
  const order = {
    solana: { actionState: "pending", orderAccount: "order", rentReceiver: "owner", escrowTokens: {} },
  } as unknown as OrderInfo;
  let isCancelled: boolean | undefined;
  await act(async () => {
    isCancelled = await actions!.cancelOrders([order]);
  });
  expect(isCancelled).toBe(false);
  expect(isHeldDuringSend).toBe(true);
  expect(state.isSubmitting).toBe(false);
  const next = state.acquire("owner");
  expect(next).toBeDefined();
  act(() => next!.release());
});

describe("reconciling a stored record", () => {
  const [setup, orders] = [1, 2].map((byte) => getBase58Decoder().decode(new Uint8Array(64).fill(byte)));
  const prepared = { confirmedSignatures: [setup], wrappedLamports: "5" };
  const preparing: Partial<PendingGmsolSubmission> = { operation: "prepare", orderAddresses: [], ownWrapLamports: "7" };
  const confirmed = { err: null, confirmationStatus: "confirmed", slot: 3n };
  const failed = { ...confirmed, err: { InstructionError: [0, { Custom: 1 }] } };
  const rows: [Partial<PendingGmsolSubmission>, unknown, unknown[]][] = [
    [{}, null, ["failed", "expired", [], 0n]],
    [prepared, null, ["failed", "prepared", [setup], 5n]],
    [prepared, failed, ["failed", "prepared", [orders], 5n]],
    [{ ...prepared, confirmedSignatures: ["setup"] }, null, ["unknown", undefined, [orders], 0n]],
    [{ ...prepared, wrappedLamports: "5.0" }, null, ["unknown", undefined, [orders], 0n]],
    [{ confirmedSignatures: [setup] }, null, ["unknown", undefined, [orders], 0n]],
    [preparing, confirmed, ["failed", "prepared", [orders], 7n]],
    [{ ...prepared, ...preparing }, confirmed, ["failed", "prepared", [setup, orders], 12n]],
    [{ ...prepared, ...preparing }, failed, ["failed", "prepared", [orders], 5n]],
    [{ ...prepared, ...preparing }, null, ["failed", "prepared", [setup], 5n]],
    [{ operation: "prepare", orderAddresses: [] }, confirmed, ["failed", "prepared", [orders], 0n]],
    [{ ...preparing, ownWrapLamports: "7.0" }, confirmed, ["unknown", undefined, [orders], 0n]],
    [{ ...preparing, ownWrapLamports: 7 as never }, confirmed, ["unknown", undefined, [orders], 0n]],
    [{ ownWrapLamports: "7.0" }, confirmed, ["unknown", undefined, [orders], 0n]],
    [{ origin: "close" }, null, ["failed", "expired", [], 0n]],
    [{ origin: "swap" as never }, null, ["failed", "expired", [], 0n]],
  ];
  it.each(rows)(
    "reconciles each stored record shape into the setup, expiry or unresolved state TRD-72: row %#",
    async (fields, status, expected) => {
      render(
        <GmxSdkProvider>
          <Probe />
        </GmxSdkProvider>
      );
      const record = { signature: orders, orderAddresses: ["order"], lastValidBlockHeight: "1", ...fields };
      setPendingGmsolSubmission("owner", { operation: "create", ...record });
      mocks.status.mockReturnValue(status);
      const submission = state.acquire("owner")!;
      const error = await submission.submit(undefined).catch((caught: unknown) => caught);
      act(() => submission.release());
      const { submission: outcome, failure, signatures } = classifyOrderFailure(error);
      expect([outcome, failure, signatures, getPreparedWrappedLamports(error)], JSON.stringify(fields)).toEqual(
        expected
      );
    }
  );
});

describe("settling an earlier order", () => {
  const signature = getBase58Decoder().decode(new Uint8Array(64).fill(2));
  const confirmed = { err: null, confirmationStatus: "confirmed", slot: 3n };
  const failed = { ...confirmed, err: { InstructionError: [0, { Custom: 1 }] } };
  const refreshFailure = new Error("API indexing delayed");
  const settled = (trackingRequests: GmsolSendResult["trackingRequests"], refreshErrors: unknown[] = []) => ({
    signatures: [signature],
    slot: 3n,
    refreshErrors,
    orders: [],
    trackingErrors: [],
    trackingRequests,
  });
  const rows: [Partial<PendingGmsolSubmission>, unknown, Error | undefined, GmsolSendResult | string][] = [
    [
      { operation: "create", orderAddresses: ["order"] },
      confirmed,
      undefined,
      settled([{ signature, slot: 3n, owner: "owner", orderAddresses: ["order"] }]),
    ],
    [{ operation: "update", orderAddresses: [] }, confirmed, undefined, settled([])],
    [{ operation: "cancel", orderAddresses: [] }, confirmed, refreshFailure, settled([], [refreshFailure])],
    [
      { operation: "create", orderAddresses: ["order"] },
      failed,
      undefined,
      "The previous transaction failed. Review the order before submitting again.",
    ],
  ];
  it.each(rows)(
    "settles a confirmed or failed earlier order, clears its record and reports the outcome TRD-72: row %#",
    async (fields, status, refreshError, expected) => {
      render(
        <GmxSdkProvider>
          <Probe />
        </GmxSdkProvider>
      );
      setPendingGmsolSubmission("owner", { signature, orderAddresses: [], operation: "create", ...fields });
      mocks.status.mockReturnValue(status);
      if (refreshError) vi.mocked(refreshGmsolAccountDataAfterTransaction).mockRejectedValueOnce(refreshError);
      const onSubmitted = vi.fn();
      const submission = state.acquire("owner")!;
      const outcome = await submission.submit(undefined, { onSubmitted }).catch((error: unknown) => error);
      act(() => submission.release());
      const label = `${fields.operation} ${status === failed ? "failed" : "confirmed"}`;
      if (typeof expected === "string") {
        expect(outcome, label).toBeInstanceOf(Error);
        expect(outcome, label).toMatchObject({ message: expected });
        expect(classifyOrderFailure(outcome), label).toMatchObject({
          submission: "failed",
          failure: undefined,
          signatures: [],
        });
      } else {
        expect(outcome, label).toEqual(expected);
      }
      expect(onSubmitted.mock.calls, label).toEqual(typeof expected === "string" ? [] : [[outcome]]);
      const refreshes = vi
        .mocked(refreshGmsolAccountDataAfterTransaction)
        .mock.calls.map(([, owner, slot]) => [owner, slot]);
      expect(refreshes, label).toEqual(typeof expected === "string" ? [] : [["owner", 3]]);
      expect(getPendingGmsolSubmission("owner"), label).toBeUndefined();
    }
  );
});

it("reports an earlier order as confirmed only to its own origin or when its record has none TRD-72", async () => {
  render(
    <GmxSdkProvider>
      <GmsolOrderActionsProvider>
        <Probe />
      </GmsolOrderActionsProvider>
    </GmxSdkProvider>
  );
  const signature = getBase58Decoder().decode(new Uint8Array(64).fill(2));
  const origins = Object.keys({
    tradebox: true,
    close: true,
    editCollateral: true,
    triggers: true,
    update: true,
    cancel: true,
  } satisfies Record<GmsolSubmissionOrigin, true>) as GmsolSubmissionOrigin[];
  const confirmed = { err: null, confirmationStatus: "confirmed", slot: 3n };
  const processed = { ...confirmed, confirmationStatus: "processed" };
  for (const [index, origin] of origins.entries()) {
    const records: [GmsolSubmissionOrigin | undefined, boolean][] = [
      [origin, true],
      [origins[(index + 1) % origins.length], false],
      ["swap" as never, false],
      [undefined, true],
    ];
    for (const [recordOrigin, isOwnOrigin] of records)
      for (const status of [confirmed, processed]) {
        setPendingGmsolSubmission("owner", {
          signature,
          orderAddresses: [],
          operation: "update",
          lastValidBlockHeight: "1",
          origin: recordOrigin,
        });
        mocks.status.mockReturnValue(status);
        let isConfirmed: boolean | undefined;
        await act(async () => {
          isConfirmed = await actions!.checkPendingSubmission({ origin });
        });
        expect(isConfirmed, `${origin} checks ${recordOrigin}, ${status.confirmationStatus}`).toBe(
          isOwnOrigin && status === confirmed
        );
      }
  }
});

it("reports only the TP/SL entries whose own order confirmed TRD-72", async () => {
  render(
    <GmxSdkProvider>
      <GmsolOrderActionsProvider>
        <Probe />
      </GmsolOrderActionsProvider>
    </GmxSdkProvider>
  );
  const market = GMSOL_MARKETS.find((item) => item.longTokenAddress === WRAPPED_SOL_MINT)!;
  const position = {
    isLong: true,
    marketInfo: { ...market, tradeMath: "gmsol", isDisabled: false, indexToken: { decimals: 9 } },
    collateralToken: { address: WRAPPED_SOL_MINT },
  } as unknown as PositionInfo;
  const existingFullCloseOrder = {
    orderType: OrderType.LimitDecrease,
    indexToken: { decimals: 9 },
    decreasePositionSwapType: DecreasePositionSwapType.NoSwap,
    solana: { actionState: "pending", orderAccount: "old", rentReceiver: "owner", escrowTokens: {} },
  } as unknown as PositionOrderInfo;
  // "edit" updates the full-close order it replaces; "replace" creates a new order, then cancels the old one.
  const entry = (replaces?: "edit" | "replace"): SolanaTriggerEntry => ({
    amounts: {
      sizeDeltaUsd: 1n,
      collateralDeltaAmount: 0n,
      triggerPrice: 2n,
      acceptablePrice: 2n,
      triggerOrderType: OrderType.LimitDecrease,
      isFullClose: replaces !== undefined,
      decreaseSwapType:
        replaces === "replace"
          ? DecreasePositionSwapType.SwapPnlTokenToCollateralToken
          : DecreasePositionSwapType.NoSwap,
    } as DecreasePositionAmounts,
    existingFullCloseOrder: replaces ? existingFullCloseOrder : undefined,
  });
  const rows: { entries: SolanaTriggerEntry[]; confirms: boolean[]; sent: number[] }[] = [
    { entries: [entry(), entry()], confirms: [true, false], sent: [0] },
    { entries: [entry(), entry()], confirms: [false], sent: [] },
    { entries: [entry("edit"), entry()], confirms: [true, true], sent: [0, 1] },
    { entries: [entry("replace"), entry()], confirms: [true, false], sent: [0] },
    { entries: [entry("replace"), entry()], confirms: [true, true, false], sent: [0] },
    { entries: [entry(), entry("replace")], confirms: [true, true, false], sent: [0, 1] },
    { entries: [{ amounts: undefined, existingFullCloseOrder: undefined }, entry()], confirms: [true], sent: [1] },
  ];
  mocks.prepare.mockResolvedValue({});
  for (const { entries, confirms, sent: expected } of rows) {
    const queue = [...confirms];
    mocks.send.mockReset().mockImplementation(async () => {
      if (!queue.shift()) throw new Error("rejected");
      return sent;
    });
    let reported: SolanaTriggerEntry[] = [];
    await act(async () => {
      reported = await actions!.setTriggerOrders({ position, entries });
    });
    expect(mocks.send).toHaveBeenCalledTimes(confirms.length);
    expect(reported.map((item) => entries.indexOf(item))).toEqual(expected);
  }
});

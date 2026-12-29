import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, cleanup, render } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setAbFlagEnabled } from "config/ab";
import { getExplorerUrl, SOLANA_NETWORK_ID } from "config/chains";
import { setIsSolanaNetworkSelected } from "config/solanaNetwork";
import { TOAST_AUTO_CLOSE_TIME } from "config/ui";
import { GmxSdkProvider } from "context/GmxSdkContext/GmxSdkContext";
import {
  createPreparedSubmissionError,
  GmsolInsufficientSolError,
  GmsolTransactionError,
} from "domain/gmsol/transactions/errors";
import type {
  GmsolOrderTxnCallback,
  GmsolOrderTxnCtx,
  GmsolTxnConfirmedParams,
  GmsolTxnSentParams,
} from "domain/gmsol/transactions/sendGmsolOrderTxn";
import type { refreshGmsolAccountDataAfterTransaction } from "domain/gmsol/useGmsolAccountData";
import { solanaActiveSession } from "lib/solana/activeSession";
import { TxnEventBuilder } from "lib/transactions/types";
import { OrderType } from "sdk/utils/orders/types";

import type { TrackedOrder } from "../reduceOrderLifecycle";
import { useGmsolOrderTxnCallbacks } from "../useGmsolOrderTxnCallbacks";

const fakes = vi.hoisted(() => ({
  refresh: vi.fn<typeof refreshGmsolAccountDataAfterTransaction>(async () => undefined),
  dismiss: vi.fn(),
  update: vi.fn(),
  success: vi.fn(),
  switchPay: vi.fn(() => true),
  report: vi.fn(),
  toasts: [] as { content: unknown; options: { toastId: number; onClose?: () => void } }[],
  watching: undefined as { signal: AbortSignal; finish: (result?: unknown) => void } | undefined,
}));
vi.mock("react-toastify", () => ({
  toast: Object.assign(
    (content: unknown, options: { toastId: number; onClose?: () => void }) => {
      fakes.toasts.push({ content, options });
    },
    {
      dismiss: fakes.dismiss,
      update: fakes.update,
      isActive: () => true,
      success: (content: unknown, options: { toastId: number; onClose?: () => void }) => {
        fakes.success();
        fakes.toasts.push({ content, options });
      },
    }
  ),
}));
vi.mock("domain/gmsol/orderTracking/watchSubmittedOrders", () => ({
  watchSubmittedOrders: ({ signal }: { signal: AbortSignal }) => {
    const { promise, resolve } = Promise.withResolvers<unknown>();
    fakes.watching = { signal, finish: resolve };
    return promise;
  },
}));
vi.mock("domain/gmsol/useGmsolAccountData", () => ({
  refreshGmsolAccountDataAfterTransaction: fakes.refresh,
}));
vi.mock("lib/metrics/reportHandledRejection", () => ({
  reportHandledRejection: (source: string) => (error: unknown) => fakes.report(source, error),
}));

beforeEach(() => {
  i18n.load("en", {});
  i18n.activate("en");
  setAbFlagEnabled("solanaNetwork", true);
  setIsSolanaNetworkSelected(true);
  solanaActiveSession.publishWallet({ address: "wallet-A", signTransaction: undefined });
  fakes.toasts.length = 0;
  fakes.watching = undefined;
  fakes.refresh.mockClear();
  fakes.dismiss.mockClear();
  fakes.update.mockClear();
  fakes.success.mockClear();
  fakes.switchPay.mockClear();
  fakes.report.mockClear();
});
afterEach(() => {
  fakes.watching?.finish();
  cleanup();
  solanaActiveSession.publishWallet(undefined);
  setAbFlagEnabled("solanaNetwork", false);
});
function mount() {
  let callback!: GmsolOrderTxnCallback;
  function Probe() {
    callback = useGmsolOrderTxnCallbacks({ onNativePayWrapped: fakes.switchPay });
    return null;
  }
  const view = render(
    <GmxSdkProvider>
      <Probe />
    </GmxSdkProvider>
  );
  return { callback, unmount: view.unmount };
}
const latestToast = () => fakes.toasts[fakes.toasts.length - 1];

it.each(["create", "cancel"] as const)(
  "aligns a regular limit %s notification and confirmed transaction link TRD-464",
  (operation) => {
    const view = mount();
    const flow = new TxnEventBuilder<GmsolOrderTxnCtx, GmsolTxnSentParams, GmsolTxnConfirmedParams>({
      batchId: "limit-cancel",
      session: solanaActiveSession.getSession()!,
      origin: operation === "cancel" ? "cancel" : "tradebox",
      step: {
        index: 0,
        count: 1,
        operation,
        entries: [],
        trackExecution: false,
        titles: [
          {
            txnType: operation,
            orderType: OrderType.LimitIncrease,
            isLong: true,
            isTwap: false,
            sizeDeltaUsd: 10n ** 30n,
            initialCollateralDeltaAmount: 0n,
            minOutputAmount: 0n,
            shouldUnwrapNativeToken: false,
            marketInfo: undefined,
            initialCollateralToken: undefined,
            targetCollateralToken: undefined,
          },
        ],
      },
      transaction: undefined,
    });
    act(() => view.callback(flow.Submitted()));
    const notification = render(<I18nProvider i18n={i18n}>{latestToast().content as ReactElement}</I18nProvider>);
    expect(fakes.success).toHaveBeenCalledOnce();
    expect(notification.container.textContent).toContain(
      operation === "cancel" ? "Canceling order..." : "Sending order request",
    );
    act(() => view.callback(flow.Confirmed({ signature: "cancel-confirmed", slot: 1n, trackingRequest: undefined })));
    if (operation === "cancel") {
      expect(notification.container.textContent).toBe("Order canceledView");
      expect(notification.container.querySelector(".StatusNotification-title")).toBeNull();
    } else {
      expect(notification.container.textContent).toContain("Order request sent");
    }
    expect(notification.getByRole("link", { name: "View" }).getAttribute("href")).toBe(
      `${getExplorerUrl(SOLANA_NETWORK_ID)}tx/cancel-confirmed`,
    );
  },
);

function events(batchId: string, operation: GmsolOrderTxnCtx["step"]["operation"] = "create") {
  const step = {
    batchId,
    session: solanaActiveSession.getSession()!,
    origin: "tradebox",
    step: { index: 0, count: 1, operation, titles: [], entries: [], trackExecution: operation === "create" || operation === "swap" },
    transaction: undefined,
  } satisfies GmsolOrderTxnCtx;
  const builder = (transaction: GmsolOrderTxnCtx["transaction"]) =>
    new TxnEventBuilder<GmsolOrderTxnCtx, GmsolTxnSentParams, GmsolTxnConfirmedParams>({ ...step, transaction });
  return { step: builder(undefined), transaction: builder({ index: 0, count: 1 }) };
}
function selectSolana(isSelected: boolean) {
  setIsSolanaNetworkSelected(isSelected);
  document.dispatchEvent(
    new CustomEvent("networkChange", { detail: { chainId: isSelected ? SOLANA_NETWORK_ID : 42161 } })
  );
}
const order: TrackedOrder = {
  network: "solana-mainnet",
  program: "program",
  store: "store",
  owner: "wallet-A",
  orderAddress: "order",
  actionId: 1n,
  marketToken: "market",
  positionAddress: "position",
  kind: "MarketIncrease",
  creationSignature: "creation",
};
const trackingRequest = { signature: "creation", slot: 1n, owner: order.owner, orderAddresses: [order.orderAddress] };
const executed = {
  action: order,
  execution: "executed",
  trade: { signature: "execution", event: { fields: { slot: 42n } } },
};

describe("Solana order notification lifecycle", () => {
  it("closes an unresolved notification after tracking ends without reporting a fill TRD-72", async () => {
    vi.useFakeTimers();
    try {
      const view = mount();
      const flow = events("tracking-ended");
      act(() => view.callback(flow.step.Submitted()));
      act(() => view.callback(flow.transaction.Confirmed({ signature: "creation", slot: 1n, trackingRequest })));
      const { content, options } = latestToast();
      const notification = render(<I18nProvider i18n={i18n}>{content as ReactElement}</I18nProvider>);
      fakes.dismiss.mockClear();
      await act(async () => vi.advanceTimersByTimeAsync(TOAST_AUTO_CLOSE_TIME));
      expect(fakes.dismiss).not.toHaveBeenCalled();
      await act(async () => fakes.watching!.finish());
      expect(notification.container.textContent).toContain("Order outcome not confirmed");
      expect(notification.container.textContent).not.toContain("Order filled");
      expect(notification.container.querySelector("a")?.href).toContain("creation");
      await act(async () => vi.advanceTimersByTimeAsync(TOAST_AUTO_CLOSE_TIME));
      expect(fakes.dismiss).toHaveBeenCalledWith(options.toastId);
      expect(fakes.refresh).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([true, false])("shows SOL insufficiency together with preparation recovery (Pay switched=%s)", (switched) => {
    fakes.switchPay.mockReturnValueOnce(switched);
    const view = mount();
    const flow = events(`prepared-sol-${switched}`);
    act(() => view.callback(flow.step.Submitted()));
    const failure = createPreparedSubmissionError({
      parentError: new GmsolInsufficientSolError(),
      confirmedSignatures: ["setup"],
      wrappedLamports: 3000000n,
    });
    act(() => view.callback(flow.step.Error(failure)));
    const toast = render(<I18nProvider i18n={i18n}>{latestToast().content as ReactElement}</I18nProvider>);
    expect(toast.container.textContent).toContain("Insufficient SOL in your wallet for gas.");
    expect(toast.container.textContent).toContain(switched ? "Pay is set to WSOL" : "any wrapped SOL is now WSOL");
    expect(fakes.switchPay).toHaveBeenCalledWith("tradebox");
  });

  it("retains preparation and failed-order explorer links after recovery", () => {
    const view = mount();
    const flow = events("recovered-preparation");
    act(() => view.callback(flow.step.Submitted()));
    // Recovery knows the confirmed preparation separately from the latest submitted transaction.
    const failure = new GmsolTransactionError({
      parentError: new GmsolInsufficientSolError(),
      errorContext: "minting",
      submittedSignatures: ["failed-order"],
      pendingSignature: undefined,
      failedSignature: "failed-order",
      confirmedSignatures: ["setup"],
      trackingRequests: [],
      wrappedLamports: 3_000_000n,
    });
    act(() => view.callback(flow.step.Error(failure)));
    const toast = render(<I18nProvider i18n={i18n}>{latestToast().content as ReactElement}</I18nProvider>);
    expect([...toast.container.querySelectorAll("a")].map((link) => link.getAttribute("href"))).toEqual([
      `${getExplorerUrl(SOLANA_NETWORK_ID)}tx/setup`,
      `${getExplorerUrl(SOLANA_NETWORK_ID)}tx/failed-order`,
    ]);
    expect(toast.container.textContent).toContain("Insufficient SOL in your wallet for gas.");
    expect(toast.container.textContent).toContain("Pay is set to WSOL");
  });

  it.each(["swap", "wrap"] as const)("shows Insufficient SOL in your wallet for gas for %s failures TRD-110", (operation) => {
    const view = mount();
    const flow = events(`insufficient-${operation}`, operation);
    act(() => view.callback(flow.step.Submitted()));
    act(() => view.callback(flow.step.Error(new GmsolInsufficientSolError())));
    const toast = render(<I18nProvider i18n={i18n}>{latestToast().content as ReactElement}</I18nProvider>);
    expect(toast.container.textContent).toContain("Insufficient SOL in your wallet for gas.");
  });

  it.each([
    {
      operation: "wrap" as const,
      expectedTitle: "Wrap 1.0000\u00a0SOL to 1.0000\u00a0WSOL",
      sendingText: "Wrapping SOL...",
      submittedText: "SOL wrapped",
      failedText: "Wrap failed",
    },
    {
      operation: "unwrapAll" as const,
      expectedTitle: "Unwrap 1.0000\u00a0WSOL to 1.0000\u00a0SOL",
      sendingText: "Unwrapping WSOL...",
      submittedText: "WSOL unwrapped",
      failedText: "Unwrap failed",
    },
  ])("shows wrap/unwrap copy instead of swap/order copy for $operation TRD-110", ({
    operation,
    expectedTitle,
    sendingText,
    submittedText,
    failedText,
  }) => {
    const view = mount();
    const sol = { address: "sol", symbol: "SOL", name: "Solana", decimals: 9, prices: { minPrice: 1n, maxPrice: 1n } };
    const wsol = {
      address: "wsol",
      symbol: "WSOL",
      name: "Wrapped Solana",
      decimals: 9,
      prices: { minPrice: 1n, maxPrice: 1n },
    };
    const titleData = {
      txnType: "create" as const,
      orderType: OrderType.MarketSwap,
      isLong: false,
      isTwap: false,
      sizeDeltaUsd: 0n,
      initialCollateralDeltaAmount: 1_000_000_000n,
      minOutputAmount: 1_000_000_000n,
      shouldUnwrapNativeToken: operation === "unwrapAll",
      marketInfo: undefined,
      initialCollateralToken: operation === "wrap" ? sol : wsol,
      targetCollateralToken: operation === "wrap" ? wsol : sol,
    };
    const makeStep = (batchId: string) =>
      new TxnEventBuilder<GmsolOrderTxnCtx, GmsolTxnSentParams, GmsolTxnConfirmedParams>({
        batchId,
        session: solanaActiveSession.getSession()!,
        origin: "tradebox",
        step: { index: 0, count: 1, operation, titles: [titleData], entries: [], trackExecution: false },
        transaction: undefined,
      });

    const successFlow = makeStep(`${operation}-ok`);
    act(() => view.callback(successFlow.Submitted()));
    const toast = render(<I18nProvider i18n={i18n}>{latestToast().content as ReactElement}</I18nProvider>);
    expect(toast.container.textContent).toContain(expectedTitle);
    expect(toast.container.textContent).toContain(sendingText);
    expect(toast.container.textContent).not.toContain("Sending order request");

    act(() => view.callback(successFlow.Confirmed({ signature: "sig-ok", slot: 1n, trackingRequest: undefined })));
    expect(toast.container.textContent).toContain(submittedText);
    expect(toast.container.textContent).not.toContain("Order request sent");

    const failFlow = makeStep(`${operation}-fail`);
    act(() => view.callback(failFlow.Submitted()));
    act(() => view.callback(failFlow.Error(new Error("rejected"))));
    const failToast = render(<I18nProvider i18n={i18n}>{latestToast().content as ReactElement}</I18nProvider>);
    expect(failToast.container.textContent).toContain(expectedTitle);
    expect(failToast.container.textContent).toContain(failedText);
    expect(failToast.container.textContent).not.toContain("Order request failed");
  });

  it.each(["wallet", "network", "dismiss", "unmount"] as const)(
    "ends tracking on a wallet or network change, even one switched back, and never reopens a toast: %s",
    async (close) => {
      const view = mount();
      const tracked = events("tracking");
      act(() => view.callback(tracked.step.Submitted()));
      const { toastId, onClose } = latestToast().options;
      act(() => view.callback(tracked.transaction.Confirmed({ signature: "creation", slot: 1n, trackingRequest })));
      const tracking = fakes.watching!;
      // This separate step is still pending when the session switches; no duplicate terminal event is fabricated.
      const inFlight = events("in-flight");
      act(() => view.callback(inFlight.step.Submitted()));
      const toast = render(<I18nProvider i18n={i18n}>{latestToast().content as ReactElement}</I18nProvider>);
      if (close === "wallet") {
        act(() => solanaActiveSession.publishWallet({ address: "wallet-B", signTransaction: undefined }));
        act(() => solanaActiveSession.publishWallet({ address: "wallet-A", signTransaction: undefined }));
      }
      if (close === "network") {
        act(() => selectSolana(false));
        act(() => selectSolana(true));
      }
      if (close === "dismiss") act(() => onClose!());
      if (close === "unmount") view.unmount();
      const isSessionEnded = close === "wallet" || close === "network";
      expect(tracking.signal.aborted).toBe(isSessionEnded);
      expect(fakes.dismiss.mock.calls.some(([id]) => id === toastId)).toBe(isSessionEnded);
      // Isolate cancellation from the separate session veto when the promise settles after switching back.
      const current =
        close === "wallet" ? vi.spyOn(solanaActiveSession, "getIsCurrent").mockReturnValue(true) : undefined;
      await act(async () => tracking.finish(executed));
      current?.mockRestore();
      expect(fakes.refresh).toHaveBeenCalledTimes(isSessionEnded ? 0 : 1);
      const count = fakes.toasts.length;
      const lateFailure = createPreparedSubmissionError({
        parentError: new Error("late failure"),
        confirmedSignatures: ["setup"],
        wrappedLamports: 3_000_000n,
      });
      act(() => view.callback(inFlight.step.Error(lateFailure)));
      // A reported transaction failure from a previous session must never change this wallet's Pay or UI.
      expect(fakes.report.mock.calls).toEqual([["solana.order", lateFailure]]);
      expect(fakes.switchPay.mock.calls).toEqual(isSessionEnded ? [] : [["tradebox"]]);
      if (isSessionEnded) expect(toast.container.textContent).toBe("");
      else expect(toast.container.textContent).toContain("Pay is set to WSOL");
      expect(fakes.toasts.length).toBe(count);
    }
  );
});

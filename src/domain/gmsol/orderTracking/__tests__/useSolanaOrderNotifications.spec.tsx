import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, cleanup, render } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setAbFlagEnabled } from "config/ab";
import { SOLANA_NETWORK_ID } from "config/chains";
import { setIsSolanaNetworkSelected } from "config/solanaNetwork";
import { TOAST_AUTO_CLOSE_TIME } from "config/ui";
import { GmxSdkProvider } from "context/GmxSdkContext/GmxSdkContext";
import { solanaActiveSession } from "lib/solana/activeSession";

import type { OrderLifecycleResult, TrackedOrder } from "../reduceOrderLifecycle";
import { useSolanaOrderNotifications } from "../useSolanaOrderNotifications";

const fakes = vi.hoisted(() => ({
  refresh: vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined),
  dismiss: vi.fn(),
  update: vi.fn(),
  toasts: [] as { content: unknown; options: { toastId: number; onClose?: () => void } }[],
  watching: undefined as { signal: AbortSignal; finish: (result?: unknown) => void } | undefined,
}));
vi.mock("react-toastify", () => ({
  toast: Object.assign(
    (content: unknown, options: { toastId: number; onClose?: () => void }) => {
      fakes.toasts.push({ content, options });
    },
    { dismiss: fakes.dismiss, update: fakes.update, isActive: () => true }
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
  refreshGmsolAccountDataAfterTransaction: (...args: unknown[]) => fakes.refresh(...args),
}));

beforeEach(() => {
  i18n.load("en", {});
  i18n.activate("en");
  setAbFlagEnabled("solanaNetwork", true);
  setIsSolanaNetworkSelected(true);
  solanaActiveSession.publishWallet({ address: "wallet-A" });
  fakes.toasts.length = 0;
  fakes.watching = undefined;
  fakes.refresh.mockClear();
  fakes.dismiss.mockClear();
  fakes.update.mockClear();
});
afterEach(() => {
  fakes.watching?.finish();
  cleanup();
  solanaActiveSession.publishWallet(undefined);
  setAbFlagEnabled("solanaNetwork", false);
  vi.useRealTimers();
});
function mount() {
  let value!: ReturnType<typeof useSolanaOrderNotifications>;
  function Probe() {
    value = useSolanaOrderNotifications();
    return null;
  }
  const view = render(
    <GmxSdkProvider>
      <Probe />
    </GmxSdkProvider>
  );
  return {
    begin: (trackExecution: boolean) =>
      value.begin({ owner: "wallet-A", operation: "create", orders: [], trackExecution }),
    unmount: view.unmount,
  };
}
const latestToast = () => fakes.toasts[fakes.toasts.length - 1];
// Renders the latest toast as the ToastContainer does: apart from the consumer that opened it.
function showToast() {
  const { content, options } = latestToast();
  render(<I18nProvider i18n={i18n}>{content as ReactElement}</I18nProvider>);
  return options;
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
const executed = {
  action: order,
  execution: "executed",
  trade: { signature: "execution", event: { fields: { slot: 42n } } },
};

describe("Solana order notification lifecycle", () => {
  it("keeps an unresolved toast open, marks a keeper cancel as an error and closes it once settled", async () => {
    vi.useFakeTimers();
    const view = mount();
    const notification = view.begin(true);
    const { toastId } = showToast();
    act(() => notification.submitted({ signatures: ["creation"], orders: [order] }));
    act(() => vi.advanceTimersByTime(TOAST_AUTO_CLOSE_TIME));
    expect(fakes.dismiss).not.toHaveBeenCalledWith(toastId);
    await act(async () =>
      fakes.watching!.finish({
        action: order,
        submission: "submitted",
        execution: "cancelled",
        closure: "closed",
        reason: "executed",
      } satisfies OrderLifecycleResult)
    );
    expect(fakes.update).toHaveBeenCalledWith(toastId, { type: "error" });
    act(() => vi.advanceTimersByTime(TOAST_AUTO_CLOSE_TIME));
    expect(fakes.dismiss).toHaveBeenCalledWith(toastId);
  });

  it("ends tracking on a wallet or network change, even one switched back, and never reopens a toast", async () => {
    for (const close of ["wallet", "network", "dismiss", "unmount"] as const) {
      const view = mount();
      const notification = view.begin(true);
      const { toastId, onClose } = latestToast().options;
      act(() => notification.submitted({ signatures: ["creation"], orders: [order] }));
      const tracking = fakes.watching!;
      if (close === "wallet") {
        act(() => solanaActiveSession.publishWallet({ address: "wallet-B" }));
        act(() => solanaActiveSession.publishWallet({ address: "wallet-A" }));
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
      act(() => notification.failed(new Error("late failure")));
      expect(fakes.toasts.length).toBe(count);
      cleanup();
      fakes.refresh.mockClear();
      fakes.dismiss.mockClear();
    }
  });
});

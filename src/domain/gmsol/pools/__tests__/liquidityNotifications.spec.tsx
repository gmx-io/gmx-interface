import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { getBase58Decoder } from "@solana/kit";
import { act, cleanup, render } from "@testing-library/react";
import { useEffect } from "react";
import { toast, ToastContainer, type ToastTransitionProps } from "react-toastify";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { setAbFlagEnabled } from "config/ab";
import { getExplorerUrl, SOLANA_NETWORK_ID } from "config/chains";
import { GMSOL_MARKETS } from "config/gmsol/markets";
import { setIsSolanaNetworkSelected } from "config/solanaNetwork";
import { solanaActiveSession } from "lib/wallets/activeSolanaSession";

import { LiquidityOperations } from "../liquidityOperations";
import { getGmsolLiquiditySubmission, saveGmsolLiquiditySubmission } from "../liquiditySubmission";

// Explicit Solana URLs must work even if the surrounding chain context is EVM.
vi.mock("lib/chains", () => ({ useChainId: () => ({ chainId: 42161 }) }));
const owner = "CTDLvGGXnoxvqLyTpGzdGLg9pD6JexKxKXSV8tqqo8bN";
const request = "So11111111111111111111111111111111111111112";
const signature = getBase58Decoder().decode(new Uint8Array(64).fill(7));
const executionSignature = getBase58Decoder().decode(new Uint8Array(64).fill(8));
const txUrl = (value: string) => `${getExplorerUrl(SOLANA_NETWORK_ID)}tx/${value}`;
function WithoutAnimation({ children, isIn, done }: ToastTransitionProps) {
  useEffect(() => {
    if (!isIn) done();
  }, [done, isIn]);
  return <>{children}</>;
}
function mount() {
  return render(
    <I18nProvider i18n={i18n}>
      <ToastContainer transition={WithoutAnimation} />
    </I18nProvider>
  );
}
function prepare(kind: "deposit" | "withdrawal" | "glvDeposit" | "glvWithdrawal" | "shift" = "deposit") {
  const runtime = new LiquidityOperations();
  const identity = {
    owner,
    request,
    kind,
    market: GMSOL_MARKETS[0].marketTokenAddress,
    glv: kind.startsWith("glv") ? owner : undefined,
    toMarket: kind === "shift" ? owner : undefined,
  };
  runtime.update(owner, {
    stage: "completed",
    terminalIdentity: { ...identity, request: owner },
    terminalSignature: executionSignature,
    creationSignature: executionSignature,
    error: "Old request error",
  });
  saveGmsolLiquiditySubmission({
    identity,
    owner,
    request,
    kind: "request",
    signature,
    confirmedSignatures: [],
    wrappedLamports: "0",
  });
  act(() => runtime.read(owner));
  return { runtime, identity };
}
beforeEach(() => {
  vi.useFakeTimers();
  i18n.load("en", {});
  i18n.activate("en");
  setAbFlagEnabled("solanaNetwork", true);
  setIsSolanaNetworkSelected(true);
  solanaActiveSession.publishWallet({ address: owner, walletId: "phantom", signTransaction: undefined });
});
afterEach(() => {
  cleanup();
  toast.dismiss();
  toast.clearWaitingQueue();
  solanaActiveSession.publishWallet(undefined);
  localStorage.clear();
  setAbFlagEnabled("solanaNetwork", false);
  setIsSolanaNetworkSelected(false);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("keeps request and keeper links in the shared notification across recovery outcomes TRD-116", async () => {
  for (const kind of ["deposit", "withdrawal", "glvDeposit", "glvWithdrawal", "shift"] as const) {
    const view = mount();
    const { runtime, identity } = prepare(kind);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(view.container.querySelectorAll(".StatusNotification")).toHaveLength(1);
    expect(view.container.querySelector("a")?.href).toBe(txUrl(signature));
    expect(view.container.textContent).not.toContain("Old request error");
    const pending = getGmsolLiquiditySubmission(owner)!;
    act(() => runtime.update(owner, { stage: "unknown" }));
    expect(view.container.textContent).toContain("Pool transaction result is unknown");
    expect(view.container.querySelectorAll(".spin")).toHaveLength(0);
    expect(view.container.querySelector("a")?.href).toBe(txUrl(signature));
    act(() => runtime.update(owner, { stage: "dismissed", terminalIdentity: identity, creationSignature: signature }));
    expect(view.container.textContent).toContain("Local tracking stopped. This does not cancel the transaction.");
    expect(getGmsolLiquiditySubmission(owner)?.signature).toBe(signature);
    act(() =>
      runtime.update(owner, { submission: { ...pending, confirmedRequestSlot: "100" }, stage: "executionPending" })
    );
    expect(view.container.textContent).toContain(
      kind === "shift"
        ? "Shift request sent"
        : kind.includes("Withdrawal") || kind === "withdrawal"
          ? "Sell request sent"
          : "Buy request sent"
    );
    act(() => runtime.read(owner));
    expect(view.container.querySelectorAll(".StatusNotification")).toHaveLength(1);
    act(() =>
      runtime.update(owner, {
        stage: "cancelled",
        terminalIdentity: identity,
        terminalSignature: executionSignature,
        creationSignature: signature,
        submission: undefined,
        error: "Pool transaction cancelled",
      })
    );
    expect(Array.from(view.container.querySelectorAll("a")).map((link) => link.href)).toEqual([
      txUrl(signature),
      txUrl(executionSignature),
    ]);
    expect(view.container.textContent).toContain("order cancelled");
    act(() => runtime.update(owner, { stage: "completed", error: undefined }));
    expect(view.container.textContent).toContain("order executed");
    // Another request must not overwrite the completed receipt while it is still visible.
    act(() =>
      runtime.update(owner, {
        stage: "signing",
        terminalIdentity: undefined,
        terminalSignature: undefined,
        creationSignature: undefined,
      })
    );
    expect(view.container.textContent).toContain("order executed");
    await act(() => vi.advanceTimersByTimeAsync(7001));
    expect(view.container.querySelector(".StatusNotification")).toBeNull();
    view.unmount();
  }
});

it("dismisses only presentation and isolates wallet sessions without losing durable pending TRD-116", async () => {
  for (const end of ["dismiss", "connector", "network", "flag"] as const) {
    const view = mount();
    const { runtime } = prepare();
    await act(() => vi.advanceTimersByTimeAsync(1));
    if (end === "dismiss") act(() => toast.dismiss());
    if (end === "connector")
      act(() =>
        solanaActiveSession.publishWallet({ address: owner, walletId: "solflare", signTransaction: undefined })
      );
    if (end === "network")
      act(() => {
        setIsSolanaNetworkSelected(false);
        solanaActiveSession.renewSession();
      });
    if (end === "flag")
      act(() => {
        setAbFlagEnabled("solanaNetwork", false);
        setIsSolanaNetworkSelected(false);
        solanaActiveSession.renewSession();
      });
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(view.container.querySelector(".StatusNotification")).toBeNull();
    expect(getGmsolLiquiditySubmission(owner)?.signature).toBe(signature);
    expect(runtime.get(owner).submission?.request).toBe(request);
    if (end === "dismiss") {
      act(() => runtime.read(owner));
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(view.container.querySelector(".StatusNotification")).toBeNull();
    }
    setAbFlagEnabled("solanaNetwork", true);
    setIsSolanaNetworkSelected(true);
    solanaActiveSession.publishWallet({ address: owner, walletId: "phantom", signTransaction: undefined });
    solanaActiveSession.renewSession();
    act(() => runtime.read(owner));
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(view.container.querySelector("a")?.href).toBe(txUrl(signature));
    view.unmount();
  }
});

it("retains a terminal result reached before its queued notification mounts TRD-116", async () => {
  const { runtime, identity } = prepare();
  act(() => {
    runtime.update(owner, {
      stage: "completed",
      terminalIdentity: identity,
      terminalSignature: executionSignature,
      creationSignature: signature,
      submission: undefined,
    });
    runtime.update(owner, {
      stage: "signing",
      terminalIdentity: undefined,
      terminalSignature: undefined,
      creationSignature: undefined,
    });
  });
  const view = mount();
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(view.container.textContent).toContain("Buy order executed");
  expect(Array.from(view.container.querySelectorAll("a")).map((link) => link.href)).toEqual([
    txUrl(signature),
    txUrl(executionSignature),
  ]);
});

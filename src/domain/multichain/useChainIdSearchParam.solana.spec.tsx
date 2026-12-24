import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, cleanup, render } from "@testing-library/react";
import type { PropsWithChildren } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import { renderHookProbe } from "domain/testUtils/renderHookProbe";

const calls = vi.hoisted(() => ({ select: vi.fn(), replace: vi.fn(), info: vi.fn() }));
vi.mock("react-router-dom", () => ({
  useHistory: () => ({ location: window.location, replace: calls.replace }),
  useLocation: () => window.location,
}));
vi.mock("wagmi", () => ({ useAccount: () => ({}) }));
vi.mock("lib/wallets/useIsWalletInitializing", () => ({ useIsWalletInitializing: () => false }));
vi.mock("lib/wallets", () => ({ selectSolanaNetworkInApp: calls.select, switchNetwork: vi.fn() }));
vi.mock("lib/helperToast", () => ({ helperToast: { info: calls.info } }));
vi.mock("lib/metrics", () => ({ metrics: {} }));
vi.mock("lib/chains", () => ({ useChainId: () => ({ networkId: ARBITRUM }) }));
vi.mock("components/Errors/errorToasts", () => ({}));
vi.mock("components/Modal/ModalWithPortal", () => ({ default: ({ children }: PropsWithChildren) => children }));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  localStorage.clear();
  i18n.load("en", {});
  i18n.activate("en");
  vi.stubGlobal("location", new URL("https://app.gmx.io/trade?chainId=solana&ref=test"));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete window.__uiFlagsPrefetch;
  localStorage.clear();
});

async function mountLink() {
  const { useChainIdSearchParam } = await import("./useChainIdSearchParam");
  return renderHookProbe(
    () => useChainIdSearchParam({ settlementChainId: ARBITRUM, setSettlementChainId: vi.fn() }),
    undefined
  );
}

it("selects an approved link once and removes only chainId", async () => {
  const launch = await import("config/solanaLaunch");
  window.__uiFlagsPrefetch = { arbitrum: Promise.resolve({ isSolanaNetworkEnabled: { enabled: true } }) };
  await launch.initializeSolanaLaunch();
  launch.beginWalletSetup();
  const view = await mountLink();
  view.rerender();
  expect(calls.select).toHaveBeenCalledOnce();
  expect(calls.replace).toHaveBeenCalledWith({ pathname: "/trade", search: "ref=test" });
});

it("clears a timed-out selector and offers a new tab on late approval without switching the active wallet", async () => {
  const launch = await import("config/solanaLaunch");
  let answer!: (flags: unknown) => void;
  window.__uiFlagsPrefetch = {
    arbitrum: new Promise((resolve) => {
      answer = resolve;
    }),
  };
  vi.useFakeTimers();
  const pending = launch.initializeSolanaLaunch();
  await vi.advanceTimersByTimeAsync(5000);
  await pending;
  vi.useRealTimers();
  launch.beginWalletSetup();
  const link = await mountLink();
  expect(calls.info).toHaveBeenCalledOnce();
  const { GmTradeModal } = await import("components/NetworkDropdown/SolanaNetworkItem");
  const view = render(
    <I18nProvider i18n={i18n}>
      <GmTradeModal isVisible setIsVisible={vi.fn()} />
    </I18nProvider>
  );
  expect(view.queryByText("Open Solana on GMX in a new tab")).toBeNull();
  await act(async () => answer({ isSolanaNetworkEnabled: { enabled: true } }));
  const open = view.getByText("Open Solana on GMX in a new tab").closest("a");
  expect(open?.target).toBe("_blank");
  expect(open!.pathname + open!.search).toBe("/trade?chainId=solana");
  link.rerender();
  expect(calls.replace).toHaveBeenCalledWith({ pathname: "/trade", search: "ref=test" });
  expect(calls.select).not.toHaveBeenCalled();
});

it.each([true, false])(
  "clears only the failed selector and keeps the original link for explicit retry (recovered=%s)",
  async (recovered) => {
    const original = "https://app.gmx.io/trade/short?market=SOL&chainId=solana&ref=test";
    vi.stubGlobal("location", new URL(original));
    const launch = await import("config/solanaLaunch");
    window.__uiFlagsPrefetch = { arbitrum: Promise.resolve(null) };
    await launch.initializeSolanaLaunch();
    launch.beginWalletSetup();
    const link = await mountLink();
    expect(calls.replace).toHaveBeenCalledExactlyOnceWith({ pathname: "/trade/short", search: "market=SOL&ref=test" });
    const toast = render(<I18nProvider i18n={i18n}>{calls.info.mock.calls[0][0]}</I18nProvider>);
    const retry = toast.getByRole("link", { name: "Retry the original link in a new tab" });
    expect(retry.getAttribute("href")).toBe(original);
    expect(retry.getAttribute("target")).toBe("_blank");
    link.unmount();

    // A subsequent reload must never replay the stale selector or block on the keeper.
    const { pathname, search } = calls.replace.mock.calls[0][0];
    vi.stubGlobal("location", new URL(pathname + "?" + search, original));
    vi.resetModules();
    const reload = await import("config/solanaLaunch");
    window.__uiFlagsPrefetch = {
      arbitrum: recovered
        ? Promise.resolve({ isSolanaNetworkEnabled: { enabled: true } })
        : new Promise(() => undefined),
    };
    await reload.initializeSolanaLaunch();
    expect(reload.getSolanaLaunchStatus()).toBe(recovered ? "on" : "pending");
    reload.beginWalletSetup();
    await mountLink();
    expect(calls.info).toHaveBeenCalledOnce();
    expect(calls.select).not.toHaveBeenCalled();
  }
);

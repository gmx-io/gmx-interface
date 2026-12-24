import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import type { PropsWithChildren } from "react";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("components/Tooltip/StandardTooltip", () => ({ default: () => null }));

// Keep the real row and switch, without running browser animations across simulated reloads.
vi.mock("framer-motion", () => ({
  AnimatePresence: ({ children }: PropsWithChildren) => children,
  motion: { div: ({ children }: PropsWithChildren) => <div>{children}</div> },
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  delete window.__uiFlagsPrefetch;
});

it("switches Solana off and back on through release QA settings across reloads", async () => {
  vi.stubGlobal("location", new URL("https://release.gmx-interface.pages.dev/trade"));
  const reload = vi.spyOn(document.location, "reload").mockImplementation(() => undefined);
  localStorage.clear();
  localStorage.setItem("SELECTED_SOLANA_NETWORK", "true");

  for (const enabled of [true, false, true]) {
    vi.resetModules();
    window.__uiFlagsPrefetch = { arbitrum: Promise.resolve({ isSolanaNetworkEnabled: { enabled: !enabled } }) };
    const { initializeSolanaLaunch } = await import("config/solanaLaunch");
    await initializeSolanaLaunch();
    const { getIsSolanaNetworkSelected } = await import("config/solanaNetwork");
    expect(getIsSolanaNetworkSelected()).toBe(enabled);
    if (reload.mock.calls.length === 2) break;

    const { AbFlagSettings } = await import("./AbFlagsSettings");
    i18n.load("en", {});
    i18n.activate("en");
    const view = render(
      <I18nProvider i18n={i18n}>
        <AbFlagSettings />
      </I18nProvider>
    );
    fireEvent.click(view.getByText("AB flags"));
    const label = await view.findByText("solanaNetwork");
    fireEvent.click(label.nextElementSibling!.firstElementChild!);
    expect(reload).toHaveBeenCalledTimes(enabled ? 1 : 2);
    view.unmount();
  }
});

import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "lib/monkeyPatching";

import {
  ARBITRUM,
  AVALANCHE_FUJI,
  type ContractsChainId,
  type NetworkId,
  SOLANA_NETWORK_ID,
} from "config/chains";
import { getAllowedSlippageKey } from "config/localStorage";
import { SettingsContextProvider, useSettings } from "context/SettingsContext/SettingsContextProvider";
import { DisabledSubaccountContextProvider } from "context/SubaccountContext/SubaccountContextProvider";

import { SettingsModal } from "../SettingsModal";

const chainState: {
  chainId: ContractsChainId;
  networkId: NetworkId;
  srcChainId: undefined;
} = {
  chainId: ARBITRUM,
  networkId: SOLANA_NETWORK_ID,
  srcChainId: undefined,
};

vi.mock("lib/chains", () => ({
  useChainId: () => chainState,
}));

vi.mock("lib/wallets/useWallet", () => ({
  default: () => ({ account: undefined }),
}));

vi.mock("lib/wallets/useWalletSessionChains", () => ({
  useWalletCanSignTypedData: () => ({ canSignTypedData: false }),
}));

vi.mock("context/NotificationsContext/NotificationsContextProvider", () => ({
  useNotificationsContext: () => ({ status: "unsupported" }),
}));

vi.mock("components/Modal/SlideModal", () => ({
  SlideModal: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

vi.mock("../DisplaySettings", () => ({
  DisplaySettings: () => null,
}));

vi.mock("../NotificationsSettings", () => ({
  NotificationsSettings: () => null,
}));

vi.mock("../DebugSettings", () => ({
  DebugSettings: () => null,
}));

let currentSavedSlippage: number | undefined;

function SlippageProbe() {
  currentSavedSlippage = useSettings().savedAllowedSlippage;
  return null;
}

describe("Solana default slippage settings TRD-399", () => {
  beforeEach(() => {
    localStorage.clear();
    i18n.load("en", {});
    i18n.activate("en");
    chainState.chainId = ARBITRUM;
    chainState.networkId = SOLANA_NETWORK_ID;
    currentSavedSlippage = undefined;
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it("exposes only Default allowed slippage in Solana Trading settings and persists per network TRD-399", () => {
    localStorage.setItem(JSON.stringify(getAllowedSlippageKey(ARBITRUM)), JSON.stringify(80));

    const view = render(
      <I18nProvider i18n={i18n}>
        <SettingsContextProvider>
          <DisabledSubaccountContextProvider>
            <SlippageProbe />
            <SettingsModal isSettingsVisible setIsSettingsVisible={vi.fn()} />
          </DisabledSubaccountContextProvider>
        </SettingsContextProvider>
      </I18nProvider>
    );

    expect(screen.getByText("Trading")).toBeTruthy();
    expect(view.container.textContent).toContain("Default allowed slippage");
    for (const evmControl of [
      "Trading mode",
      "Settlement chain",
      "TWAP number of parts",
      "Max network fee buffer",
      "Send remaining margin to",
      "Auto-cancel TP/SL",
      "Enable external swaps",
      "Set acceptable price impact",
    ]) {
      expect(view.container.textContent).not.toContain(evmControl);
    }

    const input = view.container.querySelector("input")!;
    expect(input.value).toBe("1");
    expect(currentSavedSlippage).toBe(100);

    fireEvent.change(input, { target: { value: "0.55" } });

    expect(currentSavedSlippage).toBe(55);
    expect(JSON.parse(localStorage.getItem(JSON.stringify(getAllowedSlippageKey(SOLANA_NETWORK_ID)))!)).toBe(55);
    expect(JSON.parse(localStorage.getItem(JSON.stringify(getAllowedSlippageKey(ARBITRUM)))!)).toBe(80);

    chainState.networkId = ARBITRUM;
    view.rerender(
      <I18nProvider i18n={i18n}>
        <SettingsContextProvider>
          <SlippageProbe />
        </SettingsContextProvider>
      </I18nProvider>
    );
    expect(currentSavedSlippage).toBe(80);

    chainState.networkId = SOLANA_NETWORK_ID;
    view.rerender(
      <I18nProvider i18n={i18n}>
        <SettingsContextProvider>
          <SlippageProbe />
        </SettingsContextProvider>
      </I18nProvider>
    );
    expect(currentSavedSlippage).toBe(55);
  });

  it("keeps the EVM-only Trading settings on an EVM network TRD-399", () => {
    // Fuji has no Express, so the Trading tab renders without the Express section.
    chainState.chainId = AVALANCHE_FUJI;
    chainState.networkId = AVALANCHE_FUJI;

    const view = render(
      <I18nProvider i18n={i18n}>
        <SettingsContextProvider>
          <DisabledSubaccountContextProvider>
            <SettingsModal isSettingsVisible setIsSettingsVisible={vi.fn()} />
          </DisabledSubaccountContextProvider>
        </SettingsContextProvider>
      </I18nProvider>
    );

    for (const evmControl of [
      "Default allowed slippage",
      "TWAP number of parts",
      "Max network fee buffer",
      "Auto-cancel TP/SL",
      "Enable external swaps",
      "Set acceptable price impact",
    ]) {
      expect(view.container.textContent).toContain(evmControl);
    }
    expect(view.container.textContent).not.toContain("Trading mode");
  });
});

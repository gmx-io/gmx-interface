import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import { USD_DECIMALS } from "config/factors";
import type { TokenData } from "domain/synthetics/tokens/types";
import { expandDecimals } from "lib/numbers";
import { getTokenBySymbol } from "sdk/configs/tokens";
import { TokenBalanceType } from "sdk/utils/tokens/types";

import { HAIR_SPACE } from "components/NumericValue/NumericValue";

import { PositionEditorCollateralSelector } from "./PositionEditorCollateralSelector";

const originalAnimate = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "animate");
const PRICE = expandDecimals(1, USD_DECIMALS);
const token = getTokenBySymbol(ARBITRUM, "USDC");

function usdc(balance: number, balanceType: TokenBalanceType): TokenData {
  return {
    ...token,
    prices: { minPrice: PRICE, maxPrice: PRICE },
    balance: expandDecimals(balance, token.decimals),
    balanceType,
  };
}

const OPTIONS = [usdc(2450, TokenBalanceType.Wallet), usdc(1830, TokenBalanceType.GmxAccount)];

beforeAll(() => {
  i18n.load("en", {});
  i18n.activate("en");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  if (originalAnimate) Object.defineProperty(HTMLElement.prototype, "animate", originalAnimate);
  else Reflect.deleteProperty(HTMLElement.prototype, "animate");
});

describe.each([
  ["computer", false],
  ["phone", true],
])("PositionEditorCollateralSelector on a %s", (_, isPhone) => {
  beforeEach(() => {
    // the phone sheet slides in with an animation
    Object.defineProperty(HTMLElement.prototype, "animate", {
      configurable: true,
      value: () => ({ cancel: () => undefined, addEventListener: () => undefined }),
    });
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: isPhone,
      media: query,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
  });

  it("shows where each balance is, with its own amount and USD value, and selects that balance", async () => {
    const onSelect = vi.fn();
    render(
      <I18nProvider i18n={i18n}>
        <PositionEditorCollateralSelector
          networkId={ARBITRUM}
          selectedTokenSymbol="USDC"
          isCollateralTokenFromGmxAccount={false}
          options={OPTIONS}
          onSelect={onSelect}
          variant="balance"
        />
      </I18nProvider>
    );

    fireEvent.click(document.querySelector('[data-qa="collateral-in-selector-button"], .SelectorBase-button')!);
    await waitFor(() =>
      expect(document.querySelectorAll('[data-qa="collateral-in-selector-row-USDC"]')).toHaveLength(2)
    );

    const rows = Array.from(document.querySelectorAll('[data-qa="collateral-in-selector-row-USDC"]'));
    expect(rows.map((row) => row.textContent)).toEqual([
      `USDCArbitrum2,450.00$${HAIR_SPACE}2,450.00`,
      `USDCGMX Account1,830.00$${HAIR_SPACE}1,830.00`,
    ]);

    fireEvent.click(screen.getByText("GMX Account"));
    expect(onSelect).toHaveBeenCalledWith(token.address, true);
  });
});

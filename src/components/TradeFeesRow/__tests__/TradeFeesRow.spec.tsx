import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { SOLANA_NETWORK_ID, type NetworkId } from "config/chains";
import { selectMarketsInfoData, selectTokensData } from "context/SyntheticsStateContext/selectors/globalSelectors";
import { ARBITRUM } from "sdk/configs/chains";
import type { TokenData } from "sdk/utils/tokens/types";

import { TradeFeesRow } from "../TradeFeesRow";

const SOLANA_USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SOLANA_WSOL = "So11111111111111111111111111111111111111112";
const SOLANA_MARKET = "7x2R9j4N3kP8mQ5vT1wY6zL4cB9nF2dH8sK3pV7qM1nE";
const TEST_USD = 10n ** 30n;
const TEST_TOTAL_FEES = { deltaUsd: -TEST_USD, bps: -10n, precisePercentage: -1000n };
const TEST_SWAP_FEES = [
  {
    tokenInAddress: SOLANA_USDC,
    tokenOutAddress: SOLANA_WSOL,
    marketAddress: SOLANA_MARKET,
    deltaUsd: -TEST_USD,
    bps: -10n,
    precisePercentage: -1000n,
  },
];

const selectorValues = new Map<unknown, unknown>();
let chainIdState: { chainId: number; networkId: NetworkId } = {
  chainId: ARBITRUM,
  networkId: SOLANA_NETWORK_ID,
};

vi.mock("context/SyntheticsStateContext/utils", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  useSelector: (selector: unknown) => selectorValues.get(selector),
}));

vi.mock("context/SyntheticsStateContext/hooks/settingsHooks", () => ({
  useShowDebugValues: () => false,
}));

vi.mock("context/SettingsContext/SettingsContextProvider", () => ({
  useSettings: () => ({ breakdownNetPriceImpactEnabled: false }),
}));

vi.mock("lib/chains", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  useChainId: () => chainIdState,
}));

vi.mock("domain/synthetics/common/useIncentiveStats", () => ({
  useTradingIncentives: () => undefined,
}));

vi.mock("domain/synthetics/tokens/useAirdroppedTokenTitle", () => ({
  useTradingAirdroppedTokenTitle: () => undefined,
}));

vi.mock("components/Tooltip/StandardTooltip", () => ({
  default: ({ handle, content }: { handle: ReactNode; content?: ReactNode }) => (
    <div>
      <div>{handle}</div>
      <div>{content}</div>
    </div>
  ),
}));

beforeAll(() => {
  i18n.load("en", {});
  i18n.activate("en");
});

afterEach(() => {
  cleanup();
  selectorValues.clear();
});

describe("TradeFeesRow", () => {
  it("resolves Solana swap fee token symbols from tokensData without throwing on EVM chainId", () => {
    chainIdState = { chainId: ARBITRUM, networkId: SOLANA_NETWORK_ID };
    selectorValues.set(selectTokensData, {
      [SOLANA_USDC]: { address: SOLANA_USDC, symbol: "USDC", decimals: 6 } as TokenData,
      [SOLANA_WSOL]: { address: SOLANA_WSOL, symbol: "WSOL", decimals: 9 } as TokenData,
    });
    selectorValues.set(selectMarketsInfoData, {
      [SOLANA_MARKET]: { indexTokenAddress: SOLANA_WSOL },
    });

    render(
      <I18nProvider i18n={i18n}>
        <TradeFeesRow feesType="increase" tradeMath="gmsol" totalFees={TEST_TOTAL_FEES} swapFees={TEST_SWAP_FEES} />
      </I18nProvider>
    );

    expect(screen.getByText(/Swap USDC to WSOL/)).toBeTruthy();
  });

  it("does not throw when a stale Solana swap address renders while switched back to EVM", () => {
    chainIdState = { chainId: ARBITRUM, networkId: ARBITRUM };
    selectorValues.set(selectTokensData, {});
    selectorValues.set(selectMarketsInfoData, {});

    expect(() =>
      render(
        <I18nProvider i18n={i18n}>
          <TradeFeesRow feesType="swap" tradeMath={undefined} totalFees={TEST_TOTAL_FEES} swapFees={TEST_SWAP_FEES} />
        </I18nProvider>
      )
    ).not.toThrow();
  });
});

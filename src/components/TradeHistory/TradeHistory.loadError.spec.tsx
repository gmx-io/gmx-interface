import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { SWRConfig } from "swr";
import { afterEach, expect, it, vi } from "vitest";

import { SOLANA_NETWORK_ID } from "config/chains";

import { TradeHistory } from "./TradeHistory";

const { fetchPage, markets } = vi.hoisted(() => ({
  fetchPage: vi.fn(),
  markets: { market: {} },
}));

vi.mock("@privy-io/react-auth", () => import("../../../playwright/mocks/privyReactAuth"));
vi.mock("@privy-io/wagmi", () => import("../../../playwright/mocks/privyWagmi"));
vi.mock("context/SettingsContext/SettingsContextProvider", () => ({ useSettings: () => ({}) }));
vi.mock("context/SyntheticsStateContext/hooks/globalsHooks", () => ({
  useMarketsInfoData: () => markets,
  useTokensData: () => markets,
}));
vi.mock("context/SyntheticsStateContext/hooks/settingsHooks", () => ({ useShowDebugValues: () => false }));
vi.mock("context/SyntheticsStateContext/utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("context/SyntheticsStateContext/utils")>()),
  useSelector: () => undefined,
}));
vi.mock("domain/gmsol/tradeHistory/fetchGmsolTradeActions", () => ({ fetchGmsolTradeActions: fetchPage }));
vi.mock("domain/synthetics/positions/usePositionsConstants", () => ({ usePositionsConstantsRequest: () => ({}) }));
vi.mock("lib/chains", () => ({ useChainId: () => ({ networkId: SOLANA_NETWORK_ID }) }));
vi.mock("lib/indexers", () => ({ getSubsquidGraphClient: () => undefined }));
vi.mock("lib/useBreakpoints", () => ({ useBreakpoints: () => ({}) }));
vi.mock("lib/wallets/solanaWalletSession", () => ({ useSolanaWalletSession: () => ({ isRestoring: false }) }));
vi.mock("components/TableMarketFilter/MarketFilterLongShort", () => ({ MarketFilterLongShort: () => null }));
vi.mock("./filters/ActionFilter", () => ({ ActionFilter: () => null }));
vi.mock("./useDownloadAsCsv", () => ({ useDownloadAsCsv: () => ({}) }));

const SWR_TEST_CONFIG = { provider: () => new Map(), shouldRetryOnError: false, revalidateOnFocus: false };

afterEach(cleanup);

it.each<{ dateRange: [Date | undefined, Date | undefined]; emptyText: string }>([
  { dateRange: [undefined, undefined], emptyText: "No trades yet" },
  { dateRange: [new Date("2026-01-01"), undefined], emptyText: "No trades match the selected filters" },
])(
  "distinguishes a failed Solana history request from the empty result '$emptyText'",
  async ({ dateRange, emptyText }) => {
    i18n.load("en", {});
    i18n.activate("en");
    fetchPage.mockReset().mockRejectedValueOnce(new Error("SQD unavailable")).mockResolvedValue({ tradeActions: [] });

    const onDateRangeChange = vi.fn();
    const view = render(
      <I18nProvider i18n={i18n}>
        <SWRConfig value={SWR_TEST_CONFIG}>
          <TradeHistory account="owner" dateRange={dateRange} onDateRangeChange={onDateRangeChange} />
        </SWRConfig>
      </I18nProvider>
    );

    expect(await view.findByText("Failed to load trade history")).toBeTruthy();
    expect(view.queryByText(emptyText)).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "Retry" }));
    expect(await view.findByText(emptyText)).toBeTruthy();
    expect(view.queryByText("Failed to load trade history")).toBeNull();
    expect(fetchPage).toHaveBeenCalledTimes(2);
  }
);

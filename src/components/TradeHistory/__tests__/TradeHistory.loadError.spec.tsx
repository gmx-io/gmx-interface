import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { useState } from "react";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { SOLANA_NETWORK_ID } from "config/chains";
import { HttpClient } from "sdk/utils/http/http";

import { TradeHistory } from "../TradeHistory";

const { fetchPage, markets, query, network } = vi.hoisted(() => ({
  fetchPage: vi.fn(),
  query: vi.fn(),
  network: { id: 0 },
  markets: { market: {} },
}));

vi.mock("@privy-io/react-auth", () => import("../../../../playwright/mocks/privyReactAuth"));
vi.mock("@privy-io/wagmi", () => import("../../../../playwright/mocks/privyWagmi"));
vi.mock("context/SettingsContext/SettingsContextProvider", () => ({ useSettings: () => ({}) }));
vi.mock("context/SyntheticsStateContext/hooks/globalsHooks", () => ({
  useMarketsInfoData: () => markets,
  useTokensData: () => markets,
}));
vi.mock("context/SyntheticsStateContext/hooks/settingsHooks", () => ({ useShowDebugValues: () => false }));
vi.mock("context/SyntheticsStateContext/utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("context/SyntheticsStateContext/utils")>()),
  useSelector: () => 42161,
}));
vi.mock("domain/gmsol/tradeHistory/fetchGmsolTradeActions", () => ({ fetchGmsolTradeActions: fetchPage }));
vi.mock("domain/synthetics/positions/usePositionsConstants", () => ({
  usePositionsConstantsRequest: () => ({ positionsConstants: { minCollateralUsd: 0n } }),
}));
vi.mock("lib/chains", () => ({ useChainId: () => ({ networkId: network.id }) }));
vi.mock("lib/indexers", () => ({ getEvmEnvioGraphClient: () => ({ query }) }));
vi.mock("lib/useBreakpoints", () => ({ useBreakpoints: () => ({}) }));
vi.mock("lib/wallets/solanaWalletSession", () => ({ useSolanaWalletSession: () => ({ isRestoring: false }) }));
vi.mock("components/TableMarketFilter/MarketFilterLongShort", () => ({ MarketFilterLongShort: () => null }));
vi.mock("../filters/ActionFilter", () => ({ ActionFilter: () => null }));
vi.mock("../useDownloadAsCsv", () => ({ useDownloadAsCsv: () => ({}) }));

vi.mock("../TradeHistoryRow/TradeHistoryRow", () => ({
  TradeHistoryRow: ({ tradeAction }: { tradeAction: { id: string } }) => (
    <tr>
      <td>{tradeAction.id}</td>
    </tr>
  ),
}));

const SWR_TEST_CONFIG = { provider: () => new Map(), shouldRetryOnError: false, revalidateOnFocus: false };

beforeEach(() => {
  network.id = SOLANA_NETWORK_ID;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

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

it("retries the selected Solana position lookup before loading its trades", async () => {
  i18n.load("en", {});
  i18n.activate("en");
  const position = { contractKey: "position", increasedAtTime: 1n, tradeId: 4n, updatedAtSlot: 90n };
  const anchorResponse = {
    data: { matches: [{ id: "30", afterSizeInUsd: "100", afterTradeId: "4", afterUpdatedAtSlot: "90" }] },
  };
  const retry = Promise.withResolvers<typeof anchorResponse>();
  const postJson = vi
    .spyOn(HttpClient.prototype, "postJson")
    .mockResolvedValueOnce({ errors: [{ message: "SQD unavailable" }] })
    .mockReturnValueOnce(retry.promise)
    .mockResolvedValueOnce({ data: { opening: [{ id: "25" }], previousClose: [], close: [], nextOpening: [] } });
  fetchPage.mockReset().mockResolvedValue({ tradeActions: [] });

  function PositionHistory() {
    const [selectedPosition, setSelectedPosition] = useState<typeof position | undefined>(position);

    return (
      <TradeHistory
        account="owner"
        viewPositionHistory={selectedPosition}
        onViewPositionHistoryConsumed={() => setSelectedPosition(undefined)}
      />
    );
  }

  const view = render(
    <I18nProvider i18n={i18n}>
      <SWRConfig value={SWR_TEST_CONFIG}>
        <PositionHistory />
      </SWRConfig>
    </I18nProvider>
  );

  expect(await view.findByText("Failed to load trade history")).toBeTruthy();
  expect(view.queryByText("No trades match the selected filters")).toBeNull();
  expect(fetchPage).not.toHaveBeenCalled();
  const retryButton = view.getByRole("button", { name: "Retry" });
  fireEvent.click(retryButton);
  expect(retryButton.hasAttribute("disabled")).toBe(true);
  await waitFor(() => expect(postJson.mock.calls[1]).toEqual(postJson.mock.calls[0]));
  expect(fetchPage).not.toHaveBeenCalled();

  await act(async () => retry.resolve(anchorResponse));

  expect(await view.findByText("No trades match the selected filters")).toBeTruthy();
  expect(view.queryByText("Failed to load trade history")).toBeNull();
  expect(fetchPage).toHaveBeenCalledWith(
    expect.objectContaining({
      account: "owner",
      positionLifecycle: { positionKey: "position", openingId: "25", endId: "30" },
    })
  );

  fireEvent.click(view.getByRole("button", { name: "Clear position history filter" }));
  expect(await view.findByText("No trades yet")).toBeTruthy();
  expect(fetchPage).toHaveBeenLastCalledWith(
    expect.objectContaining({ account: "owner", positionLifecycle: undefined })
  );
});

it("retries an older Solana cursor without losing the selected page or loaded rows", async () => {
  i18n.load("en", {});
  i18n.activate("en");
  const olderPage = { tradeActions: [{ id: "older-trade", transactionHash: "known" }] };
  const retry = Promise.withResolvers<typeof olderPage>();
  let olderAttempts = 0;
  fetchPage.mockReset().mockImplementation(({ cursor }) => {
    if (cursor) {
      if (olderAttempts++ === 0) throw new Error("SQD unavailable");
      return retry.promise;
    }
    return {
      tradeActions: Array.from({ length: 50 }, (_, index) => ({ id: `trade-${index}`, transactionHash: "known" })),
      nextCursor: "older",
    };
  });
  const view = render(
    <I18nProvider i18n={i18n}>
      <SWRConfig value={SWR_TEST_CONFIG}>
        <TradeHistory account="owner" />
      </SWRConfig>
    </I18nProvider>
  );

  await view.findByText("trade-0");
  await waitFor(() => expect(olderAttempts).toBe(1));
  fireEvent.click(view.getByRole("button", { name: "Next" }));
  expect(view.getByText("trade-25")).toBeTruthy();
  expect(view.getByRole("button", { name: "2" }).getAttribute("aria-current")).toBe("page");
  expect(view.getByRole("button", { name: "Next" })).toHaveProperty("disabled", true);
  expect(await view.findByText("Failed to load trade history")).toBeTruthy();

  const retryButton = view.getByRole("button", { name: "Retry" });
  fireEvent.click(retryButton);
  await waitFor(() => expect(olderAttempts).toBe(2));
  expect(view.getByText("trade-25")).toBeTruthy();
  expect(view.getByRole("button", { name: "2" }).getAttribute("aria-current")).toBe("page");

  await act(async () => retry.resolve(olderPage));
  await waitFor(() => expect(view.queryByText("Failed to load trade history")).toBeNull());
  expect(view.queryByRole("button", { name: "Retry" })).toBeNull();
  expect(view.getByText("trade-25")).toBeTruthy();
  expect(view.getByRole("button", { name: "2" }).getAttribute("aria-current")).toBe("page");
  fireEvent.click(view.getByRole("button", { name: "Next" }));
  expect(await view.findByText("older-trade")).toBeTruthy();
  expect(view.getByRole("button", { name: "Next" })).toHaveProperty("disabled", true);
  expect(fetchPage.mock.calls.filter(([key]) => !key.cursor)).toHaveLength(1);
});

const EVM_HISTORY_CASES: { dateRange: [Date | undefined, Date | undefined]; emptyText: string }[] = [
  { dateRange: [undefined, undefined], emptyText: "No trades yet" },
  { dateRange: [new Date("2026-01-01"), undefined], emptyText: "No trades match the selected filters" },
];

it("distinguishes EVM history failures from empty results and retries the request", async () => {
  network.id = 42161;
  i18n.load("en", {});
  i18n.activate("en");

  for (const { dateRange, emptyText } of EVM_HISTORY_CASES) {
    query
      .mockReset()
      .mockRejectedValueOnce(new Error("Envio unavailable"))
      .mockRejectedValueOnce(new Error("Envio still unavailable"))
      .mockResolvedValue({ data: { tradeActions: [], tradeActionsConnection: { totalCount: 0 } } });
    const view = render(
      <I18nProvider i18n={i18n}>
        <SWRConfig value={SWR_TEST_CONFIG}>
          <TradeHistory
            account="0x0000000000000000000000000000000000000001"
            hideDashboardLink
            dateRange={dateRange}
            onDateRangeChange={vi.fn()}
          />
        </SWRConfig>
      </I18nProvider>
    );

    expect(await view.findByText("Failed to load trade history")).toBeTruthy();
    expect(view.queryByText(emptyText)).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(query).toHaveBeenCalledTimes(2));
    expect(await view.findByText("Failed to load trade history")).toBeTruthy();
    fireEvent.click(view.getByRole("button", { name: "Retry" }));
    expect(await view.findByText(emptyText)).toBeTruthy();
    expect(view.queryByText("Failed to load trade history")).toBeNull();
    view.unmount();
  }
});

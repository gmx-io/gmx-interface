import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ARBITRUM, SOLANA_NETWORK_ID, type NetworkId } from "config/chains";

import { MainRoutes } from "../MainRoutes";

const network = vi.hoisted(() => ({ id: 0 as NetworkId }));
const statsChunk = vi.hoisted(() => {
  let load: (() => void) | undefined;
  const loaded = new Promise<void>((resolve) => (load = resolve));
  return { loaded, load: () => load?.() };
});

const STATS_ENTRIES = ["/stats"];
const TRADE_ENTRIES = ["/trade"];
// lingui id of "Stats"; a msg macro here would add this spec to the catalogs
const STATS_MESSAGE_ID = "29Hx9U";

vi.mock("lib/chains", () => ({ useChainId: () => ({ chainId: ARBITRUM, networkId: network.id }) }));
vi.mock("components/AppPageLayout/AppPageLayout", () => ({
  default: ({ title, children }: { title: string; children: React.ReactNode }) => (
    <div data-testid="app-page-layout" data-title={title}>
      {children}
    </div>
  ),
}));
vi.mock("pages/Stats/StatsPage", async (importOriginal) => {
  await statsChunk.loaded;
  return importOriginal();
});
// the Solana trade chunk never finishes loading here
vi.mock("domain/gmsol/GmsolSyntheticsStateProvider", () => new Promise(() => undefined));
vi.mock("pages/Stats/StatsChartCard", () => ({ StatsChartCard: () => null }));
vi.mock("pages/Stats/StatsOverview", () => ({ OverviewTop: () => null, SectionHeading: () => null }));
vi.mock("pages/Stats/StatsSpecialCards", () => ({
  BuybackCard: () => null,
  FeeFlowCard: () => null,
  GmxTokenTop: () => null,
  HoldersCard: () => null,
  HoldingsCard: () => null,
  TopUsersCard: () => null,
  TreasuryKpis: () => null,
}));

function openPage(initialEntries: string[]) {
  render(
    <I18nProvider i18n={i18n}>
      <MemoryRouter initialEntries={initialEntries}>
        <MainRoutes openSettings={vi.fn()} />
      </MemoryRouter>
    </I18nProvider>
  );
}

beforeEach(() => {
  network.id = ARBITRUM;
  i18n.loadAndActivate({ locale: "en", messages: {} });
  vi.stubGlobal("scrollTo", vi.fn());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("keeps the app layout on screen while the Stats chunk loads, then shows the page inside it", async () => {
  openPage(STATS_ENTRIES);

  const layout = screen.getByTestId("app-page-layout");
  expect(layout.dataset.title).toBe("Stats");
  expect(layout.textContent).toBe("Loading...");

  await act(async () => {
    statsChunk.load();
    await import("pages/Stats/StatsPage");
  });

  expect(await screen.findByText("Data is provisional and may contain mistakes.")).toBeTruthy();
  expect(screen.getAllByTestId("app-page-layout")).toEqual([layout]);
});

it("translates the layout title when the language changes", () => {
  openPage(STATS_ENTRIES);

  act(() => i18n.loadAndActivate({ locale: "de", messages: { [STATS_MESSAGE_ID]: "Statistiken" } }));

  expect(screen.getByTestId("app-page-layout").dataset.title).toBe("Statistiken");
});

it("keeps the app layout on screen while the Solana trade chunk loads", () => {
  network.id = SOLANA_NETWORK_ID;
  openPage(TRADE_ENTRIES);

  const layout = screen.getByTestId("app-page-layout");
  expect(layout.dataset.title).toBe("Trade");
  expect(layout.textContent).toBe("Loading...");
});

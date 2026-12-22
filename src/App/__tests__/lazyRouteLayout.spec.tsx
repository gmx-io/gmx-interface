import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ARBITRUM, SOLANA_NETWORK_ID, type NetworkId } from "config/chains";

import { MainRoutes } from "../MainRoutes";

const network = vi.hoisted(() => ({ id: 0 as NetworkId }));
const pendingChunk = vi.hoisted(() => {
  const never = new Promise<never>(() => undefined);
  return {
    Page: () => {
      throw never;
    },
  };
});
const statsChunk = vi.hoisted(() => {
  let load: (() => void) | undefined;
  const loaded = new Promise<void>((resolve) => (load = resolve));
  return { loaded, load: () => load?.() };
});

const STATS_ENTRIES = ["/stats"];
// lingui ids of "Stats" and "Trade"; a msg macro here would add this spec to the catalogs
const STATS_MESSAGE_ID = "29Hx9U";
const TRADE_MESSAGE_ID = "JHxGP5";

vi.mock("config/env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("config/env")>()),
  isDevelopment: () => true,
}));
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
vi.mock("context/SyntheticsStateContext/SyntheticsStateContextProvider", () => ({
  SyntheticsStateContextProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
// these chunks never finish loading here
vi.mock("domain/gmsol/GmsolSyntheticsStateProvider", () => ({ default: pendingChunk.Page }));
vi.mock("pages/UiPage/UiPage", () => ({ default: pendingChunk.Page }));
vi.mock("pages/RpcDebug/RpcDebug", () => ({ default: pendingChunk.Page }));
vi.mock("pages/DebugOracleKeeper/DebugOracleKeeper", () => ({ default: pendingChunk.Page }));
vi.mock("pages/TestPermits/TestPermits", () => ({ TestPermits: pendingChunk.Page }));
vi.mock("pages/AccountEvents/AccountEvents", () => ({ AccountEvents: pendingChunk.Page }));
vi.mock("pages/DecodeError/DecodeError", () => ({ DecodeError: pendingChunk.Page }));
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

it.each<{ path: string; networkId: NetworkId; title: string; translatedTitle: string }>([
  { path: "/trade", networkId: SOLANA_NETWORK_ID, title: "Trade", translatedTitle: "Handel" },
  { path: "/rpc-debug", networkId: ARBITRUM, title: "RPC Debug", translatedTitle: "RPC Debug" },
  {
    path: "/oracle-keeper-debug",
    networkId: ARBITRUM,
    title: "Oracle Keeper Debug",
    translatedTitle: "Oracle Keeper Debug",
  },
  { path: "/ui", networkId: ARBITRUM, title: "UI page", translatedTitle: "UI page" },
  { path: "/decode-error", networkId: ARBITRUM, title: "Decode Error", translatedTitle: "Decode Error" },
  { path: "/permits", networkId: ARBITRUM, title: "Token Permit Testing", translatedTitle: "Token Permit Testing" },
  { path: "/account-events", networkId: ARBITRUM, title: "Account Events", translatedTitle: "Account Events" },
])("keeps the app layout on screen while the $path chunk loads", ({ path, networkId, title, translatedTitle }) => {
  network.id = networkId;
  openPage([path]);

  const layout = screen.getByTestId("app-page-layout");
  expect(layout.dataset.title).toBe(title);
  expect(layout.textContent).toBe("Loading...");

  act(() => i18n.loadAndActivate({ locale: "de", messages: { [TRADE_MESSAGE_ID]: "Handel" } }));

  expect(screen.getByTestId("app-page-layout").dataset.title).toBe(translatedTitle);
});

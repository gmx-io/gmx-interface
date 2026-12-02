import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import Pools from "../Pools";

vi.mock("lib/chains", () => ({ useChainId: () => ({ chainId: 42161 }) }));
vi.mock("lib/wallets/useWallet", () => ({ default: () => ({ active: false }) }));
vi.mock("domain/synthetics/stats/useV2Stats", () => ({ default: () => ({ totalGMLiquidity: 0n }) }));
vi.mock("domain/synthetics/markets/useGmMarketsApy", () => ({
  useGmMarketsApy: (_chainId: number, _srcChainId: number, { period }: { period: string }) => ({
    marketsTokensApyData: { period },
    isLoading: false,
  }),
}));
vi.mock("domain/synthetics/markets/usePerformanceAnnualized", () => ({
  usePerformanceAnnualized: ({ period }: { period: string }) => ({ performance: { period } }),
}));
vi.mock("domain/synthetics/markets/usePerformanceSnapshots", () => ({
  usePerformanceSnapshots: ({ period }: { period: string }) => ({ performanceSnapshots: { period } }),
}));
vi.mock("domain/synthetics/markets/useUserEarnings", () => ({ useUserEarnings: () => ({}) }));
vi.mock("components/GmList/GmList", () => ({
  GmList: ({ marketsTokensApyData, performance, performanceSnapshots }: any) => (
    <output data-testid="query-periods">
      {[marketsTokensApyData.period, performance.period, performanceSnapshots.period].join(",")}
    </output>
  ),
}));
vi.mock("components/GmList/GlvList", () => ({ GlvList: () => null }));
vi.mock("components/AppPageLayout/AppPageLayout", () => ({ default: ({ children }: any) => children }));
vi.mock("components/ChainContentHeader/ChainContentHeader", () => ({ ChainContentHeader: () => null }));
vi.mock("../usePoolsIsMobilePage", () => ({ usePoolsIsMobilePage: () => false }));

afterEach(() => {
  cleanup();
  localStorage.clear();
});
it("uses the selected range for APY, performance and snapshots without remounting TRD-116", () => {
  localStorage.removeItem("pools-time-range");
  i18n.loadAndActivate({ locale: "en", messages: {} });
  render(
    <I18nProvider i18n={i18n}>
      <Pools />
    </I18nProvider>
  );
  expect(screen.getByTestId("query-periods").textContent).toBe("90d,90d,90d");
  fireEvent.click(screen.getByText("Last 30d"));
  expect(screen.getByTestId("query-periods").textContent).toBe("30d,30d,30d");
  fireEvent.click(screen.getByText("Last 180d"));
  expect(screen.getByTestId("query-periods").textContent).toBe("180d,180d,180d");
});

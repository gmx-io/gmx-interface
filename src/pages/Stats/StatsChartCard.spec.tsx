import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { parseStatsPageChart } from "domain/stats/statsPage/statsPageData";
import type { StatsPageReferralCodeRow } from "domain/stats/statsPage/types";

import { StatsChartCard } from "./StatsChartCard";
import { type ChartCardConfig, getStatsTabs } from "./statsTabs";

const mocks = vi.hoisted(() => ({ useStatsPageChart: vi.fn() }));
vi.mock("domain/stats/statsPage/useStatsPageChart", () => ({ useStatsPageChart: mocks.useStatsPageChart }));

const usd = (n: number) => (BigInt(n) * 10n ** 30n).toString();

function renderCodesCard(codes: StatsPageReferralCodeRow[]) {
  const data = parseStatsPageChart("trading-volume-by-referral-code", {
    id: "trading-volume-by-referral-code",
    kind: "flow",
    unit: "usd",
    from: "2026-09-07",
    dataThrough: "2026-12-06",
    codes,
  });
  mocks.useStatsPageChart.mockReturnValue({ data, state: "ready" });
  const cfg = getStatsTabs("en")
    .flatMap((tab) => tab.sections.flatMap((section) => section.cards))
    .find((card): card is ChartCardConfig => "id" in card && card.id === "ref-code-volume")!;
  render(
    <I18nProvider i18n={i18n}>
      <StatsChartCard cfg={cfg} />
    </I18nProvider>
  );
}

beforeAll(() => {
  i18n.load("en", {});
  i18n.activate("en");
});
afterEach(cleanup);

describe("volume by referral code card", () => {
  it("keeps the chart and the range slider when the shown periods have no volume", () => {
    // the only Solana volume is in November
    renderCodesCard([
      { chain: "evm", code: "EVM", weeks: [0], volume: [usd(7)] },
      { chain: "solana", code: "SOL", weeks: [9], volume: [usd(5)] },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Solana" }));
    fireEvent.keyDown(screen.getByRole("slider", { name: "Range end" }), { key: "Home" });

    expect(screen.getByRole("slider", { name: "Range end" }).getAttribute("aria-valuetext")).toBe("Sep 2026");
    expect(screen.queryByText("No data available")).toBeNull();

    // and the slider still goes back to the volume
    fireEvent.keyDown(screen.getByRole("slider", { name: "Range end" }), { key: "End" });
    fireEvent.click(screen.getByRole("button", { name: "Table view" }));
    expect(screen.getByRole("table").textContent).toContain("SOL");
  });

  it("says there is no data for a document without codes", () => {
    renderCodesCard([]);

    expect(screen.queryByText("No data available")).not.toBeNull();
    expect(screen.queryByRole("slider")).toBeNull();
  });
});

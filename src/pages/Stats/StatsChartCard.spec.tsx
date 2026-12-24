import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { parseStatsPageChart } from "domain/stats/statsPage/statsPageData";
import type { StatsPageReferralCodeRow } from "domain/stats/statsPage/types";

import { StatsChartCard } from "./StatsChartCard";
import { CHART_COLORS, type ChartCardConfig, getStatsTabs } from "./statsTabs";

const mocks = vi.hoisted(() => ({ useStatsPageChart: vi.fn() }));
vi.mock("domain/stats/statsPage/useStatsPageChart", () => ({ useStatsPageChart: mocks.useStatsPageChart }));

const usd = (n: number) => (BigInt(n) * 10n ** 30n).toString();

function renderCard(id: string, raw: object) {
  const cfg = getStatsTabs("en")
    .flatMap((tab) => tab.sections.flatMap((section) => section.cards))
    .find((card): card is ChartCardConfig => "id" in card && card.id === id)!;
  const data = parseStatsPageChart(cfg.doc, { id: cfg.doc, unit: "usd", ...raw });
  mocks.useStatsPageChart.mockReturnValue({ data, state: "ready" });
  return render(
    <I18nProvider i18n={i18n}>
      <StatsChartCard cfg={cfg} />
    </I18nProvider>
  ).container;
}

const renderCodesCard = (codes: StatsPageReferralCodeRow[]) =>
  renderCard("ref-code-volume", {
    kind: "flow",
    from: "2026-09-07",
    dataThrough: "2026-12-06",
    codes,
  });

/** Charts are drawn only in a box with a size, and the test DOM has no layout. */
const giveChartsASize = () =>
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 600, 260));

const attributes = (elements: NodeListOf<Element>, name: string) =>
  Array.from(elements, (element) => element.getAttribute(name));

beforeAll(() => {
  i18n.load("en", {});
  i18n.activate("en");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("chart by chain", () => {
  it.each(["oi-chain", "tvl-chain"])("draws EVM's line again over Solana, as amounts and as shares: %s", (id) => {
    giveChartsASize();
    const card = renderCard(id, {
      kind: "stock",
      from: "2026-12-01",
      dataThrough: "2026-12-03",
      series: {
        evm: [usd(5), usd(6), usd(7)],
        solana: [usd(1), usd(2), usd(3)],
        arbitrum: [usd(4), usd(5), usd(6)],
        avalanche: [usd(1), usd(1), usd(1)],
      },
    });
    // the first chart is the plot, the second one the range selector's
    const plot = () => card.querySelector(".recharts-wrapper")!;
    const lines = () => attributes(plot().querySelectorAll(".recharts-area-curve"), "stroke");
    const evmOnTop = [CHART_COLORS.s1, CHART_COLORS.s2, CHART_COLORS.s1];

    fireEvent.click(screen.getByRole("button", { name: "D" }));
    expect(lines()).toEqual(evmOnTop);
    fireEvent.click(screen.getByRole("button", { name: "% share" }));
    expect(lines()).toEqual(evmOnTop);
  });
});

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

  it("stacks each bar from its largest code up, with the other codes in grey on top", () => {
    giveChartsASize();
    // 22 codes in one week, the largest first: the last two are the other codes
    const card = renderCodesCard(
      Array.from({ length: 22 }, (_, i) => ({ chain: "evm", code: `C${i}`, weeks: [0], volume: [usd(100 - i)] }))
    );
    const slices = card.querySelectorAll(".recharts-bar-rectangle path");
    const bottoms = attributes(slices, "d").map((d) => Number(d!.match(/^M[^,]+,([\d.]+)/)![1]));
    const fills = attributes(slices, "fill");

    expect(slices).toHaveLength(21);
    expect(bottoms).toEqual([...bottoms].sort((a, b) => b - a));
    expect(fills.indexOf(CHART_COLORS.other)).toBe(20);
  });
});

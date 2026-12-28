import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { parseStatsPageChart } from "domain/stats/statsPage/statsPageData";

import { LiquidationMapCard } from "./StatsLiquidationMap";

const mocks = vi.hoisted(() => ({ useStatsPageChart: vi.fn() }));
vi.mock("domain/stats/statsPage/useStatsPageChart", () => ({ useStatsPageChart: mocks.useStatsPageChart }));

const usd = (n: number) => (BigInt(n) * 10n ** 30n).toString();

/** $1 long and $1 short a day, from Nov 1, 2026. */
function loadDays(count: number, dataThrough: string) {
  const day = Array.from({ length: count }, () => usd(1));
  const data = parseStatsPageChart("liquidations-by-market", {
    id: "liquidations-by-market",
    kind: "flow",
    unit: "usd",
    from: "2026-11-01",
    dataThrough,
    variants: { "BTC/USD": { long: day, short: day } },
  });
  mocks.useStatsPageChart.mockReturnValue({ data, state: "ready" });
}

const card = () => (
  <I18nProvider i18n={i18n}>
    <LiquidationMapCard />
  </I18nProvider>
);
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const summary = () => screen.getByText(/ liquidated$/).textContent!.replace(/\u200a/g, "");
const pressedPeriods = () =>
  ["D", "W", "M", "Y"].filter((name) => screen.getByRole("button", { name }).getAttribute("aria-pressed") === "true");

beforeAll(() => {
  i18n.load("en", {});
  i18n.activate("en");
});
afterEach(cleanup);

describe("liquidations by market, All time in the calendar", () => {
  it("shows the whole document, and a period button goes back to its days", () => {
    loadDays(40, "2026-12-10");
    render(card());
    expect(summary()).toContain("Nov 11, 2026 – Dec 10, 2026 · $60");

    click("Date range");
    click("All time");
    expect(summary()).toContain("Nov 1, 2026 – Dec 10, 2026 · $80");
    expect(pressedPeriods()).toEqual([]);

    click("D");
    expect(summary()).toContain("Dec 10, 2026 · $2");
    expect(pressedPeriods()).toEqual(["D"]);
  });

  it("follows the document when it loads after the click and when it gets a new day", () => {
    mocks.useStatsPageChart.mockReturnValue({ data: undefined, state: "loading" });
    const { rerender } = render(card());
    click("Date range");
    click("All time");

    loadDays(40, "2026-12-10");
    rerender(card());
    expect(summary()).toContain("Nov 1, 2026 – Dec 10, 2026 · $80");

    loadDays(41, "2026-12-11");
    rerender(card());
    expect(summary()).toContain("Nov 1, 2026 – Dec 11, 2026 · $82");
  });
});

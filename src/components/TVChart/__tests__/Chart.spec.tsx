import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CHART_HEIGHT_KEY } from "config/localStorage";

import { Chart } from "../Chart";

const windowSize = { width: 1512, height: 860 };

vi.mock("react-use", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-use")>()),
  useWindowSize: () => windowSize,
}));

vi.mock("context/SyntheticsStateContext/utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("context/SyntheticsStateContext/utils")>()),
  useSelector: () => ({ isSwap: false }),
}));

vi.mock("context/SyntheticsStateContext/selectors/globalSelectors", () => ({
  selectJitLiquidityMap: vi.fn(),
}));

vi.mock("context/SyntheticsStateContext/selectors/tradeboxSelectors", () => ({
  selectTradeboxMarketInfo: vi.fn(),
  selectTradeboxTradeFlags: vi.fn(),
}));

vi.mock("../TVChart", () => ({ TVChart: () => null }));
vi.mock("components/DepthChart/DepthChart", () => ({ DepthChart: () => null }));
vi.mock("components/NetRateChart/NetRateChart", () => ({ NetRateChart: () => null }));

function renderChart() {
  const { container } = render(
    <I18nProvider i18n={i18n}>
      <Chart isResizable />
    </I18nProvider>
  );

  return container.querySelector<HTMLElement>(".ExchangeChart")!;
}

describe("Chart height after a page load TRD-212", () => {
  beforeEach(() => {
    i18n.load("en", {});
    i18n.activate("en");
    localStorage.clear();
    windowSize.width = 1512;
    windowSize.height = 860;
  });

  afterEach(cleanup);

  it("renders the saved height", () => {
    localStorage.setItem(JSON.stringify(CHART_HEIGHT_KEY), JSON.stringify({ v: 1, chartHeight: 420 }));

    expect(renderChart().style.height).toBe("420px");
  });

  it("renders the wide screen default for a trader who never resized", () => {
    windowSize.width = 2560;
    windowSize.height = 1440;

    expect(renderChart().style.height).toBe("780px");
  });
});

import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ARBITRUM, SOLANA_NETWORK_ID } from "config/chains";
import { CHART_HEIGHT_KEY } from "config/localStorage";

import { Chart } from "../Chart";

const windowSize = { width: 1512, height: 860 };
const trade = vi.hoisted(() => ({ networkId: 42161, isSwap: false }));

vi.mock("lib/chains", () => ({ useChainId: () => ({ networkId: trade.networkId }) }));

vi.mock("react-use", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-use")>()),
  useWindowSize: () => windowSize,
}));

vi.mock("context/SyntheticsStateContext/utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("context/SyntheticsStateContext/utils")>()),
  useSelector: () => ({ isSwap: trade.isSwap }),
}));

vi.mock("context/SyntheticsStateContext/selectors/globalSelectors", () => ({
  selectJitLiquidityMap: vi.fn(),
}));

vi.mock("context/SyntheticsStateContext/selectors/tradeboxSelectors", () => ({
  selectTradeboxMarketInfo: vi.fn(),
  selectTradeboxTradeFlags: vi.fn(),
}));

vi.mock("../TVChart", () => ({ TVChart: () => <div>price-chart</div> }));
vi.mock("components/DepthChart/DepthChart", () => ({ DepthChart: () => null }));
vi.mock("components/NetRateChart/NetRateChart", () => ({ NetRateChart: () => null }));
vi.mock("components/DebugMarketGraph/DebugMarketGraph", () => ({ default: () => <div>market-graph-debug</div> }));

function renderChart() {
  const { container } = render(
    <I18nProvider i18n={i18n}>
      <Chart isResizable />
    </I18nProvider>
  );

  return container.querySelector<HTMLElement>(".ExchangeChart")!;
}

describe("Chart", () => {
  beforeEach(() => {
    i18n.load("en", {});
    i18n.activate("en");
    localStorage.clear();
    windowSize.width = 1512;
    windowSize.height = 860;
    trade.networkId = ARBITRUM;
    trade.isSwap = false;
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

  it("falls back from a saved Market graph on Solana in position and swap charts", async () => {
    const chart = (
      <I18nProvider i18n={i18n}>
        <Chart />
      </I18nProvider>
    );
    for (const isSwap of [false, true]) {
      trade.isSwap = isSwap;
      trade.networkId = SOLANA_NETWORK_ID;
      localStorage.setItem(JSON.stringify("chart-tab"), JSON.stringify("MARKET_GRAPH"));
      const view = render(chart);
      expect(view.getByText("price-chart")).toBeTruthy();
      expect(view.queryByText("Market graph")).toBeNull();
      expect(view.queryByText("market-graph-debug")).toBeNull();

      trade.networkId = ARBITRUM;
      await act(async () => {
        view.rerender(
          <I18nProvider i18n={i18n}>
            <Chart />
          </I18nProvider>
        );
        await vi.dynamicImportSettled();
      });
      expect(view.getByText("market-graph-debug")).toBeTruthy();

      trade.networkId = SOLANA_NETWORK_ID;
      view.rerender(chart);
      expect(view.getByText("price-chart")).toBeTruthy();
      expect(view.queryByText("Market graph")).toBeNull();
      expect(view.queryByText("market-graph-debug")).toBeNull();
      view.unmount();
    }
  });
});

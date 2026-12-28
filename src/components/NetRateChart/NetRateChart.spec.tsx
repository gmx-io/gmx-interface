import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, render } from "@testing-library/react";
import { cloneElement, type ReactElement } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { selectChartHeaderInfo } from "context/SyntheticsStateContext/selectors/chartSelectors";
import { selectTradeboxMarketAddress } from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { useRateSnapshots } from "domain/synthetics/markets/useRateSnapshots";
import type { RatesSnapshot } from "sdk/utils/rates/types";

import { NetRateChart } from "./NetRateChart";

vi.mock("context/SyntheticsStateContext/utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("context/SyntheticsStateContext/utils")>()),
  useSelector: vi.fn(),
}));
vi.mock("domain/synthetics/markets/useRateSnapshots", () => ({ useRateSnapshots: vi.fn() }));
vi.mock("recharts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("recharts")>()),
  ResponsiveContainer: ({ children }: { children: ReactElement }) =>
    cloneElement(children, { width: 800, height: 300 }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("keeps live rates plotted after a history refresh fails, until the history gap is too large", () => {
  const now = 1795079400000;
  vi.spyOn(Date, "now").mockReturnValue(now);
  i18n.load("en", {});
  i18n.activate("en");
  const snapshot: RatesSnapshot = {
    timestamp: now / 1000 - 600,
    fundingRateLong: "-10000000000000000000000",
    fundingRateShort: "20000000000000000000000",
    borrowingRateLong: "0",
    borrowingRateShort: "0",
    netRateLong: "-10000000000000000000000",
    netRateShort: "20000000000000000000000",
  };
  let headerInfo = { netRateHourlyLong: -(10n ** 26n), netRateHourlyShort: 2n * 10n ** 26n };
  vi.mocked(useSelector).mockImplementation((selector) => {
    if (selector === selectChartHeaderInfo) return headerInfo;
    if (selector === selectTradeboxMarketAddress) return "0x70d95587d40A2caf56bd97485aB3Eec10Bee6336";
    return undefined;
  });
  const history = {
    snapshots: [snapshot],
    isLoading: false,
    isUnavailable: false,
    error: undefined as Error | undefined,
  };
  vi.mocked(useRateSnapshots).mockImplementation(() => history);
  const chart = (
    <I18nProvider i18n={i18n}>
      <NetRateChart />
    </I18nProvider>
  );
  const { container, rerender, getByText } = render(chart);
  const livePaths = () => Array.from(container.querySelectorAll('path[stroke-dasharray="4 4"]'));
  expect(livePaths()).toHaveLength(2);
  const initialPath = livePaths()[0].getAttribute("d");

  history.error = new Error("503 Service Unavailable");
  headerInfo = { ...headerInfo, netRateHourlyLong: -(3n * 10n ** 26n) };
  rerender(
    <I18nProvider i18n={i18n}>
      <NetRateChart />
    </I18nProvider>
  );

  expect(getByText("Unable to refresh rate history. Showing previously loaded data.")).toBeTruthy();
  expect(livePaths()).toHaveLength(2);
  expect(livePaths()[0].getAttribute("d")).not.toBe(initialPath);

  vi.spyOn(Date, "now").mockReturnValue(now + 2 * 3600 * 1000);
  headerInfo = { ...headerInfo, netRateHourlyLong: -(4n * 10n ** 26n) };
  rerender(
    <I18nProvider i18n={i18n}>
      <NetRateChart />
    </I18nProvider>
  );
  expect(livePaths()).toHaveLength(0);
});

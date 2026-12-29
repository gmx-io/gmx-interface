import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { maxUint256 } from "viem";
import { afterEach, beforeAll, expect, it, vi } from "vitest";

import { SOLANA_NETWORK_ID } from "config/chains";
import * as selectors from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import { selectTradeboxLiquidityInfo } from "context/SyntheticsStateContext/selectors/tradeboxSelectors/selectTradeboxLiquidityInfo";
import type { NativeNetworkFeeEstimateResult } from "domain/synthetics/orders/orderTxnSender";

import { TradeBoxAdvancedGroups } from "../TradeBoxRows/AdvancedDisplayRows";

const values = new Map<unknown, unknown>();
vi.mock("context/SyntheticsStateContext/utils", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  useSelector: (selector: unknown) => values.get(selector),
}));
vi.mock("lib/chains", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  useChainId: () => ({ networkId: SOLANA_NETWORK_ID }),
}));
vi.mock("components/TradeFeesRow/TradeFeesRow", () => ({ TradeFeesRow: () => null }));
vi.mock("../hooks/useTradeboxAllowedSwapSlippageValues", () => ({ useTradeboxAllowedSwapSlippageValues: vi.fn() }));

const USD = 10n ** 30n;
const READY_NATIVE_NETWORK_FEE: NativeNetworkFeeEstimateResult = {
  isLoading: false,
  isUnavailable: false,
  estimate: {
    decimals: 9,
    symbol: "SOL",
    totalFeeAmount: 375_000n,
    totalFeeUsd: (USD * 5n) / 100n,
    networkFeeAmount: 75_000n,
    networkFeeUsd: (USD * 1n) / 100n,
    keeperFeeAmount: 300_000n,
    keeperFeeUsd: (USD * 4n) / 100n,
    persistentRentAmount: 0n,
    persistentRentUsd: 0n,
    refundableRentAmount: 22_178_560n,
    refundableRentUsd: (USD * 300n) / 100n,
  },
};
const FIRST_TIME_NATIVE_NETWORK_FEE: NativeNetworkFeeEstimateResult = {
  isLoading: false,
  isUnavailable: false,
  estimate: {
    ...READY_NATIVE_NETWORK_FEE.estimate!,
    totalFeeAmount: 375_000n + 8_588_640n,
    totalFeeUsd: (USD * 120n) / 100n,
    persistentRentAmount: 8_588_640n,
    persistentRentUsd: (USD * 115n) / 100n,
  },
};
const LOADING_NATIVE_NETWORK_FEE: NativeNetworkFeeEstimateResult = {
  estimate: undefined,
  isLoading: true,
  isUnavailable: false,
};
const UNAVAILABLE_NATIVE_NETWORK_FEE: NativeNetworkFeeEstimateResult = {
  estimate: undefined,
  isLoading: false,
  isUnavailable: true,
};

beforeAll(() => {
  i18n.load("en", {});
  i18n.activate("en");
});
afterEach(cleanup);

it("shows the impacted exit price and only finite acceptable bounds for long and short trigger decreases", () => {
  const usd = 10n ** 30n;
  const indexTokenDecimals = 9;
  const oneToken = 10n ** BigInt(indexTokenDecimals);
  values.set(selectors.selectTradeboxAdvancedOptions, { advancedDisplay: true });
  values.set(selectTradeboxLiquidityInfo, { isLiquidityRisk: false });
  values.set(selectors.selectTradeboxMarketInfo, { indexToken: { decimals: indexTokenDecimals } });
  values.set(selectors.selectTradeboxTriggerPrice, 100n * usd);
  values.set(selectors.selectTradeboxFees, { positionNetPriceImpact: { deltaUsd: -2n * usd } });

  for (const [isLong, acceptablePrice, exit, bound] of [
    [true, 0n, 99, undefined],
    [false, maxUint256, 101, undefined],
    [true, 98n * usd, 99, 98],
    [false, 102n * usd, 101, 102],
  ] as const) {
    values.set(selectors.selectTradeboxTradeFlags, { isTrigger: true, isLong });
    values.set(selectors.selectTradeboxDecreasePositionAmounts, {
      indexPrice: 100n * usd,
      acceptablePrice,
      sizeDeltaInTokens: 2n * oneToken,
    });
    const view = render(
      <I18nProvider i18n={i18n}>
        <TradeBoxAdvancedGroups
          slippageInputId="test"
          gasPaymentParams={undefined}
          totalExecutionFee={undefined}
          feeSource={undefined}
        />
      </I18nProvider>
    );
    expect(view.queryByText("Execution price")).toBeNull();
    expect(view.getByText(new RegExp(`^\\$\\s*${exit}(?:\\.0+)?$`))).toBeTruthy();
    if (bound === undefined) {
      expect(view.queryByText("Acceptable price")).toBeNull();
    } else {
      expect(view.getByText("Acceptable price").parentElement?.textContent).toMatch(
        new RegExp(`^Acceptable price\\$\\s*${bound}(?:\\.0+)?$`)
      );
    }
    view.unmount();
  }
});

it("displays Solana network fee breakdown, loading, and unavailable states in Execution details", () => {
  values.set(selectors.selectTradeboxAdvancedOptions, { advancedDisplay: true });
  values.set(selectTradeboxLiquidityInfo, { isLiquidityRisk: false });
  values.set(selectors.selectTradeboxTradeFlags, { isLimit: true, isLong: true });
  values.set(selectors.selectTradeboxMarketInfo, { indexToken: { decimals: 9 } });

  const view = render(
    <I18nProvider i18n={i18n}>
      <TradeBoxAdvancedGroups
        slippageInputId="test"
        gasPaymentParams={undefined}
        totalExecutionFee={undefined}
        feeSource={undefined}
        nativeNetworkFee={READY_NATIVE_NETWORK_FEE}
      />
    </I18nProvider>
  );
  const feeRow = view.getByText("Network fee").closest("[data-qa='info-row-network-fee']") as HTMLElement;
  expect(feeRow.textContent).toMatch(/-0\.0003750?\s*SOL/);
  expect(feeRow.textContent).toMatch(/-\$\s*0\.05/);
  expect(feeRow.querySelector("img[alt='Wallet']")).toBeTruthy();

  vi.useFakeTimers();
  try {
    const tooltipTrigger = feeRow.querySelector(".text-right .Tooltip-handle") as HTMLElement;
    fireEvent.mouseEnter(tooltipTrigger);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(document.body.textContent).toContain("Paid from");
    expect(document.body.textContent).toContain("Wallet");
    expect(document.body.textContent).toContain("Solana network fee");
    expect(document.body.textContent).toContain("Max keeper execution fee");
    expect(document.body.textContent).not.toContain("Persistent account rent");
    expect(document.body.textContent).toContain("Refundable order/position rent");
    expect(document.body.textContent).toMatch(/\+\$\s*3\.00/);
    expect(document.body.querySelector(".text-green-text")?.textContent).toMatch(/\+\$\s*3\.00/);
    expect(document.body.textContent).toContain("Wallet transactions pay gas in SOL from your Wallet");
  } finally {
    vi.useRealTimers();
  }
  view.unmount();

  const firstTimeView = render(
    <I18nProvider i18n={i18n}>
      <TradeBoxAdvancedGroups
        slippageInputId="test"
        gasPaymentParams={undefined}
        totalExecutionFee={undefined}
        feeSource={undefined}
        nativeNetworkFee={FIRST_TIME_NATIVE_NETWORK_FEE}
      />
    </I18nProvider>
  );
  const firstTimeRow = firstTimeView.getByText("Network fee").closest("[data-qa='info-row-network-fee']") as HTMLElement;
  expect(firstTimeRow.textContent).toMatch(/-0\.00896\d*\s*SOL/);
  expect(firstTimeRow.textContent).toMatch(/-\$\s*1\.20/);

  vi.useFakeTimers();
  try {
    const tooltipTrigger = firstTimeRow.querySelector(".text-right .Tooltip-handle") as HTMLElement;
    fireEvent.mouseEnter(tooltipTrigger);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(document.body.textContent).toContain("Persistent account rent");
    expect(document.body.textContent).toMatch(/-\$\s*1\.15/);
    expect(document.body.textContent).toContain("Refundable order/position rent");
    expect(document.body.querySelectorAll(".text-green-text")).toHaveLength(1);
    expect(document.body.querySelector(".text-green-text")?.textContent).toMatch(/\+\$\s*3\.00/);
  } finally {
    vi.useRealTimers();
  }
  firstTimeView.unmount();

  const loadingView = render(
    <I18nProvider i18n={i18n}>
      <TradeBoxAdvancedGroups
        slippageInputId="test"
        gasPaymentParams={undefined}
        totalExecutionFee={undefined}
        feeSource={undefined}
        nativeNetworkFee={LOADING_NATIVE_NETWORK_FEE}
      />
    </I18nProvider>
  );
  const loadingRow = loadingView.getByText("Network fee").closest("[data-qa='info-row-network-fee']") as HTMLElement;
  expect(loadingRow.textContent).toContain("...");
  expect(loadingRow.textContent).not.toContain("$0.00");
  loadingView.unmount();

  const unavailableView = render(
    <I18nProvider i18n={i18n}>
      <TradeBoxAdvancedGroups
        slippageInputId="test"
        gasPaymentParams={undefined}
        totalExecutionFee={undefined}
        feeSource={undefined}
        nativeNetworkFee={UNAVAILABLE_NATIVE_NETWORK_FEE}
      />
    </I18nProvider>
  );
  const unavailableRow = unavailableView
    .getByText("Network fee")
    .closest("[data-qa='info-row-network-fee']") as HTMLElement;
  expect(unavailableRow.textContent).toContain("-");
  expect(unavailableRow.textContent).not.toContain("$0.00");
  unavailableView.unmount();
});

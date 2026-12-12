import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, render } from "@testing-library/react";
import { maxUint256 } from "viem";
import { afterEach, beforeAll, expect, it, vi } from "vitest";

import { SOLANA_NETWORK_ID } from "config/chains";
import * as selectors from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import { selectTradeboxLiquidityInfo } from "context/SyntheticsStateContext/selectors/tradeboxSelectors/selectTradeboxLiquidityInfo";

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

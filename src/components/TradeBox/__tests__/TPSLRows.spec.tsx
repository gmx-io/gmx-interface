import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { type ReactNode, useMemo } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import { StateCtx } from "context/SyntheticsStateContext/utils";
import type { PositionOrderInfo } from "domain/synthetics/orders";
import { useSidecarOrders } from "domain/synthetics/sidecarOrders/useSidecarOrders";
import { useSidecarOrdersState } from "domain/synthetics/trade/useSidecarOrdersState";
import { createMockMarketInfo } from "domain/testUtils/mockMarketInfo";
import { createMockPositionInfo } from "domain/testUtils/mockPositionInfo";
import { createMockSyntheticsState, MOCK_ACCOUNT } from "domain/testUtils/mockSyntheticsState";
import { USDC_TOKEN } from "domain/testUtils/mockTokens";
import { parseValue } from "lib/numbers";
import { DecreasePositionSwapType, OrderType } from "sdk/utils/orders/types";

import { TPSLRows } from "../TradeBoxRows/TPSLRows";

vi.mock("lib/chains", async (original) => ({
  ...(await original<object>()),
  useChainId: () => ({ chainId: ARBITRUM, networkId: ARBITRUM }),
}));

// An ETH long opened at $2000 whose stop has the size the position had before the increase.
function renderStopRow(increase: { size: string; collateral: string; pay: string; leverage: number; stop: string }) {
  const marketInfo = createMockMarketInfo();
  const sizeInUsd = parseValue(increase.size, 30)!;
  const position = createMockPositionInfo({
    account: MOCK_ACCOUNT,
    marketInfo,
    sizeInUsd,
    sizeInTokens: parseValue(increase.size, 18)! / 2000n,
    collateralUsd: parseValue(increase.collateral, 30),
  });
  const stop = {
    key: "0xstop",
    account: MOCK_ACCOUNT,
    marketAddress: marketInfo.marketTokenAddress,
    marketInfo,
    indexToken: marketInfo.indexToken,
    isLong: true,
    orderType: OrderType.StopLossDecrease,
    sizeDeltaUsd: sizeInUsd,
    triggerPrice: parseValue(increase.stop, 30),
    initialCollateralTokenAddress: USDC_TOKEN.address,
    initialCollateralToken: USDC_TOKEN,
    targetCollateralToken: USDC_TOKEN,
    swapPath: [],
    decreasePositionSwapType: DecreasePositionSwapType.NoSwap,
  } as unknown as PositionOrderInfo;
  const state = createMockSyntheticsState({
    account: MOCK_ACCOUNT,
    marketInfo,
    fromTokenInputValue: increase.pay,
    leverageOption: increase.leverage,
    positionsInfoData: { [position.key]: position },
    ordersInfoData: { [stop.key]: stop },
  });
  let error: string | null | undefined;

  function Store({ children }: { children: ReactNode }) {
    const sidecarOrders = useSidecarOrdersState();
    const value = useMemo(() => ({ ...state, tradebox: { ...state.tradebox, sidecarOrders } }), [sidecarOrders]);
    return <StateCtx.Provider value={value}>{children}</StateCtx.Provider>;
  }
  function Probe() {
    error = useSidecarOrders().stopLoss.entries[0]?.price.error;
    return null;
  }

  const renderRows = (key: string) => (
    <I18nProvider i18n={i18n}>
      <Store>
        <TPSLRows key={key} />
        <Probe />
      </Store>
    </I18nProvider>
  );
  const view = render(renderRows("first"));
  const inputs = () => view.getAllByRole("textbox") as HTMLInputElement[];

  return {
    typePrice: (value: string) => fireEvent.change(inputs()[2], { target: { value } }),
    typeLoss: (value: string) => fireEvent.change(inputs()[3], { target: { value } }),
    remount: () => view.rerender(renderRows("second")),
    read: () => ({
      price: inputs()[2].value,
      loss: inputs()[3].value,
      estimatedPnl: view.getAllByText("Est. PnL")[1].nextElementSibling?.textContent?.match(/\((.*)\)/)?.[1],
      error,
    }),
  };
}

beforeAll(() => {
  i18n.load("en", {});
  i18n.activate("en");
});
afterEach(cleanup);

describe("TPSLRows during an increase of a position with a fixed-size stop", () => {
  const usual = { size: "2000", collateral: "1000", pay: "1000", leverage: 2, stop: "1900" };
  const thin = { size: "160", collateral: "1.7", pay: "0.8", leverage: 87.5, stop: "1998.25" };

  it.each([
    { name: "a usual increase", increase: usual, loss: "5", estimatedPnl: "-5.00%" },
    { name: "less than $1 of added margin", increase: thin, loss: "5.61", estimatedPnl: "-5.61%" },
  ])("shows the same percentage in Loss and in Est. PnL with $name TRD-445", ({ increase, loss, estimatedPnl }) => {
    expect(renderStopRow(increase).read()).toEqual({ price: increase.stop, loss, estimatedPnl, error: null });
  });

  it("blocks a Loss that the stop cannot reach only while the row shows it TRD-445", () => {
    const row = renderStopRow(usual);
    const blocked = { price: "", loss: "90", estimatedPnl: undefined, error: "Max loss exceeded" };
    const empty = { price: "", loss: "", estimatedPnl: undefined, error: null };

    row.typeLoss("90");
    expect(row.read()).toEqual(blocked);
    row.typeLoss("");
    expect(row.read()).toEqual(empty);
    row.typeLoss("0");
    expect(row.read()).toEqual({ ...blocked, loss: "0", error: "Enter an amount" });
    row.typeLoss("90");
    expect(row.read()).toEqual(blocked);
    row.typePrice("1900");
    expect(row.read()).toEqual({ price: "1900", loss: "5", estimatedPnl: "-5.00%", error: null });
    row.typeLoss("");
    expect(row.read()).toEqual(empty);
    row.typeLoss("90");
    expect(row.read()).toEqual(blocked);
    row.remount();
    expect(row.read()).toEqual(empty);
  });
});

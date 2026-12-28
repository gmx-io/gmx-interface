import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { type ReactNode, useMemo } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import { StateCtx } from "context/SyntheticsStateContext/utils";
import type { PositionOrderInfo } from "domain/synthetics/orders";
import type { SidecarOrderEntry } from "domain/synthetics/sidecarOrders/types";
import { useSidecarOrdersState } from "domain/synthetics/trade/useSidecarOrdersState";
import { createMockMarketInfo } from "domain/testUtils/mockMarketInfo";
import { createMockPositionInfo } from "domain/testUtils/mockPositionInfo";
import { createMockSyntheticsState, MOCK_ACCOUNT } from "domain/testUtils/mockSyntheticsState";
import { USDC_TOKEN } from "domain/testUtils/mockTokens";
import { FULL_POSITION_CLOSE_SIZE_DELTA_USD } from "domain/tpsl/utils";
import { expandDecimals } from "lib/numbers";
import { DecreasePositionSwapType, OrderType } from "sdk/utils/orders/types";
import { TradeType } from "sdk/utils/trade/types";

import { TPSLRows } from "../TradeBoxRows/TPSLRows";

vi.mock("lib/chains", async (original) => ({
  ...(await original<object>()),
  useChainId: () => ({ chainId: ARBITRUM, networkId: ARBITRUM }),
}));

const usd = (value: number) => expandDecimals(value, 30);
const marketInfo = createMockMarketInfo();

/** The rows of a $1000 increase of a $2000 ETH long at $2000 whose full-position order can change elsewhere. */
function renderRows(orderType: OrderType.StopLossDecrease | OrderType.LimitDecrease) {
  const isStopLoss = orderType === OrderType.StopLossDecrease;
  const position = createMockPositionInfo({
    account: MOCK_ACCOUNT,
    marketInfo,
    sizeInUsd: usd(2000),
    sizeInTokens: expandDecimals(1, 18),
    collateralUsd: usd(1000),
  });
  const order = {
    key: "0xorder",
    account: MOCK_ACCOUNT,
    marketAddress: marketInfo.marketTokenAddress,
    marketInfo,
    indexToken: marketInfo.indexToken,
    isLong: true,
    orderType,
    triggerPrice: usd(isStopLoss ? 1800 : 2200),
    initialCollateralTokenAddress: USDC_TOKEN.address,
    initialCollateralToken: USDC_TOKEN,
    targetCollateralToken: USDC_TOKEN,
    swapPath: [],
    decreasePositionSwapType: DecreasePositionSwapType.NoSwap,
  } as unknown as PositionOrderInfo;
  let entries: SidecarOrderEntry[] = [];

  type Props = { sizeDeltaUsd: bigint | undefined; tradeType: TradeType };

  function Store({ sizeDeltaUsd, tradeType, children }: Props & { children: ReactNode }) {
    const sidecarOrders = useSidecarOrdersState();
    entries = isStopLoss ? sidecarOrders.slEntries : sidecarOrders.tpEntries;
    const state = useMemo(
      () =>
        createMockSyntheticsState({
          account: MOCK_ACCOUNT,
          marketInfo,
          fromTokenInputValue: "500",
          leverageOption: 2,
          tradeType,
          positionsInfoData: { [position.key]: position },
          ordersInfoData: sizeDeltaUsd === undefined ? {} : { [order.key]: { ...order, sizeDeltaUsd } },
        }),
      [sizeDeltaUsd, tradeType]
    );
    const value = useMemo(() => ({ ...state, tradebox: { ...state.tradebox, sidecarOrders } }), [state, sidecarOrders]);
    return <StateCtx.Provider value={value}>{children}</StateCtx.Provider>;
  }

  let props: Props = { sizeDeltaUsd: FULL_POSITION_CLOSE_SIZE_DELTA_USD, tradeType: TradeType.Long };
  const element = () => (
    <I18nProvider i18n={i18n}>
      <Store {...props}>
        <TPSLRows />
      </Store>
    </I18nProvider>
  );
  const view = render(element());
  const update = (next: Partial<Props>) => {
    props = { ...props, ...next };
    view.rerender(element());
  };
  const inputs = () => (view.getAllByRole("textbox") as HTMLInputElement[]).slice(isStopLoss ? 2 : 0);

  return {
    typePrice: (value: string) => fireEvent.change(inputs()[0], { target: { value } }),
    typeGainLoss: (value: string) => fireEvent.change(inputs()[1], { target: { value } }),
    showUsd: () => {
      fireEvent.click(view.getAllByRole("button", { name: "%" })[isStopLoss ? 1 : 0]);
      fireEvent.click(view.getByRole("button", { name: "$" }));
    },
    changeOrderSize: (sizeDeltaUsd: bigint | undefined) => update({ sizeDeltaUsd }),
    selectSide: (tradeType: TradeType) => update({ tradeType }),
    read: () => [inputs()[0].value, inputs()[1].value, entries.map((entry) => entry.txnType)],
  };
}

beforeAll(() => {
  i18n.load("en", {});
  i18n.activate("en");
});
afterEach(cleanup);

describe("a stop typed in the trade box over a full-position order", () => {
  it.each([
    { name: "price", orderType: OrderType.StopLossDecrease, type: "typePrice", value: "1850" },
    { name: "loss in %", orderType: OrderType.StopLossDecrease, type: "typeGainLoss", value: "10" },
    { name: "loss in $", orderType: OrderType.StopLossDecrease, type: "typeGainLoss", value: "100", isUsd: true },
    { name: "gain in %", orderType: OrderType.LimitDecrease, type: "typeGainLoss", value: "10" },
  ] as const)("is cleared when the order becomes partial, typed as a $name TRD-408", (row) => {
    const rows = renderRows(row.orderType);
    if ("isUsd" in row) rows.showUsd();
    rows[row.type](row.value);
    expect(rows.read()).toEqual([expect.stringMatching(/^\d/), expect.stringMatching(/^\d/), ["update"]]);

    rows.changeOrderSize(usd(500));
    expect(rows.read()).toEqual(["", "", [null]]);

    rows[row.type](row.value);
    expect(rows.read()).toEqual([expect.stringMatching(/^\d/), expect.stringMatching(/^\d/), ["create"]]);
  });

  it("stays as a new stop when the order is cancelled TRD-408", () => {
    const rows = renderRows(OrderType.StopLossDecrease);
    rows.typeGainLoss("10");
    rows.changeOrderSize(undefined);
    expect(rows.read()).toEqual([expect.stringMatching(/^\d/), "10", ["create"]]);
  });

  const typed = expect.stringMatching(/^\d/);
  it.each([
    { name: "is cleared", change: "becomes partial", size: usd(500), type: "typePrice", value: "1850" },
    { name: "is cleared", change: "becomes partial", size: usd(500), type: "typeGainLoss", value: "10" },
    { name: "stays as a new stop", change: "is cancelled", size: undefined, type: "typeGainLoss", value: "10" },
  ] as const)("$name when the order $change while the other side is selected, $type TRD-408", (row) => {
    const rows = renderRows(OrderType.StopLossDecrease);
    rows[row.type](row.value);
    rows.selectSide(TradeType.Short);
    expect(rows.read()).toEqual([typed, typed, ["create"]]);

    rows.changeOrderSize(row.size);
    expect(rows.read()).toEqual([typed, typed, ["create"]]);
    rows.selectSide(TradeType.Long);
    expect(rows.read()).toEqual(row.size === undefined ? [typed, "10", ["create"]] : ["", "", [null]]);
  });

  it.each([
    { name: "before", sizes: [FULL_POSITION_CLOSE_SIZE_DELTA_USD, usd(500)], expected: ["", "", [null]] },
    { name: "after", sizes: [usd(500), usd(500)], expected: [typed, "5", ["create"]] },
  ])("typed for the other side $name the order becomes partial TRD-408", ({ sizes, expected }) => {
    const rows = renderRows(OrderType.StopLossDecrease);
    rows.typeGainLoss("10");
    rows.selectSide(TradeType.Short);
    rows.changeOrderSize(sizes[0]);
    rows.typeGainLoss("5");
    rows.changeOrderSize(sizes[1]);
    rows.selectSide(TradeType.Long);
    expect(rows.read()).toEqual(expected);
  });
});

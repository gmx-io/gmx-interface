import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import mapValues from "lodash/mapValues";
import { type ReactNode, useMemo } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import { StateCtx } from "context/SyntheticsStateContext/utils";
import type { OrderInfo, OrdersInfoData, PositionOrderInfo } from "domain/synthetics/orders";
import type { PositionsInfoData } from "domain/synthetics/positions";
import type { SidecarOrderEntry } from "domain/synthetics/sidecarOrders/types";
import { useSidecarOrdersState } from "domain/synthetics/trade/useSidecarOrdersState";
import { createMockMarketInfo } from "domain/testUtils/mockMarketInfo";
import { createMockPositionInfo } from "domain/testUtils/mockPositionInfo";
import { createMockSyntheticsState, MOCK_ACCOUNT } from "domain/testUtils/mockSyntheticsState";
import { BTC_ADDRESS, BTC_TOKEN, ETH_ADDRESS, ETH_TOKEN, USDC_ADDRESS, USDC_TOKEN } from "domain/testUtils/mockTokens";
import { FULL_POSITION_CLOSE_SIZE_DELTA_USD as FULL } from "domain/tpsl/utils";
import { expandDecimals } from "lib/numbers";
import { DecreasePositionSwapType, OrderType } from "sdk/utils/orders/types";
import { TradeType } from "sdk/utils/trade/types";

import { useTradeboxTPSLReset } from "../hooks/useTradeboxTPSLReset";
import { TPSLRows } from "../TradeBoxRows/TPSLRows";

vi.mock("lib/chains", async (original) => ({
  ...(await original<object>()),
  useChainId: () => ({ chainId: ARBITRUM, networkId: ARBITRUM }),
}));

const usd = (value: number) => expandDecimals(value, 30);
const eth = createMockMarketInfo();
const btc = createMockMarketInfo(BTC_TOKEN, {
  marketTokenAddress: "0x47c031236e19d024b42f8AE6780E44A573170703",
  indexTokenAddress: BTC_ADDRESS,
});
const mockPositions = [true, false].map((isLong) =>
  createMockPositionInfo({
    account: MOCK_ACCOUNT,
    marketInfo: eth,
    isLong,
    sizeInUsd: usd(2000),
    sizeInTokens: expandDecimals(1, 18),
    collateralUsd: usd(1000),
  })
);
const positionsInfoData: PositionsInfoData = Object.fromEntries(
  mockPositions.map((position) => [position.key, position])
);
const biggerPositionsInfoData = mapValues(positionsInfoData, (position) => ({ ...position, sizeInUsd: usd(3000) }));

const makeOrder = (key: string, overrides: Partial<PositionOrderInfo> = {}) =>
  ({
    key,
    account: MOCK_ACCOUNT,
    marketAddress: eth.marketTokenAddress,
    marketInfo: eth,
    indexToken: eth.indexToken,
    isLong: true,
    orderType: OrderType.StopLossDecrease,
    triggerPrice: usd(1800),
    sizeDeltaUsd: FULL,
    initialCollateralTokenAddress: USDC_TOKEN.address,
    initialCollateralToken: USDC_TOKEN,
    targetCollateralToken: USDC_TOKEN,
    swapPath: [],
    decreasePositionSwapType: DecreasePositionSwapType.NoSwap,
    ...overrides,
  }) as PositionOrderInfo;

const toData = (orders: OrderInfo[]): OrdersInfoData => Object.fromEntries(orders.map((order) => [order.key, order]));

type Props = {
  orders: OrderInfo[] | undefined;
  positions: PositionsInfoData | undefined;
  tradeType: TradeType;
  marketInfo: typeof eth;
  amount: string;
};

function TradeBox() {
  useTradeboxTPSLReset(vi.fn(), false);
  return <TPSLRows />;
}

/** The TP/SL rows of a $1000 increase of a $2000 ETH position at $2000 whose orders can change elsewhere. */
function renderRows(orders: OrderInfo[], { isStopLoss = true, amount = "500" } = {}) {
  let entries: SidecarOrderEntry[] = [];
  let props: Props = { orders, positions: positionsInfoData, tradeType: TradeType.Long, marketInfo: eth, amount };

  function Store({ orders, positions, tradeType, marketInfo, amount, children }: Props & { children: ReactNode }) {
    const sidecarOrders = useSidecarOrdersState();
    entries = isStopLoss ? sidecarOrders.slEntries : sidecarOrders.tpEntries;
    const state = useMemo(() => {
      const mockState = createMockSyntheticsState({
        account: MOCK_ACCOUNT,
        marketInfo,
        toTokenAddress: marketInfo.indexTokenAddress,
        tokensData: { [USDC_ADDRESS]: USDC_TOKEN, [ETH_ADDRESS]: ETH_TOKEN, [BTC_ADDRESS]: BTC_TOKEN },
        fromTokenInputValue: amount,
        leverageOption: 2,
        tradeType,
      });
      mockState.globals.ordersInfo.ordersInfoData = orders && toData(orders);
      mockState.globals.positionsInfo.positionsInfoData = positions;
      mockState.tradebox.advancedOptions = { advancedDisplay: false, limitOrTPSL: true };
      return mockState;
    }, [orders, positions, tradeType, marketInfo, amount]);
    const value = useMemo(() => ({ ...state, tradebox: { ...state.tradebox, sidecarOrders } }), [state, sidecarOrders]);
    return <StateCtx.Provider value={value}>{children}</StateCtx.Provider>;
  }

  const element = () => (
    <I18nProvider i18n={i18n}>
      <Store {...props}>
        <TradeBox />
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
    setOrders: (...next: OrderInfo[]) => update({ orders: next }),
    setPositions: (positions: PositionsInfoData | undefined) => update({ positions }),
    reloadOrders: () => update({ orders: undefined }),
    typeAmount: (amount: string) => update({ amount }),
    goLong: () => update({ tradeType: TradeType.Long }),
    goShort: () => update({ tradeType: TradeType.Short }),
    goTo: (marketInfo: typeof eth) => update({ marketInfo }),
    read: () => [inputs()[0].value, inputs()[1].value, entries.map((entry) => entry.txnType)],
  };
}
type Rows = ReturnType<typeof renderRows>;

beforeAll(() => {
  i18n.load("en", {});
  i18n.activate("en");
});
afterEach(cleanup);

describe("a stop typed in the trade box", () => {
  const stop = makeOrder("0xstop");
  const coveringStop = makeOrder("0xstop", { sizeDeltaUsd: usd(2000) });
  const partialStop = makeOrder("0xstop", { sizeDeltaUsd: usd(500) });
  const newPartialStop = makeOrder("0xnew", { sizeDeltaUsd: usd(500) });
  const takeProfit = makeOrder("0xtp", { orderType: OrderType.LimitDecrease, triggerPrice: usd(2200) });
  const twapClose = { ...newPartialStop, orderType: OrderType.LimitDecrease, isTwap: true } as unknown as OrderInfo;
  const shortStop = makeOrder("0xshort", { isLong: false, triggerPrice: usd(2200) });
  const btcStop = makeOrder("0xbtc", { marketAddress: btc.marketTokenAddress, marketInfo: btc });
  const typed = expect.stringMatching(/^\d/);
  const cleared = ["", "", [null]];

  it.each([
    { name: "price", orderType: OrderType.StopLossDecrease, type: "typePrice", value: "1850" },
    { name: "loss in %", orderType: OrderType.StopLossDecrease, type: "typeGainLoss", value: "10" },
    { name: "loss in $", orderType: OrderType.StopLossDecrease, type: "typeGainLoss", value: "100", isUsd: true },
    { name: "gain in %", orderType: OrderType.LimitDecrease, type: "typeGainLoss", value: "10" },
  ] as const)("is cleared when the order becomes partial, typed as a $name TRD-408", (row) => {
    const isStopLoss = row.orderType === OrderType.StopLossDecrease;
    const order = { orderType: row.orderType, triggerPrice: usd(isStopLoss ? 1800 : 2200) };
    const rows = renderRows([makeOrder("0xorder", order)], { isStopLoss });
    if ("isUsd" in row) rows.showUsd();
    rows[row.type](row.value);
    expect(rows.read()).toEqual([typed, typed, ["update"]]);

    rows.setOrders(makeOrder("0xorder", { ...order, sizeDeltaUsd: usd(500) }));
    expect(rows.read()).toEqual(cleared);

    rows[row.type](row.value);
    expect(rows.read()).toEqual([typed, typed, ["create"]]);
  });

  it.each<{
    name: string;
    steps: (rows: Rows) => void;
    expected: unknown[];
    orders?: OrderInfo[];
    amount?: string;
    isStopLoss?: boolean;
  }>([
    { name: "cancelled", steps: (rows) => rows.setOrders(), expected: [typed, "10", ["create"]] },
    {
      name: "cancelled before the amount is typed",
      amount: "",
      steps: (rows) => [rows.setOrders(), rows.typeAmount("500")],
      expected: [typed, "10", ["create"]],
    },
    {
      name: "made partial before the amount is typed",
      amount: "",
      steps: (rows) => [rows.setOrders(partialStop), rows.typeAmount("500")],
      expected: cleared,
    },
    {
      name: "cancelled, then a partial one placed",
      steps: (rows) => [rows.setOrders(), rows.setOrders(newPartialStop)],
      expected: cleared,
    },
    {
      name: "cancelled, then a TWAP close placed",
      isStopLoss: false,
      orders: [takeProfit],
      steps: (rows) => [rows.setOrders(), rows.setOrders(twapClose)],
      expected: [typed, "10", ["create"]],
    },
    {
      name: "left with a fixed size after the position is closed",
      orders: [coveringStop],
      steps: (rows) => rows.setPositions({}),
      expected: [typed, "10", ["create"]],
    },
    {
      name: "made partial without a position",
      steps: (rows) => [rows.setPositions({}), rows.typePrice("1850"), rows.setOrders(partialStop)],
      expected: cleared,
    },
    {
      name: "untouched as another stop is typed for the other side before the amount",
      amount: "",
      steps: (rows) => [rows.goShort(), rows.typeGainLoss("12")],
      expected: ["", "12", [null]],
    },
    {
      name: "replaced by a partial one as another market gets its own, with the other side selected",
      steps: (rows) => [rows.goShort(), rows.setOrders(newPartialStop, btcStop), rows.goLong()],
      expected: cleared,
    },
    {
      name: "made partial while another market is selected",
      steps: (rows) => [rows.goTo(btc), rows.setOrders(partialStop), rows.goTo(eth)],
      expected: cleared,
    },
    {
      name: "cancelled while another market is selected",
      steps: (rows) => [rows.goTo(btc), rows.setOrders(), rows.goTo(eth)],
      expected: [typed, "10", ["create"]],
    },
    {
      name: "replaced by a partial one while the other side is selected",
      steps: (rows) => [rows.goShort(), rows.setOrders(newPartialStop), rows.goLong()],
      expected: cleared,
    },
    {
      name: "made partial after another stop is typed over the order of the other side",
      orders: [coveringStop, shortStop],
      steps: (rows) => [rows.goShort(), rows.typeGainLoss("5"), rows.setOrders(partialStop, shortStop), rows.goLong()],
      expected: cleared,
    },
    {
      name: "placed and made partial while the other side is selected",
      orders: [],
      steps: (rows) => [rows.goShort(), rows.setOrders(stop), rows.setOrders(partialStop), rows.goLong()],
      expected: cleared,
    },
    {
      name: "made partial before another stop is typed for the other side",
      steps: (rows) => [rows.goShort(), rows.setOrders(partialStop), rows.typePrice("2050"), rows.goLong()],
      expected: [typed, typed, ["create"]],
    },
    {
      name: "reloading",
      steps: (rows) => rows.reloadOrders(),
      expected: cleared,
    },
    {
      name: "reloaded",
      steps: (rows) => [rows.reloadOrders(), rows.setOrders(stop)],
      expected: ["1800", typed, [null]],
    },
    {
      name: "cancelled during a reload",
      steps: (rows) => [rows.reloadOrders(), rows.setOrders()],
      expected: cleared,
    },
    {
      name: "made partial during a reload",
      steps: (rows) => [rows.reloadOrders(), rows.setOrders(partialStop)],
      expected: cleared,
    },
    {
      name: "made partial during a reload, before another stop is typed",
      steps: (rows) => [rows.reloadOrders(), rows.typeGainLoss("5"), rows.setOrders(partialStop)],
      expected: [typed, "5", ["create"]],
    },
    {
      name: "replaced by a partial one while the positions reload",
      steps: (rows) => [
        rows.setPositions(undefined),
        rows.typeGainLoss("5"),
        rows.setOrders(newPartialStop),
        rows.setPositions(positionsInfoData),
      ],
      expected: cleared,
    },
    {
      name: "unchanged as the other side is selected while the positions reload",
      steps: (rows) => [rows.setPositions(undefined), rows.goShort()],
      expected: [typed, "10", ["create"]],
    },
    {
      name: "made partial before another stop is typed for the other side during a reload",
      steps: (rows) => [
        rows.goShort(),
        rows.setOrders(partialStop),
        rows.reloadOrders(),
        rows.typeGainLoss("5"),
        rows.setOrders(partialStop),
        rows.goLong(),
      ],
      expected: [typed, "5", ["create"]],
    },
    {
      name: "no longer covering the position after it grows",
      orders: [coveringStop],
      steps: (rows) => rows.setPositions(biggerPositionsInfoData),
      expected: cleared,
    },
    {
      name: "replaced by a partial one without a position",
      steps: (rows) => [rows.setPositions({}), rows.setOrders(newPartialStop)],
      expected: cleared,
    },
    {
      name: "left with a fixed size after the position is closed, then a partial one placed",
      orders: [coveringStop],
      steps: (rows) => [rows.setPositions({}), rows.setOrders(coveringStop, newPartialStop)],
      expected: cleared,
    },
  ])("follows the order: $name TRD-408", ({ steps, expected, orders = [stop], amount, isStopLoss }) => {
    const rows = renderRows(orders, { amount, isStopLoss });
    rows.typeGainLoss("10");
    steps(rows);
    expect(rows.read()).toEqual(expected);
  });
});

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
  collateral: string;
  account: string | undefined;
  isTpSlOn: boolean;
  amount: string;
};

function TradeBox({ isTpSlOn }: { isTpSlOn: boolean }) {
  useTradeboxTPSLReset(vi.fn(), false);
  return isTpSlOn ? <TPSLRows /> : null;
}

/** The TP/SL rows of a $1000 increase of a $2000 ETH position at $2000 whose orders can change elsewhere. */
function renderRows(orders: OrderInfo[], { isStopLoss = true, amount = "500" } = {}) {
  let entries: SidecarOrderEntry[] = [];
  let props: Props = {
    orders,
    positions: positionsInfoData,
    tradeType: TradeType.Long,
    marketInfo: eth,
    collateral: USDC_ADDRESS,
    account: MOCK_ACCOUNT,
    isTpSlOn: true,
    amount,
  };

  function Store({ children, ...props }: Props & { children: ReactNode }) {
    const { orders, positions, tradeType, marketInfo, collateral, account, isTpSlOn, amount } = props;
    const sidecarOrders = useSidecarOrdersState();
    entries = isStopLoss ? sidecarOrders.slEntries : sidecarOrders.tpEntries;
    const state = useMemo(() => {
      const mockState = createMockSyntheticsState({
        account,
        marketInfo,
        toTokenAddress: marketInfo.indexTokenAddress,
        tokensData: { [USDC_ADDRESS]: USDC_TOKEN, [ETH_ADDRESS]: ETH_TOKEN, [BTC_ADDRESS]: BTC_TOKEN },
        fromTokenInputValue: amount,
        leverageOption: 2,
        tradeType,
        collateralAddress: collateral,
      });
      mockState.globals.ordersInfo.ordersInfoData = orders && toData(orders);
      mockState.globals.positionsInfo.positionsInfoData = positions;
      mockState.tradebox.advancedOptions = { advancedDisplay: false, limitOrTPSL: isTpSlOn };
      return mockState;
    }, [orders, positions, tradeType, marketInfo, collateral, account, isTpSlOn, amount]);
    const value = useMemo(() => ({ ...state, tradebox: { ...state.tradebox, sidecarOrders } }), [state, sidecarOrders]);
    return <StateCtx.Provider value={value}>{children}</StateCtx.Provider>;
  }

  const element = () => (
    <I18nProvider i18n={i18n}>
      <Store {...props}>
        <TradeBox isTpSlOn={props.isTpSlOn} />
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
    loadPositions: (...orders: OrderInfo[]) => update({ positions: positionsInfoData, orders }),
    reloadOrders: () => update({ orders: undefined }),
    typeAmount: (amount: string) => update({ amount }),
    goLong: () => update({ tradeType: TradeType.Long }),
    goShort: () => update({ tradeType: TradeType.Short }),
    goTo: (marketInfo: typeof eth) => update({ marketInfo }),
    setAccount: (account: string | undefined) => update({ account }),
    toggleTpSl: (isTpSlOn: boolean) => update({ isTpSlOn }),
    payWith: (collateral: string) => update({ collateral }),
    countEmptyPnl: () => view.getAllByText("-").length,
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
  const btcShortStop = { ...btcStop, isLong: false } as OrderInfo;
  const ethCollateralStop = makeOrder("0xeth", {
    initialCollateralTokenAddress: ETH_ADDRESS,
    initialCollateralToken: ETH_TOKEN,
    targetCollateralToken: ETH_TOKEN,
  });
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
      expected: ["", "12", ["create"]],
    },
    {
      name: "replaced by a partial one as another market gets its own, with the other side selected",
      steps: (rows) => [rows.goShort(), rows.setOrders(newPartialStop, btcStop), rows.goLong()],
      expected: cleared,
    },
    {
      name: "made partial before the other side is selected",
      steps: (rows) => [rows.setOrders(partialStop), rows.goShort()],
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
      name: "made partial as the positions load, after a stop price is typed",
      steps: (rows) => [rows.setPositions(undefined), rows.typePrice("1850"), rows.loadPositions(partialStop)],
      expected: cleared,
    },
    {
      name: "made partial as the positions load, after a loss is typed",
      steps: (rows) => [rows.setPositions(undefined), rows.typeGainLoss("5"), rows.loadPositions(partialStop)],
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

  it.each<{
    name: string;
    order: OrderInfo;
    leave: (rows: Rows) => void;
    comeBack: (rows: Rows, partialOrder: OrderInfo) => void;
    start?: (rows: Rows) => void;
    ownOrders?: OrderInfo[];
    isStopLoss?: boolean;
    expected?: unknown[];
  }>([
    { name: "short", order: shortStop, leave: (rows) => rows.goShort(), comeBack: (rows) => rows.goLong() },
    {
      name: "short with a take profit",
      order: { ...shortStop, orderType: OrderType.LimitDecrease, triggerPrice: usd(1800) } as OrderInfo,
      isStopLoss: false,
      leave: (rows) => rows.goShort(),
      comeBack: (rows) => rows.goLong(),
    },
    {
      name: "long",
      order: stop,
      start: (rows) => [rows.goShort(), rows.typeGainLoss("10")],
      leave: (rows) => rows.goLong(),
      comeBack: (rows) => rows.goShort(),
    },
    { name: "BTC", order: btcStop, leave: (rows) => rows.goTo(btc), comeBack: (rows) => rows.goTo(eth) },
    {
      name: "ETH collateral, typed as a price",
      order: ethCollateralStop,
      start: (rows) => rows.typePrice("1850"),
      leave: (rows) => rows.payWith(ETH_ADDRESS),
      comeBack: (rows) => rows.payWith(USDC_ADDRESS),
      expected: ["1850", typed, ["create"]],
    },
    {
      name: "short twice",
      order: shortStop,
      leave: (rows) => [rows.goShort(), rows.goLong(), rows.goShort()],
      comeBack: (rows) => rows.goLong(),
    },
    {
      name: "short and BTC, where nothing hides it",
      order: shortStop,
      leave: (rows) => rows.goShort(),
      comeBack: (rows) => {
        rows.goTo(btc);
        expect(rows.read()).toEqual([typed, "10", ["create"]]);
        rows.goTo(eth);
        expect(rows.read()).toEqual(cleared);
        rows.goLong();
      },
    },
    {
      name: "short, once the orders load",
      order: shortStop,
      leave: (rows) => rows.goShort(),
      comeBack: (rows, partialOrder) => {
        rows.reloadOrders();
        rows.goLong();
        expect(rows.read()).toEqual(cleared);
        rows.setOrders(partialOrder);
      },
    },
    {
      name: "short, typed before the wallet connects",
      order: shortStop,
      start: (rows) => [rows.setAccount(undefined), rows.typeGainLoss("10")],
      leave: (rows) => [rows.setAccount(MOCK_ACCOUNT), rows.goShort()],
      comeBack: (rows) => rows.goLong(),
    },
    {
      name: "short, unless its own order became partial too",
      order: shortStop,
      ownOrders: [stop],
      leave: (rows) => rows.goShort(),
      comeBack: (rows, partialOrder) => [rows.setOrders(partialOrder, partialStop), rows.goLong()],
      expected: cleared,
    },
    {
      name: "ETH collateral, unless its own order became partial and was cancelled later",
      order: ethCollateralStop,
      ownOrders: [stop],
      leave: (rows) => rows.payWith(ETH_ADDRESS),
      comeBack: (rows, partialOrder) => {
        rows.setOrders(partialOrder, partialStop);
        rows.payWith(USDC_ADDRESS);
        rows.setOrders(partialOrder);
      },
      expected: cleared,
    },
    {
      name: "short, where it stays empty after the order is cancelled",
      order: shortStop,
      leave: (rows) => rows.goShort(),
      comeBack: (rows) => {
        rows.setOrders();
        expect(rows.read()).toEqual(cleared);
        rows.goLong();
      },
    },
    {
      name: "short, where it stays empty on the next visit after the order is cancelled",
      order: shortStop,
      leave: (rows) => rows.goShort(),
      comeBack: (rows) => {
        rows.goLong();
        rows.setOrders();
        rows.goShort();
        expect(rows.read()).toEqual(cleared);
        rows.goLong();
      },
    },
    {
      name: "short and BTC, where it stays empty after both orders are cancelled",
      order: shortStop,
      ownOrders: [btcShortStop],
      leave: (rows) => rows.goShort(),
      comeBack: (rows, partialOrder) => {
        rows.setOrders(partialOrder, { ...btcShortStop, sizeDeltaUsd: usd(500) } as OrderInfo);
        rows.goTo(btc);
        expect(rows.read()).toEqual(cleared);
        rows.setOrders();
        expect(rows.read()).toEqual(cleared);
        rows.goTo(eth);
        expect(rows.read()).toEqual(cleared);
        rows.goLong();
      },
    },
    {
      name: "short, with BTC selected before the orders load",
      order: shortStop,
      leave: (rows) => rows.goShort(),
      comeBack: (rows, partialOrder) => {
        rows.reloadOrders();
        rows.goTo(btc);
        expect(rows.read()).toEqual(cleared);
        rows.setOrders(partialOrder);
      },
    },
    {
      name: "long, retyped on short",
      order: stop,
      start: (rows) => [rows.goShort(), rows.goLong(), rows.typeGainLoss("5"), rows.goShort(), rows.typeGainLoss("10")],
      leave: (rows) => rows.goLong(),
      comeBack: (rows) => rows.goShort(),
    },
    {
      name: "BTC, after TP/SL is turned off and on there",
      order: btcStop,
      leave: (rows) => rows.goTo(btc),
      comeBack: (rows) => [rows.toggleTpSl(false), rows.toggleTpSl(true), rows.goTo(eth)],
    },
    {
      name: "short, unless another stop is typed there once it is empty",
      order: shortStop,
      leave: (rows) => rows.goShort(),
      comeBack: (rows) => {
        rows.typeGainLoss("5");
        expect(rows.read()).toEqual([typed, "5", ["create"]]);
        rows.goLong();
      },
      expected: [typed, "5", ["create"]],
    },
    {
      name: "short, unless another stop is typed there",
      order: shortStop,
      leave: (rows) => rows.goShort(),
      comeBack: (rows) => [rows.reloadOrders(), rows.typeGainLoss("5"), rows.goLong()],
      expected: [typed, "5", ["create"]],
    },
    {
      name: "short, unless a new full-position order replaced it there",
      order: shortStop,
      leave: (rows) => rows.goShort(),
      comeBack: (rows) => [rows.setOrders(shortStop), rows.goLong()],
      expected: cleared,
    },
  ])(
    "is hidden while the selected position's own order is partial, and is back after $name TRD-408",
    ({ order, leave, comeBack, ownOrders = [], isStopLoss, ...row }) => {
      const { start = (rows: Rows) => rows.typeGainLoss("10"), expected = [typed, "10", ["create"]] } = row;
      const partialOrder = { ...order, sizeDeltaUsd: usd(500) } as OrderInfo;
      const rows = renderRows([order, ...ownOrders], { isStopLoss });
      start(rows);
      rows.setOrders(partialOrder, ...ownOrders);

      leave(rows);
      expect(rows.read()).toEqual(cleared);
      expect(rows.countEmptyPnl()).toBe(2);

      comeBack(rows, partialOrder);
      expect(rows.read()).toEqual(expected);
    }
  );

  it("is not back if it was dropped before the order became partial TRD-408", () => {
    const rows = renderRows([shortStop]);
    rows.typePrice("1850");
    rows.toggleTpSl(false);
    rows.goTo(btc);
    rows.goTo(eth);
    rows.toggleTpSl(true);
    rows.setOrders({ ...shortStop, sizeDeltaUsd: usd(500) } as OrderInfo);
    rows.goShort();
    rows.goLong();
    expect(rows.read()).toEqual(cleared);
  });

  it("is not back once the full-position order of another position replaced it TRD-408", () => {
    const rows = renderRows([shortStop]);
    rows.typeGainLoss("10");
    rows.goShort();
    rows.setOrders({ ...shortStop, sizeDeltaUsd: usd(500) } as OrderInfo);
    rows.goLong();
    expect(rows.read()).toEqual(cleared);
  });
});

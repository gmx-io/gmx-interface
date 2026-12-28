import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { maxUint256, zeroAddress } from "viem";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ARBITRUM, SOLANA_NETWORK_ID, SOURCE_BASE_MAINNET } from "config/chains";
import type { OrderStatuses, PendingOrderData, RelayTaskStatus } from "context/SyntheticsEvents/types";
import {
  selectIsGmxAccountTradingPaused,
  selectIsSwitchToSettlementChainRequired,
} from "context/SyntheticsStateContext/selectors/expressSelectors";
import { selectIsOrderChangeEnabled } from "context/SyntheticsStateContext/selectors/orderChangesSelectors";
import { getDelayedEntryCancels } from "domain/synthetics/orders/delayedEntryCancels";
import { OrderBatchEntryList, OrderTxnOrigin } from "domain/synthetics/orders/orderBatch";
import { getTriggerOrdersOrphanedByCancel } from "domain/synthetics/orders/orphanedTriggerOrders";
import { useSendCancelOrdersTxn } from "domain/synthetics/orders/useSendCancelOrdersTxn";
import { getOrderCreatedDataFromPendingOrder } from "domain/synthetics/tradeHistory/orderStatusesBackfill";
import { createMockPositionInfo } from "domain/testUtils/mockPositionInfo";
import { createMockSubaccount } from "domain/testUtils/mockSubaccount";
import { renderHookProbe } from "domain/testUtils/renderHookProbe";
import type { PendingTpSlOrderBatch } from "domain/tpsl/types";
import { expandDecimals } from "lib/numbers";
import { StatusCode } from "sdk/utils/express";
import { DecreasePositionSwapType, OrderType, type PositionOrderInfo } from "sdk/utils/orders/types";
import { convertToContractPrice, parseContractPrice } from "sdk/utils/tokens";

import { OrdersModal } from "./OrdersModal";

const state = vi.hoisted(() => ({
  batches: [] as PendingTpSlOrderBatch[],
  orders: {} as Record<string, PositionOrderInfo> | undefined,
  orderStatuses: {} as OrderStatuses,
  relayTaskStatuses: {} as Record<string, RelayTaskStatus>,
  isMobile: false,
  editingOrder: vi.fn(),
  cancelOrder: vi.fn(),
  send: vi.fn(),
  estimate: vi.fn(),
  makeCallback: vi.fn(),
  toast: vi.fn(),
  evmWallet: true,
  networkId: 42161,
  isSwitchRequired: false,
  switchRequiredSelector: undefined as unknown,
  switchNetwork: vi.fn(),
  isPaused: false,
  pausedSelector: undefined as unknown,
  walletEth: 0n,
  walletTxnCost: vi.fn(),
  orderChangeDelay: 0n,
  fetchOrphans:
    vi.fn<typeof import("domain/synthetics/orders/orphanedTriggerOrders").fetchOrphanedTriggerOrdersToCancel>(),
  setBatches: (update: (batches: PendingTpSlOrderBatch[]) => PendingTpSlOrderBatch[]) => {
    state.batches = update(state.batches);
  },
}));

vi.mock("context/SyntheticsEvents", () => ({
  useSyntheticsEvents: () => ({
    pendingTpSlOrderBatches: state.batches,
    setPendingTpSlOrderBatches: state.setBatches,
    orderStatuses: state.orderStatuses,
    relayTaskStatuses: state.relayTaskStatuses,
    pendingExpressTxns: {},
  }),
}));
vi.mock("context/SyntheticsStateContext/utils", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSelector: (selector: { name: string }) =>
    selector === state.switchRequiredSelector
      ? state.isSwitchRequired
      : selector === state.pausedSelector || selector.name === "selectExpressOrdersEnabled"
        ? state.isPaused
        : selector.name === "selectTokensData"
          ? { "0x0000000000000000000000000000000000000000": { walletBalance: state.walletEth } }
          : selector.name === "selectChainId"
            ? 42161
            : selector.name === "selectOrdersInfoData"
              ? state.orders
              : selector.name === "selectPendingOrderChanges"
                ? {}
                : selector.name === "selectLoadingOrderKeys"
                  ? new Set()
                  : selector.name === "selectOrderChangeConfig"
                    ? {
                        delay: state.orderChangeDelay,
                        maxOraclePriceAge: 0n,
                        pausedCancelOrderTypes: [],
                        pausedUpdateOrderTypes: [],
                      }
                    : selector === selectIsOrderChangeEnabled
                      ? state.orderChangeDelay > 0n
                      : undefined,
}));
vi.mock("lib/wallets", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  switchNetwork: state.switchNetwork,
}));
vi.mock("domain/synthetics/orders/sendBatchOrderTxn", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  estimateWalletBatchOrderTxnCost: state.walletTxnCost,
}));
vi.mock("context/SyntheticsStateContext/hooks/globalsHooks", () => ({
  usePositionsConstants: () => ({}),
  useUiFeeFactor: () => 0n,
  useUserReferralInfo: () => undefined,
  useFeeDiscountFactor: () => undefined,
  useProDiscountFactor: () => undefined,
}));
vi.mock("context/SyntheticsStateContext/hooks/orderEditorHooks", () => ({
  useEditingOrderState: () => [undefined, state.editingOrder],
  useCancellingOrdersKeysState: () => [[], vi.fn()],
}));
vi.mock("context/SyntheticsStateContext/hooks/orderHooks", () => ({
  usePositionOrdersWithErrors: () => Object.values(state.orders ?? {}).map((order) => ({ order })),
  useCancelOrder: () => [false, state.cancelOrder],
}));
vi.mock("domain/synthetics/orders/useOrderTxnSender", () => ({
  useOrderTxnSender: () => ({ sendOrderTxn: state.send, makeOrderTxnCallback: state.makeCallback }),
}));
vi.mock("domain/synthetics/orders/orphanedTriggerOrders", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchOrphanedTriggerOrdersToCancel: state.fetchOrphans,
}));
vi.mock("domain/synthetics/express/useOrdersActionExpressParams", () => ({
  useEstimateOrdersActionExpressParams: () => state.estimate,
}));
vi.mock("lib/chains", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useChainId: () => ({ chainId: 42161, networkId: state.networkId, srcChainId: undefined }),
}));
vi.mock("domain/synthetics/orders/EvmOrderTxnSenderProvider", () => ({
  useEvmOrderTxnSenderContext: () =>
    state.evmWallet ? { signer: { address: position.account }, provider: {} } : undefined,
}));
vi.mock("lib/helperToast", () => ({
  helperToast: { error: state.toast, success: vi.fn(), info: vi.fn() },
}));
vi.mock("lib/useBreakpoints", () => ({ useBreakpoints: () => ({ isTablet: state.isMobile }) }));
vi.mock("components/Modal/Modal", () => ({
  default: ({ isVisible, children }: { isVisible: boolean; children: ReactNode }) =>
    isVisible ? <div role="dialog">{children}</div> : null,
}));
vi.mock("./AddTPSLModal", () => ({
  AddTPSLModal: ({
    isVisible,
    initialSlPriceInput,
    onBack,
  }: ComponentProps<typeof import("./AddTPSLModal").AddTPSLModal>) =>
    isVisible ? (
      <div>
        TP/SL form
        <input aria-label="SL price" readOnly value={initialSlPriceInput ?? ""} />
        <button onClick={onBack}>Back to orders</button>
      </div>
    ) : null,
}));

const position = createMockPositionInfo({ account: "0x1111111111111111111111111111111111111111" });
const tp: PendingOrderData = {
  account: position.account,
  marketAddress: position.marketAddress,
  initialCollateralTokenAddress: position.collateralTokenAddress,
  initialCollateralDeltaAmount: 0n,
  swapPath: [],
  sizeDeltaUsd: expandDecimals(1000, 30),
  minOutputAmount: 0n,
  triggerPrice: convertToContractPrice(expandDecimals(2500, 30), position.indexToken.decimals),
  acceptablePrice: 0n,
  autoCancel: false,
  isLong: true,
  orderType: OrderType.LimitDecrease,
  decreasePositionSwapType: DecreasePositionSwapType.NoSwap,
  shouldUnwrapNativeToken: false,
  externalSwapQuote: undefined,
  txnType: "create",
  isTwap: false,
  createdAt: 1000,
};
const sl = {
  ...tp,
  orderType: OrderType.StopLossDecrease,
  triggerPrice: convertToContractPrice(expandDecimals(1500, 30), position.indexToken.decimals),
};
const batch: PendingTpSlOrderBatch = {
  id: "batch",
  chainId: 42161,
  orders: [tp, sl],
  existingOrderKeys: ["existing"],
  relayTaskId: "task",
};
function confirmed(key: string, pending = tp): PositionOrderInfo {
  return {
    ...getOrderCreatedDataFromPendingOrder(pending, key),
    triggerPrice: parseContractPrice(pending.triggerPrice, position.indexToken.decimals),
    acceptablePrice: 0n,
    triggerThresholdType: undefined,
    isSwap: false,
    isTwap: false,
    updatedAtTime: 2n,
    autoCancel: pending.autoCancel,
    data: [],
    uiFeeFactor: undefined,
    validFromTime: 0n,
    srcChainId: 0n,
    marketInfo: position.marketInfo!,
    indexToken: position.indexToken,
    initialCollateralToken: position.collateralToken,
    targetCollateralToken: position.collateralToken,
  };
}
function modal(props: Partial<ComponentProps<typeof OrdersModal>> = {}) {
  return (
    <I18nProvider i18n={i18n}>
      <OrdersModal isVisible position={position} setIsVisible={vi.fn()} {...props} />
    </I18nProvider>
  );
}
beforeAll(() => {
  state.switchRequiredSelector = selectIsSwitchToSettlementChainRequired;
  state.pausedSelector = selectIsGmxAccountTradingPaused;
});
beforeEach(() => {
  state.isSwitchRequired = false;
  state.isPaused = false;
  i18n.load("en", {});
  i18n.activate("en");
  state.batches = [batch];
  state.orders = {};
  state.orderStatuses = {};
  state.relayTaskStatuses = {};
  state.evmWallet = true;
  state.networkId = ARBITRUM;
  state.orderChangeDelay = 0n;
  state.fetchOrphans.mockReset().mockResolvedValue([]);
  state.estimate.mockReset().mockResolvedValue({ isGmxAccount: false, expressParams: undefined });
  state.makeCallback.mockReset().mockImplementation(() => ({
    network: state.networkId === ARBITRUM ? "evm" : "solana",
    callback: vi.fn(),
  }));
  state.send.mockReset();
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("release cancel hook through the selected sender", () => {
  it("sends one Classic cancellation and passes the EVM receipt waiter through", async () => {
    const order = confirmed("first");
    const wait = vi.fn().mockResolvedValue({ status: "success" });
    state.send.mockResolvedValue({ sentEntries: [{ list: OrderBatchEntryList.Cancel, index: 0 }], wait });
    const { result } = renderHookProbe(useSendCancelOrdersTxn, undefined);
    const onDeselect = vi.fn();
    const sent = await result.current({ orders: [order], collateralSymbol: "USDC", onDeselect });
    expect(state.send).toHaveBeenCalledTimes(1);
    expect(state.makeCallback).toHaveBeenCalledWith({ actionName: "Cancel Order", collateralSymbol: "USDC" });
    expect(state.send).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBatch: expect.objectContaining({
          origin: OrderTxnOrigin.Cancel,
          cancelOrderParams: [expect.objectContaining({ orderKey: "first" })],
        }),
        callback: state.makeCallback.mock.results[0].value,
        expressParams: undefined,
      })
    );
    expect(onDeselect).toHaveBeenCalledTimes(1);
    expect(sent?.wait).toBe(wait);
    expect(wait).not.toHaveBeenCalled();
  });

  it("asks for ETH instead of sending a paused GMX Account cancel the wallet can't pay the gas for TRD-256", async () => {
    state.isPaused = true;
    state.walletEth = 1n;
    state.walletTxnCost.mockResolvedValue({ gasCost: 2n });
    state.send.mockResolvedValue({ sentEntries: [{ list: OrderBatchEntryList.Cancel, index: 0 }], wait: vi.fn() });
    const { result, rerender } = renderHookProbe(useSendCancelOrdersTxn, undefined);
    const orders = [{ ...confirmed("first"), srcChainId: BigInt(SOURCE_BASE_MAINNET) }];
    await result.current({ orders, collateralSymbol: "USDC" });
    expect(state.toast).toHaveBeenCalledTimes(1);
    expect(state.send).not.toHaveBeenCalled();
    state.walletEth = 2n;
    rerender();
    await result.current({ orders, collateralSymbol: "USDC" });
    expect(state.send).toHaveBeenCalledTimes(1);
  });
  it.each([
    { delay: 0n, sentKeys: ["entry", "tp"] },
    { delay: 60n, sentKeys: ["entry"] },
  ])(
    "auto-cancels the TP/SL of a cancelled entry only when the entry cancel is not delayed, delay $delay",
    async ({ delay, sentKeys }) => {
      state.orderChangeDelay = delay;
      const entry = { ...confirmed("entry"), orderType: OrderType.LimitIncrease };
      const orphan = confirmed("tp");
      state.fetchOrphans.mockImplementation(async ({ cancelledOrders }) =>
        cancelledOrders.some((order) => order.key === entry.key) ? [orphan] : []
      );
      state.send.mockResolvedValue({ sentEntries: [], wait: vi.fn() });
      const { result } = renderHookProbe(useSendCancelOrdersTxn, undefined);
      await result.current({ orders: [entry], collateralSymbol: undefined });
      expect(state.send).toHaveBeenCalledTimes(1);
      expect(
        state.send.mock.calls[0][0].orderBatch.cancelOrderParams.map((params: { orderKey: string }) => params.orderKey)
      ).toEqual(sentKeys);
    }
  );

  it.each([
    {
      sentEntries: [{ list: OrderBatchEntryList.Cancel, index: 0 }],
      stored: [{ entryOrderKey: "entry", triggerOrderKeys: ["tp"] }],
    },
    { sentEntries: [], stored: [] },
    // a market order goes in its own transaction first
    {
      sentEntries: [{ list: OrderBatchEntryList.Cancel, index: 0 }],
      stored: [{ entryOrderKey: "entry", triggerOrderKeys: ["tp"] }],
      withMarketOrder: true,
    },
  ])(
    "stores the TP/SL a sent delayed entry cancel leaves open, $sentEntries.length sent, with a market order: $withMarketOrder TRD-362",
    async ({ sentEntries, stored, withMarketOrder }) => {
      localStorage.clear();
      state.orderChangeDelay = 60n;
      const entry = { ...confirmed("entry"), orderType: OrderType.LimitIncrease };
      const marketOrder = { ...confirmed("market"), orderType: OrderType.MarketIncrease };
      state.orders = { entry, tp: confirmed("tp"), ...(withMarketOrder ? { market: marketOrder } : {}) };
      state.send.mockResolvedValue({ sentEntries, wait: vi.fn() });
      const { result } = renderHookProbe(useSendCancelOrdersTxn, undefined);
      await result.current({ orders: withMarketOrder ? [entry, marketOrder] : [entry], collateralSymbol: undefined });
      expect(state.send).toHaveBeenCalledTimes(withMarketOrder ? 2 : 1);
      expect(getDelayedEntryCancels(42161, position.account)).toEqual(
        stored.map((record) => expect.objectContaining(record))
      );
    }
  );

  it.each([
    { selected: ["entry", "tp", "sl"], entryCancel: "success", sentKeys: [["entry"], ["tp", "sl"]] },
    { selected: ["entry", "tp"], entryCancel: "success", sentKeys: [["entry"], ["tp", "sl"]] },
    { selected: ["entry"], entryCancel: "success", sentKeys: [["entry"], ["tp", "sl"]] },
    { selected: ["entry", "tp", "sl"], entryCancel: "failed", sentKeys: [["entry"], ["tp", "sl"]] },
    { selected: ["entry", "tp"], entryCancel: "failed", sentKeys: [["entry"], ["tp"]] },
    { selected: ["entry"], entryCancel: "failed", sentKeys: [["entry"]] },
  ])(
    "sends each TP/SL orphaned by a non-delayed entry cancel once, after that cancel succeeds, selected $selected, entry cancel $entryCancel",
    async ({ selected, entryCancel, sentKeys }) => {
      state.orderChangeDelay = 60n;
      const entry = { ...confirmed("entry"), orderType: OrderType.MarketIncrease };
      const takeProfit = confirmed("tp");
      const stopLoss = confirmed("sl", sl);
      state.orders = { entry, tp: takeProfit, sl: stopLoss };
      // the chain holds no position and no other entry, so every listed TP/SL of the slot is an orphan
      state.fetchOrphans.mockImplementation(async ({ cancelledOrders, ordersInfoData }) =>
        getTriggerOrdersOrphanedByCancel({ cancelledOrders, ordersInfoData: ordersInfoData! }).flatMap(
          ({ orders }) => orders
        )
      );
      const wait = vi.fn().mockResolvedValue({ status: entryCancel });
      state.send.mockResolvedValue({ sentEntries: [], wait });
      const { result } = renderHookProbe(useSendCancelOrdersTxn, undefined);
      await result.current({
        orders: selected.map((key) => state.orders![key]),
        collateralSymbol: undefined,
      });
      expect(
        state.send.mock.calls.map((call) =>
          call[0].orderBatch.cancelOrderParams.map((params: { orderKey: string }) => params.orderKey)
        )
      ).toEqual(sentKeys);
      if (selected.includes("tp") && selected.includes("sl")) {
        expect(wait).not.toHaveBeenCalled();
      } else {
        expect(wait.mock.invocationCallOrder[0]).toBeLessThan(state.send.mock.invocationCallOrder[1] ?? Infinity);
      }
    }
  );

  it("only EVM's rejected single-row attempt runs its release selection cleanup", async () => {
    const onDeselect = vi.fn();
    const refused = new Error("Request rejected");
    state.send.mockRejectedValue(refused);
    const { result, rerender } = renderHookProbe(useSendCancelOrdersTxn, undefined);
    const orders = [confirmed("current")];
    await expect(result.current({ orders, collateralSymbol: undefined, onDeselect })).rejects.toBe(refused);
    expect(onDeselect).toHaveBeenCalledTimes(1);
    state.evmWallet = false;
    state.networkId = SOLANA_NETWORK_ID;
    rerender();
    await expect(result.current({ orders, collateralSymbol: undefined, onDeselect })).rejects.toBe(refused);
    expect(onDeselect).toHaveBeenCalledTimes(1);
  });

  it("blocks an outdated EVM list/chart action before quoting, but does not impose that guard on modal cancel-all", async () => {
    const orders = [confirmed("current")];
    state.send.mockResolvedValue({ sentEntries: [{ list: OrderBatchEntryList.Cancel, index: 0 }], wait: vi.fn() });
    const { result } = renderHookProbe(useSendCancelOrdersTxn, undefined);
    await result.current({ orders, collateralSymbol: undefined, blockOutdatedEvmUi: true });
    expect(state.toast).toHaveBeenCalledTimes(1);
    expect(state.estimate).not.toHaveBeenCalled();
    expect(state.send).not.toHaveBeenCalled();
    await result.current({ orders, collateralSymbol: undefined });
    expect(state.send).toHaveBeenCalledTimes(1);
  });

  it("quotes and sends one 1CT batch for a selected TWAP plus a normal order, preserving each payout", async () => {
    const [first, second, last] = ["first", "second", "last"].map((key, index) => ({
      ...confirmed(key),
      receiver: position.account,
      cancellationReceiver: index === 1 ? position.account : zeroAddress,
      callbackContract: zeroAddress,
    }));
    const orders = [
      { ...first, key: "parent", isTwap: true as const, orders: [first, second], twapId: "twap", numberOfParts: 2 },
      last,
    ];
    const cancels = [first, second, last].map(
      ({ key, receiver, cancellationReceiver, callbackContract, orderType }) => ({
        orderKey: key,
        receiver,
        cancellationReceiver,
        callbackContract,
        orderType,
      })
    );
    const expressParams = { subaccount: createMockSubaccount(), gasPaymentValidations: { isValid: true } };
    state.estimate.mockResolvedValue({ isGmxAccount: true, expressParams });
    state.send.mockResolvedValue({
      sentEntries: [0, 1, 2].map((index) => ({ list: OrderBatchEntryList.Cancel, index })),
      wait: vi.fn(),
    });
    const { result } = renderHookProbe(useSendCancelOrdersTxn, undefined);
    const resultForSelection = await result.current({ orders, collateralSymbol: undefined });
    expect(resultForSelection?.sentEntries).toHaveLength(3);
    expect(state.estimate).toHaveBeenCalledTimes(1);
    const encoded = { createOrderParams: [], updateOrderParams: [], cancelOrderParams: cancels };
    expect(state.estimate).toHaveBeenCalledWith(expect.objectContaining({ orders, batchParams: encoded }));
    expect(state.send).toHaveBeenCalledTimes(1);
    expect(state.send).toHaveBeenCalledWith(
      expect.objectContaining({
        expressParams,
        isGmxAccount: true,
        orderBatch: expect.objectContaining({ cancelOrderParams: cancels, evmTxnParams: encoded }),
      })
    );
  });

  it("needs no EVM signer or quote for a partial Solana cancel and never claims the refused entry", async () => {
    state.networkId = SOLANA_NETWORK_ID;
    state.evmWallet = false;
    const orders = ["sendable", "gone"].map((key) => ({
      ...confirmed(key),
      marketInfo: { ...position.marketInfo!, tradeMath: "gmsol" as const },
    }));
    const sentEntries = [{ list: OrderBatchEntryList.Cancel, index: 0 }];
    const wait = vi.fn().mockResolvedValue({ status: "failed" });
    state.send.mockResolvedValue({ sentEntries, wait });
    const { result } = renderHookProbe(useSendCancelOrdersTxn, undefined);
    const onDeselect = vi.fn();
    const sent = await result.current({ orders, collateralSymbol: undefined, blockOutdatedEvmUi: true, onDeselect });
    expect(state.toast).not.toHaveBeenCalled();
    expect(state.estimate).not.toHaveBeenCalled();
    expect(state.send).toHaveBeenCalledTimes(1);
    expect(state.send).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBatch: expect.objectContaining({
          evmTxnParams: undefined,
          cancelOrderParams: [
            expect.objectContaining({ orderKey: "sendable" }),
            expect.objectContaining({ orderKey: "gone" }),
          ],
        }),
      })
    );
    expect(sent).toEqual({ sentEntries, wait });
    expect(onDeselect).not.toHaveBeenCalled();
  });
});

describe.each([false, true])("orders modal (mobile: %s)", (isMobile) => {
  beforeEach(() => {
    state.isMobile = isMobile;
  });

  it("uses the chart price only for the first add form SEC-52", () => {
    state.batches = [];
    const view = render(modal({ initialView: "add", initialSlPriceInput: "123" }));
    const stopInput = () => view.getByLabelText("SL price") as HTMLInputElement;
    expect(stopInput().value).toBe("123");
    fireEvent.click(view.getByRole("button", { name: "Back to orders" }));
    fireEvent.click(view.getAllByRole("button", { name: "Add TP/SL" })[0]);
    expect(stopInput().value).toBe("");
  });

  it("renders and filters pending entries while blocking Add TP/SL", () => {
    const view = render(modal());
    expect(view.getAllByRole("status")).toHaveLength(2);
    expect(view.queryByText("No resting orders")).toBeNull();
    const addButton = view.getByRole("button", { name: "Add TP/SL" }) as HTMLButtonElement;
    expect(addButton.disabled).toBe(true);
    fireEvent.click(addButton);
    expect(view.queryByText("TP/SL form")).toBeNull();
    // The $ is plain text in the same span as the number, so match the number at the end of the text
    expect(view.getByText(/2,500\.00$/)).toBeTruthy();
    expect(view.getByText(/1,500\.00$/)).toBeTruthy();

    fireEvent.click(view.getByRole("button", { name: /Take-Profit/ }));
    expect(view.getAllByRole("status")).toHaveLength(1);
    expect(view.getByText(/2,500\.00$/)).toBeTruthy();
    expect(view.queryByText(/1,500\.00$/)).toBeNull();
    fireEvent.click(view.getByRole("button", { name: /Stop-Loss/ }));
    expect(view.getAllByRole("status")).toHaveLength(1);
    expect(view.getByText(/1,500\.00$/)).toBeTruthy();
    expect(view.queryByText(/2,500\.00$/)).toBeNull();
  });

  it("keeps pending entries after closing and reopening directly into the add view", () => {
    const view = render(modal());
    view.rerender(modal({ isVisible: false }));
    expect(view.queryByRole("status")).toBeNull();
    view.rerender(modal({ initialView: "add" }));
    expect(view.getAllByRole("status")).toHaveLength(2);
    expect(view.queryByText("TP/SL form")).toBeNull();
  });

  it("keeps confirmed orders usable alongside pending entries", () => {
    state.orders = { existing: confirmed("existing") };
    const view = render(modal());
    expect(view.getAllByRole("status")).toHaveLength(2);
    expect((view.getByRole("button", { name: "Cancel all" }) as HTMLButtonElement).disabled).toBe(false);
    const [editButton, cancelButton] = isMobile
      ? [view.getByRole("button", { name: "Edit" }), view.getByRole("button", { name: "Cancel", exact: true })]
      : view.getAllByRole("button", { name: "" });
    fireEvent.click(editButton);
    expect(state.editingOrder).toHaveBeenCalledWith({ orderKey: "existing", source: "OrdersModal" });
    fireEvent.click(cancelButton);
    expect(state.cancelOrder).toHaveBeenCalledTimes(1);
  });

  it("sends Cancel all once for the displayed tab and keeps pending rows until data changes", async () => {
    state.orders = { existing: confirmed("existing"), stop: confirmed("stop", sl) };
    state.send.mockResolvedValue({ sentEntries: [], wait: vi.fn() });
    const setIsVisible = vi.fn();
    const view = render(modal({ setIsVisible }));
    fireEvent.click(view.getByRole("button", { name: /Take-Profit/ }));
    fireEvent.click(view.getByRole("button", { name: "Cancel all" }));
    await waitFor(() => expect(state.send).toHaveBeenCalledTimes(1));
    expect(state.send.mock.calls[0][0].orderBatch.cancelOrderParams).toMatchObject([{ orderKey: "existing" }]);
    expect(setIsVisible).not.toHaveBeenCalled();
    expect(view.getByRole("status")).toBeTruthy();
    expect(view.getByRole("button", { name: "Cancel all" })).toBeTruthy();
    state.orders = { stop: confirmed("stop", sl) };
    view.rerender(modal({ setIsVisible }));
    expect(view.queryByRole("button", { name: "Cancel all" })).toBeNull();
    expect(view.getByRole("status")).toBeTruthy();
  });

  it("switches to Arbitrum instead of cancelling from another network while GMX Account trading is paused TRD-256", async () => {
    state.isSwitchRequired = true;
    state.switchNetwork.mockResolvedValue(undefined);
    state.orders = { existing: confirmed("existing") };
    const view = render(modal());
    // Cancel all comes first; the mobile cards also carry the label on each row
    fireEvent.click(view.getAllByRole("button", { name: "Switch to Arbitrum to cancel" })[0]);
    await waitFor(() =>
      expect(state.switchNetwork).toHaveBeenCalledWith(ARBITRUM, true, { fallbackToAppSelectionOnError: true })
    );
    expect(state.estimate).not.toHaveBeenCalled();
    expect(state.send).not.toHaveBeenCalled();
  });

  it("waits for fetched data, then replaces each row and unlocks Add TP/SL", () => {
    const view = render(modal());
    state.orderStatuses = {
      tp: { key: "tp", data: getOrderCreatedDataFromPendingOrder(tp, "tp"), createdAt: 2000, createdTxnHash: "tx" },
    };
    view.rerender(modal());
    expect(view.getAllByRole("status")).toHaveLength(2);
    state.orders = { tp: confirmed("tp") };
    view.rerender(modal());
    expect(view.getAllByRole("status")).toHaveLength(1);
    expect((view.getByRole("button", { name: "Add TP/SL" }) as HTMLButtonElement).disabled).toBe(true);
    state.orders = { ...state.orders, sl: confirmed("sl", sl) };
    view.rerender(modal());
    expect(view.queryByRole("status")).toBeNull();
    expect((view.getByRole("button", { name: "Add TP/SL" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("keeps a submission locked when an older order arrives late", () => {
    const pending = { ...tp, createdAt: 100_000 };
    state.batches = [
      {
        ...batch,
        orders: [pending],
        existingOrderKeys: [],
      },
    ];
    state.orders = undefined;
    const view = render(modal());
    expect(view.getAllByRole("status")).toHaveLength(1);

    state.orders = { existing: confirmed("existing", pending) };
    view.rerender(modal());
    expect(view.getAllByRole("status")).toHaveLength(1);
    expect((view.getByRole("button", { name: "Add TP/SL" }) as HTMLButtonElement).disabled).toBe(true);
    expect((view.getByRole("button", { name: "Cancel all" }) as HTMLButtonElement).disabled).toBe(false);

    state.orders = { ...state.orders, created: { ...confirmed("created", pending), updatedAtTime: 101n } };
    view.rerender(modal());
    expect(view.queryByRole("status")).toBeNull();
    expect((view.getByRole("button", { name: "Add TP/SL" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("removes failed pending entries and allows another submission", () => {
    const view = render(modal());
    state.relayTaskStatuses = { task: { taskId: "task", statusCode: StatusCode.Reverted, message: "Failed" } };
    view.rerender(modal());
    expect(view.queryByRole("status")).toBeNull();
    const addButtons = view.getAllByRole("button", { name: "Add TP/SL" });
    expect(addButtons.every((button) => !(button as HTMLButtonElement).disabled)).toBe(true);
    fireEvent.click(addButtons[0]);
    expect(view.getByText("TP/SL form")).toBeTruthy();
  });
});

it("keeps full-close semantics when a Solana position disappears, while finite orders stay numeric TRD-413", async () => {
  const { loadOrders, makeApiOrder, makePosition } = await import(
    "domain/gmsol/orderActions/__tests__/orderBatchScenario"
  );
  const position = makePosition();
  const key = "8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR";
  state.networkId = SOLANA_NETWORK_ID;
  state.evmWallet = false;
  state.batches = [];
  for (const isMobile of [false, true]) {
    state.isMobile = isMobile;
    for (const sizeDeltaUsd of [maxUint256, 100n * 10n ** 30n, position.sizeInUsd, position.sizeInUsd * 2n]) {
      const orders = loadOrders(makeApiOrder(key, { sizeDeltaUsd }));
      const order = orders[key];
      if (order.isSwap || order.isTwap) throw new Error("Expected a position order");
      state.orders = { [key]: order };
      const props = { positionKey: position.key, indexToken: order.indexToken };
      const view = render(modal({ ...props, position }));
      expect(view.queryByText("Full position close") !== null).toBe(sizeDeltaUsd === maxUint256);
      view.rerender(modal({ ...props, position: { ...position, sizeInUsd: position.sizeInUsd * 3n } }));
      expect(view.queryByText("Full position close") !== null).toBe(sizeDeltaUsd === maxUint256);
      view.rerender(modal({ ...props, position: undefined }));
      expect(view.queryByText("Full position close") !== null).toBe(sizeDeltaUsd === maxUint256);
      expect(view.container.textContent).not.toContain("1,000,000,000");
      if (sizeDeltaUsd !== maxUint256) expect(view.container.textContent).toMatch(/\$\s*(100|200|400)\.00/);
      view.unmount();
    }
  }
});

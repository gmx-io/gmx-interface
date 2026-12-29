import { act } from "@testing-library/react";
import { useId, useLayoutEffect, useMemo, type PropsWithChildren } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { ARBITRUM, SOLANA_NETWORK_ID, SOURCE_BASE_MAINNET, type NetworkId, type SourceChainId } from "config/chains";
import { useOrderEditorOrderBatch } from "context/SyntheticsStateContext/hooks/orderEditorHooks";
import {
  makeSelectOrderEditorOrderBatch,
  selectOrderEditorCloseSizeInputState,
  selectOrderEditorExistingPosition,
  selectOrderEditorIsWaitingForPosition,
  selectOrderEditorPositionOrderError,
} from "context/SyntheticsStateContext/selectors/orderEditorSelectors";
import type { SyntheticsState } from "context/SyntheticsStateContext/SyntheticsStateContextProvider";
import { StateCtx } from "context/SyntheticsStateContext/utils";
import type * as OrderBatchScenario from "domain/gmsol/orderActions/__tests__/orderBatchScenario";
import type { buildGmsolOrderSteps as BuildSteps } from "domain/gmsol/orderActions/buildGmsolOrderSteps";
import type { buildGmsolUpdateAction as BuildUpdate } from "domain/gmsol/orderActions/buildOrderActions";
import { OrderBatchEntryList, OrderTxnOrigin, type OrderBatch } from "domain/synthetics/orders/orderBatch";
import { getOrderBatchUpdateInitial } from "domain/synthetics/orders/orderBatchUpdateInitial";
import { useOrderEditorState } from "domain/synthetics/orders/useOrderEditorState";
import { useCloseSizeInput } from "domain/synthetics/trade/useCloseSizeInput";
import { createMockPositionInfo } from "domain/testUtils/mockPositionInfo";
import { createMockSyntheticsState, MOCK_ACCOUNT } from "domain/testUtils/mockSyntheticsState";
import { renderHookProbe } from "domain/testUtils/renderHookProbe";
import { FULL_POSITION_CLOSE_SIZE_DELTA_USD as FULL } from "domain/tpsl/utils";
import { isPositionOrder } from "sdk/utils/orders";
import { DecreasePositionSwapType, OrderType, type PositionOrderInfo } from "sdk/utils/orders/types";

vi.mock("context/SettingsContext/SettingsContextProvider", () => ({
  useSettings: () => ({ showCloseSizeInTokens: false }),
}));

type Scenario = typeof OrderBatchScenario;
let loadOrders: Scenario["loadOrders"];
let makeApiOrder: Scenario["makeApiOrder"];
let makePosition: Scenario["makePosition"];
let marketInfo: Scenario["marketInfo"];
let marketsInfoData: Scenario["marketsInfoData"];
let owner: Scenario["owner"];
let tokensData: Scenario["tokensData"];
let usd: Scenario["usd"];
let buildGmsolOrderSteps: typeof BuildSteps;
let buildGmsolUpdateAction: typeof BuildUpdate;
beforeAll(async () => {
  [
    { loadOrders, makeApiOrder, makePosition, marketInfo, marketsInfoData, owner, tokensData, usd },
    { buildGmsolOrderSteps },
    { buildGmsolUpdateAction },
  ] = await Promise.all([
    import("domain/gmsol/orderActions/__tests__/orderBatchScenario"),
    import("domain/gmsol/orderActions/buildGmsolOrderSteps"),
    import("domain/gmsol/orderActions/buildOrderActions"),
  ]);
});

const orderKey = "8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR";
const toContractPrice = (dollars: bigint) => (dollars * usd) / 10n ** BigInt(marketInfo.indexToken.decimals);
const updateEntry = { list: OrderBatchEntryList.Update, index: 0 };

function editor({
  storedSize = FULL,
  storedTrigger = 120n,
  storedBound = 0n,
  trigger = "125",
  editedSize = 0n,
  positions = {},
}: {
  storedSize?: bigint;
  storedTrigger?: bigint;
  storedBound?: bigint;
  trigger?: string;
  editedSize?: bigint;
  positions?: SyntheticsState["globals"]["positionsInfo"]["positionsInfoData"];
} = {}) {
  const ordersInfoData = loadOrders(
    makeApiOrder(orderKey, {
      sizeDeltaUsd: storedSize,
      triggerPrice: toContractPrice(storedTrigger),
      acceptablePrice: storedBound,
    })
  );
  const order = ordersInfoData[orderKey];
  if (!isPositionOrder(order)) throw new Error("Expected a position order");
  const state = createMockSyntheticsState({
    account: owner,
    marketInfo,
    tokensData,
    ordersInfoData,
    positionsInfoData: positions,
    orderEditor: {
      editingOrderState: { orderKey, source: "OrdersModal" },
      triggerPriceInputValue: trigger,
      sizeInputValue: String(editedSize / usd),
    },
  });
  state.orderEditor.acceptablePrice = 0n;
  const getBatch = () =>
    makeSelectOrderEditorOrderBatch(editedSize, false, true, getOrderBatchUpdateInitial(order))(state);
  function getPlanForBatch(orderBatch: OrderBatch | undefined, currentOrders = ordersInfoData) {
    if (!orderBatch) throw new Error("Editor did not produce an update batch");
    return buildGmsolOrderSteps({
      orderBatch,
      session: { owner },
      marketsInfoData,
      tokensData,
      positionsInfoData: state.globals.positionsInfo.positionsInfoData,
      ordersInfoData: currentOrders,
      closedMarkets: undefined,
    });
  }
  const getPlan = (currentOrders = ordersInfoData) => getPlanForBatch(getBatch(), currentOrders);
  return { order, state, getBatch, getPlan, getPlanForBatch };
}

/** The open editor of an EVM stop at $1800 on a position of the given size */
function openEvmStopEditor(sizeDeltaUsd: bigint, initial: { sizeInUsd: bigint; srcChainId?: SourceChainId }) {
  const account = MOCK_ACCOUNT;
  const position = createMockPositionInfo({ account });
  const order = {
    key: "0xorder",
    account,
    marketAddress: position.marketAddress,
    marketInfo: position.marketInfo,
    indexToken: position.indexToken,
    initialCollateralTokenAddress: position.collateralTokenAddress,
    initialCollateralToken: position.collateralToken,
    targetCollateralToken: position.collateralToken,
    isLong: true,
    orderType: OrderType.StopLossDecrease,
    decreasePositionSwapType: DecreasePositionSwapType.NoSwap,
    sizeDeltaUsd,
    triggerPrice: 1800n * usd,
    acceptablePrice: 0n,
    swapPath: [],
    initialCollateralDeltaAmount: 0n,
    executionFee: 0n,
    isSwap: false,
    isTwap: false,
  } as unknown as PositionOrderInfo;
  const ordersInfoData = { [order.key]: order };
  const view = renderHookProbe(({ sizeInUsd, srcChainId }: typeof initial) => {
    const orderEditor = useOrderEditorState(ordersInfoData, {
      viewedAccount: account,
      walletAccount: account,
      networkId: ARBITRUM,
      srcChainId,
    });
    const livePosition = createMockPositionInfo({
      account,
      sizeInUsd,
      sizeInTokens: sizeInUsd === 1000n * usd ? 5n * 10n ** 17n : 10n ** 18n,
    });
    const state = createMockSyntheticsState({
      account,
      ordersInfoData,
      marketInfo: position.marketInfo,
      positionsInfoData: { [position.key]: livePosition },
    });
    state.orderEditor = orderEditor;
    const current = selectOrderEditorExistingPosition(state);
    const size = useCloseSizeInput({
      positionSizeInUsd: current?.sizeInUsd,
      positionSizeInTokens: current?.sizeInTokens,
      indexToken: position.indexToken,
      inputState: selectOrderEditorCloseSizeInputState(state),
      onCloseSizeUsdChange: orderEditor.setSizeInputValue,
    });
    useLayoutEffect(() => {
      if (orderEditor.beginInitialization()) orderEditor.setTriggerPriceInputValue("1800");
    }, [orderEditor]);
    const batch = makeSelectOrderEditorOrderBatch(size.closeSizeUsd, true, true, undefined)(state);
    return { orderEditor, size, batch, state };
  }, initial);

  act(() => view.result.current.orderEditor.setEditingOrderState({ orderKey: order.key, source: "OrdersModal" }));
  return view;
}

it("keeps a $2500 EVM stop when the open editor grows from $1000 to $2000 and only the price changes TRD-306", () => {
  const view = openEvmStopEditor(2500n * usd, { sizeInUsd: 1000n * usd });
  expect(view.result.current.size.closeSizeInput).toBe("1000");
  view.rerender({ sizeInUsd: 2000n * usd });
  expect(view.result.current.size.closeSizeInput).toBe("2000");
  expect(selectOrderEditorPositionOrderError(view.result.current.state)).toMatch(/^Enter a new/);
  act(() => view.result.current.orderEditor.setTriggerPriceInputValue("1850"));
  const update = view.result.current.batch?.evmTxnParams?.updateOrderParams[0];
  expect(update?.updatePayload).toMatchObject({ triggerPrice: 1850n * 10n ** 12n, sizeDeltaUsd: 2500n * usd });
  view.unmount();
});

it.each([
  { name: "partial", sizeDeltaUsd: 800n, shown: "800" },
  { name: "covering", sizeDeltaUsd: 2500n, shown: "1000" },
])("submits only a new price of a $name stop after the wallet network changes and back TRD-408", (row) => {
  const sizeInUsd = 1000n * usd;
  const view = openEvmStopEditor(row.sizeDeltaUsd * usd, { sizeInUsd });

  for (const srcChainId of [SOURCE_BASE_MAINNET, undefined] as const) {
    view.rerender({ sizeInUsd, srcChainId });
    expect(view.result.current.size.closeSizeInput).toBe(row.shown);
    expect(view.result.current.orderEditor.sizeInputValue).toBe(row.shown);
    expect(selectOrderEditorPositionOrderError(view.result.current.state)).toMatch(/^Enter a new/);

    act(() => view.result.current.orderEditor.setTriggerPriceInputValue("1850"));
    expect(selectOrderEditorPositionOrderError(view.result.current.state)).toBeUndefined();
    const update = view.result.current.batch?.evmTxnParams?.updateOrderParams[0];
    expect(update?.updatePayload).toMatchObject({
      triggerPrice: 1850n * 10n ** 12n,
      sizeDeltaUsd: row.sizeDeltaUsd * usd,
    });
  }
  view.unmount();
});

describe("order editor → neutral batch → Solana intent (offline)", () => {
  it("restores the saved limit increase size on reopen and submits an explicit size edit", () => {
    const storedSize = 100n * usd + usd / 1_000n;
    const rows = loadOrders(
      makeApiOrder(orderKey, {
        orderType: OrderType.LimitIncrease,
        sizeDeltaUsd: storedSize,
        initialCollateralDeltaAmount: 1_000_000_000n,
        triggerPrice: toContractPrice(115n),
        acceptablePrice: 0n,
      })
    );
    const state = createMockSyntheticsState({ account: owner, marketInfo, tokensData, ordersInfoData: rows });
    const view = renderHookProbe(
      () => useOrderEditorState(rows, { viewedAccount: owner, walletAccount: owner, networkId: SOLANA_NETWORK_ID }),
      undefined
    );
    const openOrder = () => view.result.current.setEditingOrderState({ orderKey, source: "OrdersModal" });

    act(openOrder);
    act(() => view.result.current.setSizeInputValue(""));
    expect(view.result.current.sizeInputValue).toBe("");
    expect(view.result.current.storedSizeUsd).toBeUndefined();
    act(() => view.result.current.setEditingOrderState(undefined));
    act(openOrder);
    expect(view.result.current.storedSizeUsd).toBe(storedSize);

    act(() => {
      view.result.current.setTriggerPriceInputValue("115");
      view.result.current.setSizeInputValue("99.50");
    });

    const orderEditor = view.result.current;
    const batch = makeSelectOrderEditorOrderBatch(
      0n,
      false,
      true,
      orderEditor.openedInitial
    )({ ...state, orderEditor });
    if (!batch) throw new Error("Expected an update batch");
    const { steps, refusals } = buildGmsolOrderSteps({
      orderBatch: batch,
      session: { owner },
      marketsInfoData,
      tokensData,
      positionsInfoData: {},
      ordersInfoData: rows,
      closedMarkets: undefined,
    });
    expect(refusals).toEqual([]);
    expect(steps.map(({ action }) => action)).toMatchObject([
      { type: "update", changes: { sizeDeltaUsd: (995n * usd) / 10n, triggerPrice: undefined } },
    ]);

    act(() => view.result.current.setEditingOrderState(undefined));
    act(openOrder);
    expect(view.result.current.storedSizeUsd).toBe(storedSize);
    view.unmount();
  });

  it("binds the first loaded order without clearing a chart-supplied price or allowing an unowned submission", () => {
    let rows: SyntheticsState["globals"]["ordersInfo"]["ordersInfoData"];
    const view = renderHookProbe(
      () =>
        useOrderEditorState(rows, {
          viewedAccount: owner,
          walletAccount: owner,
          networkId: SOLANA_NETWORK_ID,
        }),
      undefined
    );
    act(() => {
      view.result.current.setEditingOrderState({ orderKey, source: "PriceChart" });
      view.result.current.setTriggerPriceInputValue("123");
    });
    expect(view.result.current.acquireSubmission()).toBeUndefined();
    rows = editor({ storedTrigger: 120n }).state.globals.ordersInfo.ordersInfoData;
    view.rerender();
    expect(view.result.current.triggerPriceInputValue).toBe("123");
    expect(view.result.current.openedInitial?.triggerPrice).toBe(120n * usd);
    view.unmount();
  });

  it("retires the old lease on a real same-key reopen and on an order owner change", () => {
    let order = editor({ storedSize: 100n * usd }).order;
    const view = renderHookProbe(
      () =>
        useOrderEditorState(
          { [orderKey]: order },
          {
            viewedAccount: order.account,
            walletAccount: order.account,
            networkId: SOLANA_NETWORK_ID,
          }
        ),
      undefined
    );
    const open = () => view.result.current.setEditingOrderState({ orderKey, source: "PositionsList" });
    const acquire = () => {
      let release: (() => void) | undefined;
      act(() => {
        release = view.result.current.acquireSubmission();
        expect(view.result.current.acquireSubmission()).toBeUndefined();
      });
      if (!release) throw Error("The new draft must accept its first submission");
      return release;
    };
    act(open);
    const first = view.result.current;
    const releaseFirst = acquire();
    act(() => {
      first.setEditingOrderState(undefined);
      open();
    });
    expect(first.isCurrentDraft()).toBe(false);
    expect(first.acquireSubmission()).toBeUndefined();
    const reopened = view.result.current;
    expect(reopened.isCurrentDraft()).toBe(true);
    const releaseReopened = acquire();
    act(releaseFirst);
    expect(view.result.current.isSubmitting).toBe(true);

    order = { ...order, account: "CktRuQ2mttgRGkXJtyksdKHjUdc2C4TgDzyB98oEzy8" };
    view.rerender();
    expect(reopened.isCurrentDraft()).toBe(false);
    const releaseOtherOwner = acquire();
    act(releaseReopened);
    expect(view.result.current.isSubmitting).toBe(true);
    act(releaseOtherOwner);
    expect(view.result.current.isSubmitting).toBe(false);
    view.unmount();
  });

  it.each(["account", "network"] as const)(
    "never revives a draft after a selected %s change with no matching row",
    (change) => {
      let rows = editor({ storedTrigger: 120n }).state.globals.ordersInfo.ordersInfoData;
      let account: string = owner;
      let networkId: NetworkId = SOLANA_NETWORK_ID;
      const view = renderHookProbe(
        () => useOrderEditorState(rows, { viewedAccount: account, walletAccount: account, networkId }),
        undefined
      );
      const open = () => view.result.current.setEditingOrderState({ orderKey, source: "PositionsList" });
      act(open);
      const first = view.result.current;
      expect(first.openedInitial?.triggerPrice).toBe(120n * usd);
      let releaseFirst: (() => void) | undefined;
      act(() => {
        first.setTriggerPriceInputValue("123");
        releaseFirst = first.acquireSubmission();
      });
      expect(releaseFirst).toBeTypeOf("function");
      expect(view.result.current.isSubmitting).toBe(true);

      rows = {};
      if (change === "account") account = "CktRuQ2mttgRGkXJtyksdKHjUdc2C4TgDzyB98oEzy8";
      else networkId = ARBITRUM;
      view.rerender();
      expect(first.isCurrentDraft()).toBe(false);
      expect(view.result.current.editingOrderState).toBeUndefined();
      expect(view.result.current.isSubmitting).toBe(false);
      expect(view.result.current.openedInitial).toBeUndefined();

      account = owner;
      networkId = SOLANA_NETWORK_ID;
      rows = editor({ storedTrigger: 125n }).state.globals.ordersInfo.ordersInfoData;
      view.rerender();
      expect(view.result.current.editingOrderState).toBeUndefined();
      expect(first.acquireSubmission()).toBeUndefined();
      act(open);
      expect(view.result.current.triggerPriceInputValue).toBe("");
      expect(view.result.current.openedInitial?.triggerPrice).toBe(125n * usd);
      act(() => first.setEditingOrderState(undefined));
      expect(view.result.current.editingOrderState?.orderKey).toBe(orderKey);
      let releaseNew: (() => void) | undefined;
      act(() => {
        releaseNew = view.result.current.acquireSubmission();
      });
      expect(releaseNew).toBeTypeOf("function");
      act(() => releaseFirst?.());
      expect(first.isCurrentDraft()).toBe(false);
      expect(view.result.current.isSubmitting).toBe(true);
      act(() => releaseNew?.());
      expect(view.result.current.isSubmitting).toBe(false);
      view.unmount();
    }
  );

  it.each(["network round trip", "different order", "same order reopened", "refetched protection"] as const)(
    "discards only the abandoned manual protection after a %s",
    (transition) => {
      const { order } = editor({ storedTrigger: 120n, storedBound: toContractPrice(114n) });
      const other = { ...order, key: "CktRuQ2mttgRGkXJtyksdKHjUdc2C4TgDzyB98oEzy8" };
      let rows = { [order.key]: order, [other.key]: other };
      let networkId: NetworkId = SOLANA_NETWORK_ID;
      const view = renderHookProbe(
        () => useOrderEditorState(rows, { viewedAccount: owner, walletAccount: owner, networkId }),
        undefined
      );
      const open = (key: string) =>
        view.result.current.setEditingOrderState({ orderKey: key, source: "PositionsList" });
      act(() => open(order.key));
      const original = view.result.current;
      expect(original.acceptablePriceImpactBps).toBe(500n);
      act(() => original.setAcceptablePriceImpactBps(125n));
      expect(view.result.current.acceptablePriceImpactBps).toBe(125n);
      if (transition === "network round trip") {
        networkId = ARBITRUM;
        view.rerender();
        networkId = SOLANA_NETWORK_ID;
        view.rerender();
      } else if (transition === "different order") {
        act(() => open(other.key));
      } else if (transition === "same order reopened") {
        act(() => view.result.current.setEditingOrderState(undefined));
        act(() => open(order.key));
      } else {
        const refreshed = editor({ storedTrigger: 120n, storedBound: toContractPrice(108n) }).order;
        rows = { ...rows, [order.key]: refreshed };
        view.rerender();
      }
      const expected = transition === "refetched protection" ? 1000n : 500n;
      expect(view.result.current.acceptablePriceImpactBps).toBe(expected);
      if (transition !== "refetched protection") {
        act(() => original.setAcceptablePriceImpactBps(750n));
        expect(view.result.current.acceptablePriceImpactBps).toBe(expected);
      }
      view.unmount();
    }
  );

  it("retains an exact initial USD amount or a live Max across input remounts, but clears both on a new draft", () => {
    const position = makePosition();
    const rows = editor().state.globals.ordersInfo.ordersInfoData;
    let positionSize = position.sizeInUsd;
    let layout = 0;
    let draft!: ReturnType<typeof useOrderEditorState>;
    function State({ children }: PropsWithChildren) {
      draft = useOrderEditorState(rows, { viewedAccount: owner, walletAccount: owner, networkId: SOLANA_NETWORK_ID });
      return <section key={layout}>{draft.editingOrderState && children}</section>;
    }
    const view = renderHookProbe(
      () => ({
        instance: useId(),
        size: useCloseSizeInput({
          positionSizeInUsd: positionSize,
          positionSizeInTokens: position.sizeInTokens,
          indexToken: position.indexToken,
          inputState: draft.closeSizeInputState,
        }),
      }),
      undefined,
      State
    );
    const open = () => draft.setEditingOrderState({ orderKey, source: "PositionsList" });
    const remount = () => {
      const previous = view.result.current.instance;
      layout++;
      view.rerender();
      expect(view.result.current.instance).not.toBe(previous);
    };
    act(open);
    const exact = 100n * usd + 1n;
    act(() => view.result.current.size.setFromUsd(exact));
    remount();
    expect(view.result.current.size.closeSizeUsd).toBe(exact);
    act(() => view.result.current.size.setMaxCloseSize());
    positionSize /= 2n;
    remount();
    expect(view.result.current.size.closePercentage).toBe(100);
    expect(view.result.current.size.closeSizeUsd).toBe(positionSize);
    act(() => draft.setEditingOrderState(undefined));
    act(open);
    expect(view.result.current.size.closeSizeInput).toBe("");
    expect(view.result.current.size.closePercentage).toBe(0);
    view.unmount();
  });

  it("refuses a price-only edit after the open order changes from $100 to $80, but a newly opened edit can resize it", () => {
    const position = makePosition();
    const positions = { [position.key]: position };
    const hundred = 100n * usd;
    const eighty = 80n * usd;
    let active = editor({ positions, storedSize: hundred, editedSize: hundred, trigger: "120" });
    const State = ({ children }: PropsWithChildren) => {
      const { state } = active;
      const orderEditor = useOrderEditorState(state.globals.ordersInfo.ordersInfoData, {
        viewedAccount: state.globals.account,
        walletAccount: owner,
        networkId: SOLANA_NETWORK_ID,
      });
      const { setEditingOrderState, setTriggerPriceInputValue, setSizeInputValue } = orderEditor;
      const { triggerPriceInputValue, sizeInputValue } = state.orderEditor;
      useLayoutEffect(() => {
        setEditingOrderState({ orderKey, source: "OrdersModal" });
      }, [setEditingOrderState]);
      useLayoutEffect(() => {
        setTriggerPriceInputValue(triggerPriceInputValue);
        setSizeInputValue(sizeInputValue);
      }, [setSizeInputValue, setTriggerPriceInputValue, sizeInputValue, triggerPriceInputValue]);
      const value = useMemo(() => ({ ...state, orderEditor }), [orderEditor, state]);
      return <StateCtx.Provider value={value}>{children}</StateCtx.Provider>;
    };
    const mountEditor = () =>
      renderHookProbe(
        function useEditor() {
          const size = useCloseSizeInput({
            positionSizeInUsd: position.sizeInUsd,
            positionSizeInTokens: position.sizeInTokens,
            indexToken: position.indexToken,
          });
          return { size, batch: useOrderEditorOrderBatch(active.order, size.closeSizeUsd, false, true) };
        },
        undefined,
        State
      );

    const view = mountEditor();
    act(() => view.result.current.size.setFromUsd(hundred));
    active = editor({ positions, storedSize: eighty, editedSize: hundred, trigger: "120" });
    view.rerender();
    expect(view.result.current.size.closeSizeUsd).toBe(hundred);
    active = editor({ positions, storedSize: eighty, editedSize: hundred, trigger: "125" });
    view.rerender();
    const request = view.result.current.batch;
    expect(request?.updateOrderParams[0]).toMatchObject({
      triggerPrice: 125n * usd,
      initial: { sizeDeltaUsd: hundred },
    });
    const refused = active.getPlanForBatch(request);
    expect(refused.steps).toEqual([]);
    expect(refused.refusals).toMatchObject([{ entry: updateEntry, orderKey, reason: "orderChanged" }]);
    view.unmount();

    active = editor({ positions, storedSize: eighty, editedSize: 60n * usd, trigger: "120" });
    const reopened = mountEditor();
    act(() => reopened.result.current.size.handleSliderChange(30));
    const updated = active.getPlanForBatch(reopened.result.current.batch);
    expect(updated.refusals).toEqual([]);
    expect(updated.steps[0].action).toMatchObject({ type: "update", changes: { sizeDeltaUsd: 60n * usd } });
    reopened.unmount();
  });

  it("does not restore $120 on a size-only edit after a $125 refetch and list-subtree replacement", () => {
    const position = makePosition();
    const seed = (storedTrigger: bigint) =>
      editor({
        storedTrigger,
        storedSize: 100n * usd,
        positions: { [position.key]: position },
      });
    let active = seed(120n);
    let layout = "desktop";
    let draft!: ReturnType<typeof useOrderEditorState>;
    function State({ children }: PropsWithChildren) {
      const state = active.state;
      const orderEditor = useOrderEditorState(state.globals.ordersInfo.ordersInfoData, {
        viewedAccount: state.globals.account,
        walletAccount: owner,
        networkId: SOLANA_NETWORK_ID,
      });
      draft = orderEditor;
      const value = useMemo(() => ({ ...state, orderEditor }), [orderEditor, state]);
      return (
        <StateCtx.Provider value={value}>
          {orderEditor.editingOrderState && <section key={layout}>{children}</section>}
        </StateCtx.Provider>
      );
    }
    const view = renderHookProbe(
      () => {
        const instance = useId();
        const size = useCloseSizeInput({
          positionSizeInUsd: position.sizeInUsd,
          positionSizeInTokens: position.sizeInTokens,
          indexToken: position.indexToken,
          onCloseSizeUsdChange: draft.setSizeInputValue,
        });
        return { instance, size, batch: useOrderEditorOrderBatch(active.order, size.closeSizeUsd, false, true) };
      },
      undefined,
      State
    );
    const open = () => {
      draft.setEditingOrderState({ orderKey, source: "PositionsList" });
      draft.setTriggerPriceInputValue((active.order.triggerPrice / usd).toString());
    };
    act(open);
    act(() => view.result.current.size.setFromUsd(active.order.sizeDeltaUsd));
    const original = view.result.current.instance;
    active = seed(125n);
    view.rerender();
    expect(view.result.current.instance).toBe(original);
    layout = "tablet";
    view.rerender();
    expect(view.result.current.instance).not.toBe(original);
    act(() => view.result.current.size.handleSliderChange(30));
    const stale = view.result.current.batch;
    expect(stale?.updateOrderParams[0]).toMatchObject({
      sizeDeltaUsd: 60n * usd,
      triggerPrice: 120n * usd,
      initial: { triggerPrice: 120n * usd },
    });
    const refused = active.getPlanForBatch(stale);
    expect(refused.steps).toEqual([]);
    expect(refused.refusals).toMatchObject([{ entry: updateEntry, orderKey, reason: "orderChanged" }]);

    act(() => draft.setEditingOrderState(undefined));
    act(open);
    act(() => view.result.current.size.handleSliderChange(30));
    const fresh = view.result.current.batch;
    expect(fresh?.updateOrderParams[0]).toMatchObject({
      sizeDeltaUsd: 60n * usd,
      triggerPrice: 125n * usd,
      initial: { triggerPrice: 125n * usd },
    });
    const valid = active.getPlanForBatch(fresh);
    expect(valid.refusals).toEqual([]);
    expect(valid.steps.map(({ action }) => action)).toMatchObject([
      {
        type: "update",
        order: { address: orderKey, owner },
        changes: { sizeDeltaUsd: 60n * usd, triggerPrice: undefined },
      },
    ]);
    view.unmount();
  });

  it("edits only price on a stored full-close trigger when the owner's settled list has no position", () => {
    const { state, order, getBatch, getPlan } = editor();
    expect(state.uiFlags).toBeUndefined();
    expect(selectOrderEditorIsWaitingForPosition(state)).toBe(false);
    expect(selectOrderEditorPositionOrderError(state)).toBeUndefined();
    expect(getBatch()).toMatchObject({
      origin: OrderTxnOrigin.Update,
      target: { orderKey, positionKey: undefined },
      evmTxnParams: undefined,
      updateOrderParams: [{ receiver: owner, orderKey, sizeDeltaUsd: FULL, triggerPrice: 125n * usd }],
    });
    const plan = getPlan();
    expect(plan.refusals).toEqual([]);
    const released = buildGmsolUpdateAction({
      order,
      changes: { sizeDeltaUsd: undefined, triggerPrice: 125n * usd, acceptablePrice: 0n },
    });
    expect(plan.steps.map((step) => step.action)).toEqual([released]);
    expect(released).toMatchObject({ type: "update", changes: { sizeDeltaUsd: undefined, triggerPrice: 125n * usd } });
  });

  it("does not mistake an incomplete position row for absence", () => {
    const position = { ...makePosition(), marketInfo: undefined };
    const { state, getBatch } = editor({ positions: { [position.key]: position } });
    expect(selectOrderEditorExistingPosition(state)).toBeUndefined();
    expect(selectOrderEditorIsWaitingForPosition(state)).toBe(true);
    expect(getBatch()).toBeUndefined();
  });

  it.each<[string, Partial<SyntheticsState["globals"]["positionsInfo"]>]>([
    ["not fetched", { positionsInfoData: undefined }],
    ["loading", { isLoading: true }],
    ["behind the confirmed slot", { isSyncing: true }],
    ["failed with a cached empty list", { error: new Error("unavailable") }],
  ])("does not infer absence from a snapshot that is %s", (_, snapshot) => {
    const { state, getBatch } = editor();
    Object.assign(state.globals.positionsInfo, snapshot);
    expect(selectOrderEditorIsWaitingForPosition(state)).toBe(true);
    expect(getBatch()).toBeUndefined();
  });

  it("does not establish absence using an unrelated active owner or a foreign snapshot", () => {
    const switched = editor();
    switched.state.globals.account = orderKey;
    expect(switched.getBatch()).toBeUndefined();

    const foreign = { ...makePosition(), account: orderKey };
    const cached = editor({ positions: { [foreign.key]: foreign } });
    expect(cached.getBatch()).toBeUndefined();
  });

  it.each([
    ["full", 1000n],
    ["fixed", 1000n],
    ["fixed", 0n],
  ] as const)("initializes a %s Solana stop on a $%s position TRD-306", (kind, dollars) => {
    const position = { ...makePosition(), sizeInUsd: dollars * usd, sizeInTokens: dollars * 10_000_000n };
    const { state } = editor({
      storedSize: kind === "full" ? FULL : 2500n * usd,
      positions: { [position.key]: position },
    });
    const view = renderHookProbe(() => {
      const draft = useOrderEditorState(state.globals.ordersInfo.ordersInfoData, {
        viewedAccount: owner,
        walletAccount: owner,
        networkId: SOLANA_NETWORK_ID,
      });
      const inputState = selectOrderEditorCloseSizeInputState({ ...state, orderEditor: draft });
      const size = useCloseSizeInput({
        positionSizeInUsd: position.sizeInUsd,
        positionSizeInTokens: position.sizeInTokens,
        indexToken: position.indexToken,
        inputState,
        onCloseSizeUsdChange: draft.setSizeInputValue,
      });
      return { draft, size, inputState };
    }, undefined);
    act(() => view.result.current.draft.setEditingOrderState({ orderKey, source: "OrdersModal" }));
    act(() => {
      view.result.current.draft.beginInitialization();
      view.result.current.draft.setTriggerPriceInputValue("120");
    });
    const { draft, size, inputState } = view.result.current;
    expect(inputState.value).toEqual(
      kind === "full" ? { kind: "percentage", percent: 100 } : { kind: "usd", usd: position.sizeInUsd }
    );
    expect(size.closeSizeUsd).toBe(position.sizeInUsd);
    if (dollars > 0n) {
      expect(selectOrderEditorPositionOrderError({ ...state, orderEditor: draft })).toBe("Enter a new size or price");
    }
    view.unmount();
  });

  it("allows explicit Max to upgrade partial or covering fixed Solana stops TRD-413", () => {
    const position = makePosition();
    for (const storedSize of [position.sizeInUsd / 2n, position.sizeInUsd, position.sizeInUsd * 2n]) {
      const { state, getPlan } = editor({
        storedSize,
        editedSize: position.sizeInUsd,
        trigger: "120",
        positions: { [position.key]: position },
      });
      state.orderEditor.closeSizeInputState = { value: { kind: "percentage", percent: 100 }, onChange: vi.fn() };
      expect(getPlan().steps).toMatchObject([{ action: { type: "update", changes: { sizeDeltaUsd: FULL } } }]);
      expect(selectOrderEditorPositionOrderError(state)).toBeUndefined();
    }
  });

  it("keeps a price-only edit full-close before and after the owner's position shrinks", () => {
    const position = makePosition();
    const shrunk = { ...position, sizeInUsd: position.sizeInUsd / 2n, sizeInTokens: position.sizeInTokens / 2n };
    const { result, rerender, unmount } = renderHookProbe(
      (p: typeof position) =>
        useCloseSizeInput({
          positionSizeInUsd: p.sizeInUsd,
          positionSizeInTokens: p.sizeInTokens,
          indexToken: p.indexToken,
        }),
      position
    );
    act(() => result.current.setMaxCloseSize());
    for (const current of [position, shrunk]) {
      rerender(current);
      expect(result.current.closeSizeUsd).toBe(current.sizeInUsd);
      const { state, getBatch, getPlan } = editor({
        editedSize: result.current.closeSizeUsd,
        positions: { [current.contractKey]: current },
      });
      expect(selectOrderEditorExistingPosition(state)).toBe(current);
      expect(getBatch()?.updateOrderParams[0].sizeDeltaUsd).toBe(FULL);
      expect(getPlan().steps[0].action).toMatchObject({ type: "update", changes: { sizeDeltaUsd: undefined } });
    }
    unmount();
  });

  it("does not mistake the owner's opposite-side position for the edited position", () => {
    const otherSide = makePosition(false);
    const { state, getBatch } = editor({ positions: { [makePosition().key]: otherSide } });
    expect(selectOrderEditorExistingPosition(state)).toBeUndefined();
    expect(selectOrderEditorIsWaitingForPosition(state)).toBe(false);
    expect(getBatch()?.updateOrderParams[0].sizeDeltaUsd).toBe(FULL);
  });

  it("keeps a bounded acceptable price on an explicit size-only edit, even for an originally full-close order", () => {
    const position = makePosition();
    const editedSize = position.sizeInUsd / 2n;
    const { getBatch, getPlan, order, state } = editor({
      storedBound: toContractPrice(119n),
      trigger: "120",
      editedSize,
      positions: { [position.key]: position },
    });
    expect(selectOrderEditorExistingPosition(state)).toBe(position);
    expect(getBatch()?.updateOrderParams[0].sizeDeltaUsd).toBe(editedSize);
    const plan = getPlan();
    expect(plan.refusals).toEqual([]);
    const released = buildGmsolUpdateAction({
      order,
      changes: { sizeDeltaUsd: editedSize, triggerPrice: 120n * usd, acceptablePrice: 0n },
    });
    expect(plan.steps.map((step) => step.action)).toEqual([released]);
    expect(released).toMatchObject({ changes: { sizeDeltaUsd: editedSize, acceptablePrice: undefined } });
  });

  it("does not silently retain a finite bound when the price-only edit asks to clear it", () => {
    const { getBatch, getPlan } = editor({ storedBound: toContractPrice(119n) });
    expect(getBatch()?.updateOrderParams[0].acceptablePrice).toBe(0n);
    const { steps, refusals } = getPlan();
    expect(steps).toEqual([]);
    expect(refusals).toMatchObject([{ entry: updateEntry, orderKey, reason: "acceptablePrice" }]);
  });

  it("refuses an edit if the currently fetched order no longer pays the active owner", () => {
    const { getPlan } = editor();
    const currentOrders = loadOrders(makeApiOrder(orderKey, { receiver: marketInfo.marketTokenAddress }));
    const { steps, refusals } = getPlan(currentOrders);
    expect(steps).toEqual([]);
    expect(refusals).toMatchObject([{ entry: updateEntry, orderKey }]);
  });
});

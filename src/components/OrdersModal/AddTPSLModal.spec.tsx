import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { zeroAddress } from "viem";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ARBITRUM, SOLANA_NETWORK_ID, SOURCE_BASE_MAINNET, type NetworkId } from "config/chains";
import { USD_DECIMALS } from "config/factors";
import { StateCtx } from "context/SyntheticsStateContext/utils";
import type { GmsolOrderSubmission } from "domain/gmsol/transactions/GmsolOrderSubmitter";
import {
  getOrderBatchEntryRefs,
  OrderBatchEntryList as List,
  OrderTxnOrigin,
  type OrderBatchEntryRef,
} from "domain/synthetics/orders/orderBatch";
import type { OrderTxnResult, OrderTxnSender } from "domain/synthetics/orders/orderTxnSender";
import { MOCK_GAS_LIMITS, MOCK_GAS_PRICE } from "domain/testUtils/mockChainData";
import { createMockMarketInfo } from "domain/testUtils/mockMarketInfo";
import { createMockPositionInfo } from "domain/testUtils/mockPositionInfo";
import { createMockSyntheticsState, MOCK_ACCOUNT } from "domain/testUtils/mockSyntheticsState";
import { ETH_TOKEN, NATIVE_ETH_TOKEN, USDC_TOKEN } from "domain/testUtils/mockTokens";
import { buildTpSlPositionInfo } from "domain/tpsl/sidecar";
import { FULL_POSITION_CLOSE_SIZE_DELTA_USD } from "domain/tpsl/utils";
import { getBasisPoints, parseValue } from "sdk/utils/numbers";
import { getOrderInfo } from "sdk/utils/orders";
import { DecreasePositionSwapType, OrderType } from "sdk/utils/orders/types";
import { getLiquidationPrice, getPositionKey } from "sdk/utils/positions";
import { convertToContractPrice, convertToTokenAmount, convertToUsd } from "sdk/utils/tokens";

import { AddTPSLModal } from "./AddTPSLModal";

const boundary = vi.hoisted(() => ({
  send: vi.fn<OrderTxnSender["sendOrderTxn"]>(),
  network: undefined as NetworkId | undefined,
  triggerOrdersError: vi.fn<OrderTxnSender["getTriggerOrdersError"]>(),
  quote: undefined as Promise<undefined> | undefined,
  pending: undefined as OrderTxnSender["pendingSubmission"],
  callback: vi.fn(),
  report: vi.fn(),
  switchNetwork: vi.fn(),
  expressOrdersEnabled: false,
  walletTxnCost: vi.fn(),
}));
vi.mock("lib/wallets", async (original) => ({
  ...(await original<object>()),
  switchNetwork: boundary.switchNetwork,
}));
vi.mock("domain/synthetics/orders/sendBatchOrderTxn", async (original) => ({
  ...(await original<object>()),
  estimateWalletBatchOrderTxnCost: boundary.walletTxnCost,
}));
vi.mock("domain/synthetics/orders/useOrderTxnSender", async (original) => ({
  ...(await original<object>()),
  useOrderTxnSender: () => ({
    isWalletReady: true,
    blockingError: {},
    getTriggerOrdersError: boundary.triggerOrdersError,
    pendingSubmission: boundary.pending,
    getOrderBatchError: () => ({}),
    getIsOrderBatchSendable: Boolean,
    makeOrderTxnCallback: boundary.callback,
    sendOrderTxn: boundary.send,
  }),
}));
vi.mock("lib/chains", async (original) => ({
  ...(await original<object>()),
  useChainId: () => ({ chainId: ARBITRUM, networkId: boundary.network ?? SOLANA_NETWORK_ID }),
}));
vi.mock("lib/metrics/reportHandledRejection", () => ({ reportHandledRejection: () => boundary.report }));
vi.mock("context/SettingsContext/SettingsContextProvider", () => ({
  useSettings: () => ({ showCloseSizeInTokens: false, expressOrdersEnabled: boundary.expressOrdersEnabled }),
}));
vi.mock("domain/synthetics/express/useRelayerFeeHandler", () => ({
  useExpressOrdersParams: () => ({ expressParamsPromise: boundary.quote }),
}));
vi.mock("domain/synthetics/sidecarOrders/useSidecarEntries", () => ({ useSidecarEntries: () => [] }));
vi.mock("components/TradeBox/ExpressTradingWarningCard", () => ({ ExpressTradingWarningCard: () => null }));
vi.mock("components/GmxAccountTradingPausedNotice/GmxAccountTradingPausedNotice", () => ({
  GmxAccountTradingPausedNotice: () => <div>paused notice</div>,
}));
vi.mock("components/Errors/gasErrors", async (original) => ({
  ...(await original<object>()),
  ValidationBannerErrorContent: () => null,
}));
vi.mock("components/Modal/Modal", () => ({
  default: ({ children }: { children: ReactNode }) => <section>{children}</section>,
}));

// P7 composes the complete SOL/USD [WSOL-USDC] market at slot 471785737 with a separately captured native quote.
// The USDC collateral is intentional: a profitable long TP has to price the WSOL-to-USDC payout swap.
const tpPriceInput = "125";
const slPriceInput = "85";

// Shared-form specs are outside the Solana module boundary: load its real fixtures and adapters dynamically.
async function loadSolanaFixture() {
  const {
    marketInfo,
    marketsInfoData,
    owner,
    tokensData,
    usd,
    usdc: collateral,
    wsol: wrapped,
  } = await import("domain/gmsol/orderActions/__tests__/orderBatchScenario");
  const { indexToken } = marketInfo;
  const { minPrice: markPrice, maxPrice: entryPrice } = indexToken.prices;
  const sizeInUsd = 200n * usd;
  const sizeInTokens = convertToTokenAmount(sizeInUsd, indexToken.decimals, entryPrice)!;
  const collateralAmount = 100n * 10n ** BigInt(collateral.decimals);
  const collateralUsd = convertToUsd(collateralAmount, collateral.decimals, collateral.prices.minPrice)!;
  const position = buildTpSlPositionInfo({
    positionKey: getPositionKey(owner, marketInfo.marketTokenAddress, collateral.address, true),
    marketInfo,
    collateralToken: collateral,
    isIncrease: true,
    isLong: true,
    sizeDeltaUsd: sizeInUsd,
    sizeDeltaInTokens: sizeInTokens,
    collateralDeltaAmount: collateralAmount,
    collateralUsd,
    remainingCollateralUsd: collateralUsd,
    remainingCollateralAmount: collateralAmount,
    netValue: collateralUsd,
    entryPrice,
    markPrice,
    leverage: getBasisPoints(sizeInUsd, collateralUsd),
    liquidationPrice: getLiquidationPrice({
      sizeInUsd,
      sizeInTokens,
      collateralUsd,
      collateralAmount,
      collateralToken: collateral,
      marketInfo,
      pendingFundingFeesUsd: 0n,
      pendingBorrowingFeesUsd: 0n,
      pendingImpactAmount: 0n,
      isLong: true,
      minCollateralUsd: marketInfo.minCollateralUsd!,
      userReferralInfo: undefined,
    }),
  })!;
  return { marketInfo, marketsInfoData, owner, tokensData, usd, collateral, wrapped, position };
}
let solana: Awaited<ReturnType<typeof loadSolanaFixture>>;
beforeAll(async () => {
  solana = await loadSolanaFixture();
});

const oldKey = "8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR";
type Existing = "edit TP" | "replace TP" | "replace SL";
function existingOrder(existing: Existing) {
  const { marketInfo, marketsInfoData, owner, tokensData, usd, collateral, wrapped } = solana;
  return getOrderInfo({
    marketsInfoData,
    tokensData,
    wrappedNativeToken: wrapped,
    order: {
      key: oldKey,
      account: owner,
      receiver: owner,
      callbackContract: zeroAddress,
      marketAddress: marketInfo.marketTokenAddress,
      initialCollateralTokenAddress: collateral.address,
      swapPath: [],
      initialCollateralDeltaAmount: 0n,
      minOutputAmount: 0n,
      isLong: true,
      isFrozen: false,
      contractTriggerPrice: convertToContractPrice(
        (existing === "replace SL" ? 90n : 120n) * usd,
        marketInfo.indexToken.decimals
      ),
      contractAcceptablePrice: 0n,
      callbackGasLimit: 0n,
      sizeDeltaUsd: FULL_POSITION_CLOSE_SIZE_DELTA_USD,
      orderType: existing === "replace SL" ? OrderType.StopLossDecrease : OrderType.LimitDecrease,
      decreasePositionSwapType:
        existing === "edit TP"
          ? DecreasePositionSwapType.SwapPnlTokenToCollateralToken
          : DecreasePositionSwapType.NoSwap,
      shouldUnwrapNativeToken: false,
      autoCancel: false,
      executionFee: 0n,
      updatedAtTime: 0n,
      data: [],
      uiFeeReceiver: zeroAddress,
      uiFeeFactor: 0n,
      validFromTime: 0n,
      srcChainId: 0n,
      solana: {
        orderAccount: oldKey,
        actionState: "pending",
        rentReceiver: owner,
        positionAccount: undefined,
        referrer: undefined,
        callback: undefined,
        escrowTokens: {
          initialCollateralToken: undefined,
          finalOutputToken: collateral.address,
          longToken: undefined,
          shortToken: undefined,
        },
      },
    },
  })!;
}

function open({
  existing,
  positionOverride,
  onlySl,
  syncing,
  evmFee,
  ordersError,
  isPausedOnSourceChain,
  isPausedGmxAccountPosition,
}: {
  existing?: Existing;
  positionOverride?: typeof solana.position;
  onlySl?: boolean;
  syncing?: boolean;
  evmFee?: "loading" | "ready";
  ordersError?: Error;
  isPausedOnSourceChain?: boolean;
  isPausedGmxAccountPosition?: boolean;
} = {}) {
  const evm = evmFee !== undefined;
  const { tokensData } = solana;
  const position = positionOverride ?? solana.position;
  const selectedPosition = evm
    ? {
        ...(positionOverride ?? createMockPositionInfo({ account: MOCK_ACCOUNT })),
        lastSrcChainId: isPausedGmxAccountPosition ? BigInt(SOURCE_BASE_MAINNET) : 0n,
      }
    : position;
  boundary.network = evm ? ARBITRUM : SOLANA_NETWORK_ID;
  const state = createMockSyntheticsState({
    account: selectedPosition.account,
    marketInfo: selectedPosition.marketInfo,
    tokensData: evm
      ? {
          [ETH_TOKEN.address]: ETH_TOKEN,
          [USDC_TOKEN.address]: USDC_TOKEN,
          [NATIVE_ETH_TOKEN.address]: NATIVE_ETH_TOKEN,
        }
      : tokensData,
    positionsInfoData: { [selectedPosition.key]: selectedPosition },
    ordersInfoData: existing ? { [oldKey]: existingOrder(existing) } : {},
  });
  if (evmFee === "ready") {
    state.globals.gasLimits = MOCK_GAS_LIMITS;
    state.globals.gasPrice = MOCK_GAS_PRICE;
  }
  if (isPausedOnSourceChain || isPausedGmxAccountPosition) {
    state.uiFlags = { isExpressAvailable: { enabled: false, createdAt: "", updatedAt: "" } };
  }
  if (isPausedOnSourceChain) state.globals.srcChainId = SOURCE_BASE_MAINNET;
  state.globals.ordersInfo.isSyncing = syncing;
  state.globals.ordersInfo.isLoading = false;
  state.globals.ordersInfo.error = ordersError;
  if (syncing) boundary.triggerOrdersError.mockReturnValue("Loading...");
  const close = vi.fn();
  const success = vi.fn();
  const modal = (shown = selectedPosition) => (
    <MemoryRouter>
      <I18nProvider i18n={i18n}>
        <StateCtx.Provider value={state}>
          <AddTPSLModal
            isVisible
            setIsVisible={close}
            onSuccess={success}
            position={shown}
            initialTpPriceInput={onlySl ? undefined : evm ? "2200" : tpPriceInput}
            initialSlPriceInput={evm ? "1800" : slPriceInput}
          />
        </StateCtx.Provider>
      </I18nProvider>
    </MemoryRouter>
  );
  const view = render(modal());
  const showOther = () =>
    view.rerender(
      modal({
        ...selectedPosition,
        isLong: !selectedPosition.isLong,
        key: getPositionKey(
          selectedPosition.account,
          selectedPosition.marketAddress,
          selectedPosition.collateralTokenAddress,
          !selectedPosition.isLong
        ),
      })
    );
  return { view, close, success, globals: state.globals, showOther };
}

beforeEach(() => {
  localStorage.clear();
  i18n.load("en", {});
  i18n.activate("en");
  boundary.send.mockReset();
  boundary.callback.mockClear();
  boundary.report.mockClear();
  boundary.pending = undefined;
  boundary.triggerOrdersError.mockReset();
  boundary.quote = undefined;
  boundary.expressOrdersEnabled = false;
  boundary.walletTxnCost.mockReset().mockResolvedValue({ gasCost: 1n });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const C0 = { list: List.Create, index: 0 };
const C1 = { list: List.Create, index: 1 };
const U0 = { list: List.Update, index: 0 };
const X0 = { list: List.Cancel, index: 0 };
const rows: {
  label: string;
  existing?: Existing;
  onlySl?: boolean;
  steps: OrderBatchEntryRef[];
  confirms: boolean[];
  remains: string[];
  complete?: boolean;
}[] = [
  { label: "only the TP create", steps: [C0, C1], confirms: [true, false], remains: [slPriceInput] },
  { label: "no confirmed order", steps: [C0, C1], confirms: [false], remains: [tpPriceInput, slPriceInput] },
  {
    label: "TP update and SL create",
    existing: "edit TP",
    steps: [U0, C0],
    confirms: [true, true],
    remains: [],
    complete: true,
  },
  {
    label: "TP update at the same index as SL create",
    existing: "edit TP",
    steps: [U0, C0],
    confirms: [true, false],
    remains: [slPriceInput],
  },
  {
    label: "TP replacement create, failed cancel",
    existing: "replace TP",
    steps: [C0, X0, C1],
    confirms: [true, false],
    remains: [slPriceInput],
  },
  {
    label: "TP replacement complete, SL create failed",
    existing: "replace TP",
    steps: [C0, X0, C1],
    confirms: [true, true, false],
    remains: [slPriceInput],
  },
  {
    label: "SL replacement create, failed cancel",
    existing: "replace SL",
    steps: [C0, C1, X0],
    confirms: [true, true, false],
    remains: [],
  },
  { label: "SL is create zero with no TP", onlySl: true, steps: [C0], confirms: [true], remains: [], complete: true },
];

describe("Add TP/SL submission", () => {
  it.each(rows)("reports only the TP/SL entries whose own order confirmed TRD-72: $label", async (row) => {
    const [{ buildGmsolOrderSteps }, { sendGmsolOrderTxn }, { solanaActiveSession }] = await Promise.all([
      import("domain/gmsol/orderActions/buildGmsolOrderSteps"),
      import("domain/gmsol/transactions/sendGmsolOrderTxn"),
      import("lib/solana/activeSession"),
    ]);
    const { owner, position, tokensData } = solana;
    const { view, close, success, globals } = open(row);
    const session = { owner };
    vi.spyOn(solanaActiveSession, "getSession").mockReturnValue(session);
    const outcomes = [...row.confirms];
    // The form, planner and stop-on-rejection loop are real. No key, wallet or network is involved.
    const submit = vi.fn<GmsolOrderSubmission["submit"]>(async () => {
      if (!outcomes.shift()) throw new Error("Rejected by user");
      return { signatures: [], slot: 1n, refreshErrors: [], trackingRequests: [] };
    });
    const planned = vi.fn();
    boundary.send.mockImplementation(({ orderBatch }) => {
      const { steps, refusals } = buildGmsolOrderSteps({
        orderBatch,
        session,
        marketsInfoData: globals.marketsInfo.marketsInfoData,
        tokensData,
        positionsInfoData: globals.positionsInfo.positionsInfoData,
        ordersInfoData: globals.ordersInfo.ordersInfoData,
        closedMarkets: undefined,
      });
      planned(
        steps.map((step) => step.entries),
        refusals
      );
      return sendGmsolOrderTxn({
        origin: orderBatch.origin,
        target: orderBatch.target,
        steps,
        entryCount: getOrderBatchEntryRefs(orderBatch).length,
        canSend: () => true,
        acquire: () => ({
          owner,
          submit,
          isActive: () => true,
          release: vi.fn(),
          checkPending: () => {
            throw new Error("Unexpected check");
          },
        }),
        callback: vi.fn(),
        onCallbackError: boundary.report,
      });
    });
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: /^(TP\/SL|SL):/ }));
    });
    expect(boundary.send).toHaveBeenCalledTimes(1);
    expect(planned).toHaveBeenCalledWith(
      row.steps.map((entry) => [entry]),
      []
    );
    expect(submit).toHaveBeenCalledTimes(row.confirms.length);
    const { orderBatch } = boundary.send.mock.calls[0][0];
    expect(orderBatch.origin).toBe(OrderTxnOrigin.Triggers);
    expect(orderBatch.target).toEqual({ positionKey: position.key, orderKey: undefined });
    expect(orderBatch.evmTxnParams).toBeUndefined();
    expect(orderBatch.cancelOrderParams.map((order) => order.orderKey)).toEqual(
      row.existing?.startsWith("replace") ? [oldKey] : []
    );
    if (row.complete) {
      expect(close).toHaveBeenCalledWith(false);
      expect(success).toHaveBeenCalledTimes(1);
    } else {
      expect(close).not.toHaveBeenCalled();
      expect(success).not.toHaveBeenCalled();
      for (const price of [tpPriceInput, slPriceInput])
        expect(Boolean(view.queryByDisplayValue(price))).toBe(row.remains.includes(price));
    }
  });

  it("preserves split profit receipt when a Solana TP changes from full to partial TRD-449", async () => {
    const { makePosition, mapBatch } = await import("domain/gmsol/orderActions/__tests__/orderBatchScenario");
    const { toGmsolOrderParams } = await import("domain/gmsol/transactions/orderInputs");
    for (const position of [solana.position, makePosition(false)]) {
      boundary.send.mockClear().mockResolvedValue({ sentEntries: [], wait: vi.fn() });
      const { view } = open({ positionOverride: position });
      fireEvent.change(view.getByDisplayValue(slPriceInput), { target: { value: "" } });
      if (!position.isLong) {
        fireEvent.change(view.getByDisplayValue(tpPriceInput), { target: { value: "75" } });
      }
      const splitToggle = () => view.getByText(/Receive .+ separately/).parentElement!.querySelector(".group")!;
      fireEvent.click(splitToggle());
      expect(splitToggle().classList.contains("bg-blue-400")).toBe(true);
      fireEvent.click(view.getByText("Edit TP/SL size").nextElementSibling!.firstElementChild!);
      fireEvent.change(view.container.querySelector('[data-qa="close-size-input"]')!, { target: { value: "100" } });
      expect(splitToggle().classList.contains("bg-blue-400")).toBe(true);
      await act(async () => {
        fireEvent.submit(view.container.querySelector("form")!);
      });
      const batch = boundary.send.mock.lastCall![0].orderBatch;
      const mapped = mapBatch(batch, position);
      expect(mapped.refusals).toEqual([]);
      const action = mapped.steps[0].action;
      if (action.type !== "create") throw Error("Expected create");
      const encoded = toGmsolOrderParams(action.orders[0]);
      expect(encoded.size).toBe(100n * 10n ** 20n);
      expect(encoded.amount).toBe(0n);
      expect(encoded.decrease_position_swap_type).toBe("NoSwap");
      view.unmount();
    }
  });

  it("preserves the typed Solana TP/SL size and encodes zero withdrawal when its quote predicts a full close TRD-413", async () => {
    const { makePosition, mapBatch } = await import("domain/gmsol/orderActions/__tests__/orderBatchScenario");
    const { toGmsolOrderParams } = await import("domain/gmsol/transactions/orderInputs");
    for (const [isLong, isTp, price] of [
      [true, false, "40"],
      [false, false, "200"],
    ] as const) {
      boundary.send.mockClear().mockResolvedValue({ sentEntries: [], wait: vi.fn() });
      const position = makePosition(isLong);
      const { view } = open({ positionOverride: position });
      fireEvent.change(view.getByDisplayValue(isTp ? slPriceInput : tpPriceInput), { target: { value: "" } });
      fireEvent.change(view.getByDisplayValue(isTp ? tpPriceInput : slPriceInput), { target: { value: price } });
      fireEvent.click(view.getByText("Edit TP/SL size").nextElementSibling!.firstElementChild!);
      fireEvent.change(view.container.querySelector('[data-qa="close-size-input"]')!, { target: { value: "50" } });
      expect(view.queryByText(/Keep leverage at/)).toBeNull();
      await act(async () => {
        fireEvent.submit(view.container.querySelector("form")!);
      });
      const batch = boundary.send.mock.lastCall![0].orderBatch;
      expect(batch.createOrderParams).toHaveLength(1);
      expect(batch.updateOrderParams).toHaveLength(0);
      const mapped = mapBatch(batch, position);
      expect(mapped.refusals).toEqual([]);
      const action = mapped.steps[0].action;
      if (action.type !== "create") throw Error("Expected create");
      const encoded = toGmsolOrderParams(action.orders[0]);
      expect(action.orders[0].kind).toBe(isTp ? "LimitDecrease" : "StopLossDecrease");
      expect(encoded.size).toBe(50n * 10n ** 20n);
      expect(encoded.amount).toBe(0n);
      view.unmount();
    }
  });

  it("only sends positive custom sizes and preserves Max and the default full close", async () => {
    boundary.send.mockResolvedValue({ sentEntries: [], wait: vi.fn() });
    const { view } = open();
    const submit = async () => {
      await act(async () => {
        fireEvent.submit(view.getByDisplayValue(tpPriceInput).closest("form")!);
      });
    };
    const expectSizes = (size: bigint) => {
      const { orderBatch } = boundary.send.mock.lastCall![0];
      const sizes = orderBatch.createOrderParams.map((order) => ("sizeDeltaUsd" in order ? order.sizeDeltaUsd : null));
      expect(sizes).toEqual([size, size]);
    };
    await submit();
    expectSizes(FULL_POSITION_CLOSE_SIZE_DELTA_USD);

    fireEvent.click(view.getByText("Edit TP/SL size").nextElementSibling!.firstElementChild!);
    const input = view.container.querySelector<HTMLInputElement>('[data-qa="close-size-input"]')!;
    const setSize = (value: string) => fireEvent.change(input, { target: { value } });
    for (const edit of [() => setSize("0"), () => setSize(""), () => fireEvent.mouseDown(view.getByText("0%"))]) {
      setSize("50");
      edit();
      await submit();
      expect(boundary.send).toHaveBeenCalledTimes(1);
      expect(view.getByRole("button", { name: "Enter an amount" }).hasAttribute("disabled")).toBe(true);
    }

    setSize("50");
    await submit();
    expect(boundary.send).toHaveBeenCalledTimes(2);
    expectSizes(50n * solana.usd);
    fireEvent.click(view.getByRole("button", { name: /^Max:/ }));
    await submit();
    expect(boundary.send).toHaveBeenCalledTimes(3);
    expectSizes(FULL_POSITION_CLOSE_SIZE_DELTA_USD);
  });

  it("locks the current draft until a partial confirmation finishes and unlocks the unconfirmed row", async () => {
    const response = Promise.withResolvers<OrderTxnResult>();
    boundary.send.mockReturnValueOnce(response.promise);
    const { view } = open();
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: /^TP\/SL:/ }));
    });
    expect(boundary.send).toHaveBeenCalledOnce();
    expect(view.getByDisplayValue(tpPriceInput).closest("fieldset[disabled], :disabled")).not.toBeNull();
    expect(view.getByDisplayValue(slPriceInput).closest("fieldset[disabled], :disabled")).not.toBeNull();
    await act(async () => {
      response.resolve({ sentEntries: [C0], wait: vi.fn() });
    });
    expect(view.queryByDisplayValue(tpPriceInput)).toBeNull();
    const remaining = view.getByDisplayValue(slPriceInput);
    expect(remaining.closest("fieldset[disabled], :disabled")).toBeNull();
    fireEvent.change(remaining, { target: { value: "80" } });
    expect(view.getByDisplayValue("80")).toBeTruthy();
  });

  it.each(["click", "form submit"])(
    'a stale "Check transaction status" %s never submits the new prices',
    async (event) => {
      const check = vi.fn().mockResolvedValue(false);
      boundary.pending = { check, isChecking: false };
      const { view, close, success } = open();
      const button = view.getByRole("button", { name: "Check transaction status" });
      boundary.pending = undefined;
      await act(async () => {
        if (event === "click") fireEvent.click(button);
        else fireEvent.submit(button.closest("form")!);
      });
      expect(check).toHaveBeenCalledWith(
        expect.objectContaining({
          origin: OrderTxnOrigin.Triggers,
          target: { positionKey: solana.position.key, orderKey: undefined },
        })
      );
      expect(boundary.callback).not.toHaveBeenCalled();
      expect(boundary.send).not.toHaveBeenCalled();
      expect(close).not.toHaveBeenCalled();
      expect(success).not.toHaveBeenCalled();
    }
  );

  it("checking A never closes B opened while that check is awaiting confirmation", async () => {
    const response = Promise.withResolvers<boolean>();
    const check = vi.fn(() => response.promise);
    boundary.pending = { check, isChecking: false };
    const { view, close, success, showOther } = open();
    fireEvent.click(view.getByRole("button", { name: "Check transaction status" }));
    expect(check).toHaveBeenCalledWith(
      expect.objectContaining({
        origin: OrderTxnOrigin.Triggers,
        target: { positionKey: solana.position.key, orderKey: undefined },
      })
    );
    showOther();
    await act(async () => {
      response.resolve(true);
    });
    expect(close).not.toHaveBeenCalled();
    expect(success).not.toHaveBeenCalled();
    expect(boundary.send).not.toHaveBeenCalled();
  });

  it.each([[C0], [C0, C1]].map((sentEntries) => ({ sentEntries })))(
    "A's $sentEntries cannot clear or close B",
    async ({ sentEntries }) => {
      const response = Promise.withResolvers<OrderTxnResult>();
      boundary.send.mockReturnValueOnce(response.promise);
      const { view, close, success, showOther } = open();
      await act(async () => {
        fireEvent.click(view.getByRole("button", { name: /^TP\/SL:/ }));
      });
      expect(boundary.send).toHaveBeenCalledOnce();
      showOther();
      await act(async () => {
        response.resolve({ sentEntries, wait: vi.fn() });
      });
      expect(close).not.toHaveBeenCalled();
      expect(success).not.toHaveBeenCalled();
      expect(view.getByDisplayValue(tpPriceInput)).toBeTruthy();
      expect(view.getByDisplayValue(slPriceInput)).toBeTruthy();
    }
  );

  it("keeps both prices on explicit rejection", async () => {
    const rejected = new Error("Rejected by user");
    boundary.send.mockRejectedValue(rejected);
    const { view, close, success } = open();
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: /^TP\/SL:/ }));
    });
    expect(boundary.report).toHaveBeenCalledWith(rejected);
    expect(close).not.toHaveBeenCalled();
    expect(success).not.toHaveBeenCalled();
    expect(view.getByDisplayValue(tpPriceInput)).toBeTruthy();
    expect(view.getByDisplayValue(slPriceInput)).toBeTruthy();
  });

  it("does not submit EVM triggers until the execution fee is available", async () => {
    const loading = open({ evmFee: "loading" });
    const disabled = loading.view.getByRole("button", { name: "Unable to calculate order" });
    expect(disabled.hasAttribute("disabled")).toBe(true);
    fireEvent.submit(disabled.closest("form")!);
    expect(boundary.send).not.toHaveBeenCalled();
    loading.view.unmount();

    boundary.send.mockRejectedValue(new Error("Rejected by user"));
    const { view, close } = open({ evmFee: "ready" });
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: /^TP\/SL:/ }));
    });
    expect(boundary.send).toHaveBeenCalledTimes(1);
    const { evmTxnParams } = boundary.send.mock.calls[0][0].orderBatch;
    expect(evmTxnParams?.createOrderParams).toHaveLength(2);
    for (const order of evmTxnParams!.createOrderParams) {
      expect(order.orderPayload.numbers.executionFee).toBeGreaterThan(0n);
    }
    expect(close).not.toHaveBeenCalled();
  });

  it.each([
    { row: "Loss of a long", isShort: false, gainLossInput: 3, otherPriceInput: 0 },
    { row: "Gain of a short", isShort: true, gainLossInput: 1, otherPriceInput: 2 },
  ])("never sends one TP/SL alone while the $row has no price TRD-445", async (testCase) => {
    boundary.send.mockResolvedValue({ sentEntries: [], wait: vi.fn() });
    const { view, showOther } = open({ evmFee: "ready" });
    if (testCase.isShort) showOther();
    const type = (input: number, value: string) =>
      fireEvent.change(view.getAllByRole("textbox")[input], { target: { value } });
    const submit = () => act(async () => void fireEvent.submit(view.container.querySelector("form")!));

    type(testCase.otherPriceInput, "2200");
    type(testCase.gainLossInput, "5000");
    await submit();
    expect(boundary.send).not.toHaveBeenCalled();
    type(testCase.gainLossInput, "5");
    type(testCase.gainLossInput, "");
    await submit();
    expect(boundary.send.mock.calls[0][0].orderBatch.evmTxnParams?.createOrderParams).toHaveLength(1);
  });

  it("signs the typed size when only the Keep leverage withdrawal would leave less than $1 TRD-445", async () => {
    boundary.send.mockResolvedValue({ sentEntries: [], wait: vi.fn() });
    const marketInfo = createMockMarketInfo();
    const position = createMockPositionInfo({
      account: MOCK_ACCOUNT,
      marketInfo,
      sizeInUsd: 230n * 10n ** 30n,
      sizeInTokens: 115n * 10n ** 15n,
      collateralUsd: 25n * 10n ** 29n,
    });
    const { view } = open({ evmFee: "ready", positionOverride: { ...position, marketInfo } });
    const type = (input: number, value: string) =>
      fireEvent.change(view.getAllByRole("textbox")[input], { target: { value } });

    type(0, "");
    fireEvent.click(view.getByText("Edit TP/SL size").nextElementSibling!.firstElementChild!);
    type(4, "160");
    // a 20% loss is $0.5 on the closed 0.08 ETH
    for (const [input, value, triggerPrice] of [
      [3, "2", 199_938n],
      [3, "20", 199_375n],
      [2, "1998", 199_800n],
    ] as const) {
      type(input, value);
      boundary.send.mockClear();
      await act(async () => void fireEvent.submit(view.container.querySelector("form")!));
      const [order] = boundary.send.mock.calls[0][0].orderBatch.evmTxnParams!.createOrderParams;
      expect(order.orderPayload.numbers).toMatchObject({
        sizeDeltaUsd: 160n * 10n ** 30n,
        triggerPrice: triggerPrice * 10n ** 10n,
      });
    }
  });

  it.each([true, false])(
    "cached full-close orders use the modal market, not another market's error (affected: %s)",
    async (affected) => {
      const [{ GMSOL_MARKETS }, { GmsolMarketsUnavailableError }] = await Promise.all([
        import("config/gmsol/markets"),
        import("domain/gmsol/markets/gmsolMarketsUnavailable"),
      ]);
      const { position } = solana;
      const unavailableMarket = affected
        ? position.marketAddress
        : GMSOL_MARKETS.find((item) => item.marketTokenAddress !== position.marketAddress)!.marketTokenAddress;
      const error = new GmsolMarketsUnavailableError("coverage", [unavailableMarket]);
      boundary.triggerOrdersError.mockImplementation((marketAddress) =>
        error.marketAddresses.includes(marketAddress) ? "Unable to load trading data" : undefined
      );
      boundary.send.mockRejectedValue(new Error("Rejected by user"));
      const { view, close } = open({ existing: "edit TP", ordersError: error });
      const button = view.getByRole("button", { name: affected ? "Unable to load trading data" : /^TP\/SL:/ });
      expect(button.hasAttribute("disabled")).toBe(affected);
      await act(async () => {
        fireEvent.submit(button.closest("form")!);
      });
      expect(boundary.triggerOrdersError).toHaveBeenCalledWith(position.marketAddress);
      expect(boundary.send).toHaveBeenCalledTimes(affected ? 0 : 1);
      if (!affected) expect(boundary.send.mock.calls[0][0].orderBatch.updateOrderParams[0].orderKey).toBe(oldKey);
      expect(close).not.toHaveBeenCalled();
    }
  );

  it("does not submit if the selected market's snapshot fails after the button was clicked", async () => {
    const quote = Promise.withResolvers<undefined>();
    boundary.quote = quote.promise;
    const { view, close } = open({ existing: "replace TP" });
    fireEvent.click(view.getByRole("button", { name: /^TP\/SL:/ }));
    boundary.triggerOrdersError.mockReturnValue("Unable to load trading data");
    await act(async () => {
      quote.resolve(undefined);
    });
    expect(boundary.send).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  });

  it("keeps check-only reconciliation available on a failed order snapshot", async () => {
    boundary.triggerOrdersError.mockReturnValue("Unable to load trading data");
    const check = vi.fn().mockResolvedValue(false);
    boundary.pending = { check, isChecking: false };
    const { view } = open({ existing: "edit TP", ordersError: new Error("Order source unavailable") });
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "Check transaction status" }));
    });
    expect(check).toHaveBeenCalledWith(
      expect.objectContaining({
        origin: OrderTxnOrigin.Triggers,
        target: { positionKey: solana.position.key, orderKey: undefined },
      })
    );
    expect(boundary.send).not.toHaveBeenCalled();
  });

  it.each([
    { label: "the form it was sent from", onlySl: false, editedTp: undefined, shouldClearTp: true },
    // The TP was the batch's first create; a form with only SL now has the SL at that entry index.
    { label: "a form that now holds only the SL", onlySl: true, editedTp: undefined, shouldClearTp: true },
    { label: "a form where the user typed a new TP price TRD-448", onlySl: false, editedTp: "130", shouldClearTp: false },
    {
      label: "a reopened form with an equivalent decimal TP price TRD-448",
      onlySl: false,
      editedTp: "125.0",
      shouldClearTp: true,
    },
    { label: "a reloaded page or second tab TRD-448", onlySl: false, editedTp: undefined, shouldClearTp: true },
  ])(
    "keeps the modal open with SL filled in when a check confirms only the TP, from $label TRD-412",
    async ({ onlySl, editedTp, shouldClearTp }) => {
      const signedTpPrice = parseValue(tpPriceInput, USD_DECIMALS)!;
      const check = vi.fn().mockImplementation(async ({ onPartialConfirm }) => {
        onPartialConfirm?.([{ orderType: OrderType.LimitDecrease, triggerPrice: signedTpPrice }]);
        return false;
      });
      boundary.pending = { check, isChecking: false };
      const { view, close, success } = open({ onlySl });
      if (editedTp) {
        fireEvent.change(view.getByDisplayValue(tpPriceInput), { target: { value: editedTp } });
      }
      await act(async () => {
        fireEvent.click(view.getByRole("button", { name: "Check transaction status" }));
      });
      expect(close).not.toHaveBeenCalled();
      expect(success).not.toHaveBeenCalled();
      if (!shouldClearTp && editedTp) {
        expect(view.getByDisplayValue(editedTp)).toBeTruthy();
      } else {
        expect(view.queryByDisplayValue(editedTp ?? tpPriceInput)).toBeNull();
      }
      expect(view.getByDisplayValue(slPriceInput)).toBeTruthy();
    }
  );

  it("does not clear a chart-prefilled TP price that differs from the pending confirmed TP TRD-448", async () => {
    const check = vi.fn().mockImplementation(async ({ onPartialConfirm }) => {
      onPartialConfirm?.([{ orderType: OrderType.LimitDecrease, triggerPrice: parseValue("120", USD_DECIMALS)! }]);
      return false;
    });
    boundary.pending = { check, isChecking: false };
    const { view, close, success } = open();
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "Check transaction status" }));
    });
    expect(close).not.toHaveBeenCalled();
    expect(success).not.toHaveBeenCalled();
    expect(view.getByDisplayValue(tpPriceInput)).toBeTruthy();
    expect(view.getByDisplayValue(slPriceInput)).toBeTruthy();
  });

  it("offers a network switch instead of a GMX Account TP/SL from another network while trading is paused TRD-256", async () => {
    boundary.switchNetwork.mockResolvedValue(undefined);
    const { view } = open({ evmFee: "ready", isPausedOnSourceChain: true });
    const button = view.getByRole("button", { name: "Switch to Arbitrum" });
    expect(button.hasAttribute("disabled")).toBe(false);
    expect(view.container.textContent).toContain("paused notice");
    await act(async () => {
      fireEvent.click(button);
    });
    expect(boundary.switchNetwork).toHaveBeenCalledWith(ARBITRUM, true, { fallbackToAppSelectionOnError: true });
    expect(boundary.send).not.toHaveBeenCalled();
  });

  it("sends a GMX Account position's TP/SL from the wallet on Arbitrum while trading is paused TRD-256", async () => {
    boundary.expressOrdersEnabled = true;
    boundary.send.mockRejectedValue(new Error("Rejected by user"));
    const { view } = open({ evmFee: "ready", isPausedGmxAccountPosition: true });
    expect(view.container.textContent).toContain("so this TP/SL is sent from your wallet");
    const button = await view.findByRole("button", { name: /^TP\/SL:/ });
    await act(async () => {
      fireEvent.click(button);
    });
    expect(boundary.send).toHaveBeenCalledTimes(1);
    expect(boundary.send.mock.calls[0][0].isGmxAccount).toBe(false);
  });

  it("asks for ETH when a paused GMX Account position's TP/SL can't pay the keeper fee plus the gas TRD-256", async () => {
    boundary.expressOrdersEnabled = true;
    // the wallet covers the keeper fee (the case above sends), but not the transaction gas on top
    boundary.walletTxnCost.mockResolvedValue({ gasCost: NATIVE_ETH_TOKEN.walletBalance });
    const { view } = open({ evmFee: "ready", isPausedGmxAccountPosition: true });
    const button = await view.findByRole("button", { name: "Insufficient ETH in wallet" });
    expect(button.hasAttribute("disabled")).toBe(true);
    fireEvent.submit(button.closest("form")!);
    expect(boundary.send).not.toHaveBeenCalled();
  });

  it("does not duplicate an existing order while the account snapshot is syncing", () => {
    const { view } = open({ existing: "replace TP", syncing: true });
    const button = view.getByRole("button", { name: "Loading..." });
    expect(button.hasAttribute("disabled")).toBe(true);
    fireEvent.submit(button.closest("form")!);
    expect(boundary.send).not.toHaveBeenCalled();
  });
});

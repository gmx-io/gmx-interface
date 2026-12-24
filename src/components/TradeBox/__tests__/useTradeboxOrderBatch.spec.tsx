import { i18n } from "@lingui/core";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ARBITRUM, SOLANA_NETWORK_ID } from "config/chains";
import {
  selectTradeboxDraftError,
  selectTradeboxPrimaryOrder,
} from "context/SyntheticsStateContext/selectors/transactionsSelectors/tradeBoxOrdersSelectors";
import type { SyntheticsState } from "context/SyntheticsStateContext/SyntheticsStateContextProvider";
import { OrderTxnOrigin, type OrderBatch } from "domain/synthetics/orders/orderBatch";
import type { SidecarOrderEntry } from "domain/synthetics/sidecarOrders/types";
import { createMockMarketInfo } from "domain/testUtils/mockMarketInfo";
import { createMockPositionInfo } from "domain/testUtils/mockPositionInfo";
import { createMockSyntheticsState, MOCK_ACCOUNT } from "domain/testUtils/mockSyntheticsState";
import { ETH_TOKEN, USDC_TOKEN } from "domain/testUtils/mockTokens";
import { MaxUint256 } from "lib/numbers";
import { NATIVE_TOKEN_ADDRESS } from "sdk/configs/tokens";
import { OrderType } from "sdk/utils/orders/types";
import { getPositionKey } from "sdk/utils/positions";
import { TradeMode, type DecreasePositionAmounts, type IncreasePositionAmounts } from "sdk/utils/trade/types";

import { getTradeboxOrderError } from "../hooks/getTradeboxOrderError";
import { useTradeboxOrderBatch } from "../hooks/useTradeboxOrderBatch";

const inputs = vi.hoisted(() => ({
  state: undefined as unknown as SyntheticsState,
  networkId: 42161,
  entries: [] as SidecarOrderEntry[],
  groupError: false,
  feeLoaded: true,
  amounts: undefined as unknown as DecreasePositionAmounts,
  increase: undefined as unknown as IncreasePositionAmounts,
}));

vi.mock("lib/chains", () => ({ useChainId: () => ({ chainId: 42161, networkId: inputs.networkId }) }));
vi.mock("context/SyntheticsStateContext/utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("context/SyntheticsStateContext/utils")>()),
  useSelector: (selector: (state: SyntheticsState) => unknown) => selector(inputs.state),
}));
vi.mock("context/SyntheticsStateContext/selectors/tradeboxSelectors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("context/SyntheticsStateContext/selectors/tradeboxSelectors")>()),
  selectTradeboxExecutionFee: () => (inputs.feeLoaded ? { feeTokenAmount: 1n, gasLimit: 1n } : undefined),
  selectTradeboxIncreasePositionAmounts: () => inputs.increase,
  selectTradeboxDecreasePositionAmounts: () => inputs.amounts,
}));
vi.mock("domain/synthetics/trade/useMaxAutoCancelOrdersState", () => ({
  useMaxAutoCancelOrdersState: () => ({ autoCancelOrdersLimit: 2 }),
}));
vi.mock("../hooks/useTradeboxSidecarFee", () => ({
  useTradeboxSidecarFee: () => () => ({ amount: 1n, gasLimit: 1n }),
}));

beforeAll(async () => {
  solanaFixture = await loadSolanaFixture();
  i18n.load("en", {});
  i18n.activate("en");
});

afterEach(cleanup);

const usd = 10n ** 30n;
const dogeMint = "DogeJP1vR955QsXWKT1vw5gJsyiTthqPEtJZj8enDWxF";
const solanaCollateral = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const owner = "9XUH3oy5kjA4UjFeB7RM6bGJCWeWN6GPYAKVmrKRVaYz";
let solanaFixture: Awaited<ReturnType<typeof loadSolanaFixture>>;

async function loadSolanaFixture() {
  // Only the Solana fixture loads protocol registries; the shared hook has no startup dependency on them.
  const [{ GMSOL_MARKETS }, { GMSOL_TOKENS, GMSOL_NATIVE_TOKEN }] = await Promise.all([
    import("config/gmsol/markets"),
    import("config/gmsol/tokens"),
  ]);
  return {
    nativeToken: { ...ETH_TOKEN, ...GMSOL_NATIVE_TOKEN },
    registeredMarket: GMSOL_MARKETS.find(
      (m) => m.indexTokenAddress === dogeMint && m.shortTokenAddress === solanaCollateral
    )!,
    indexToken: { ...ETH_TOKEN, ...GMSOL_TOKENS.find((token) => token.address === dogeMint)! },
    collateralToken: { ...USDC_TOKEN, ...GMSOL_TOKENS.find((token) => token.address === solanaCollateral)! },
  };
}

function setMarket(isSolana: boolean, tradeMode = TradeMode.Market) {
  const { registeredMarket, indexToken, collateralToken } = solanaFixture;
  inputs.entries = [];
  inputs.groupError = false;
  inputs.feeLoaded = true;
  inputs.networkId = isSolana ? SOLANA_NETWORK_ID : ARBITRUM;
  inputs.state = createMockSyntheticsState({
    tradeMode,
    twapNumberOfParts: 4,
    twapDuration: { hours: 1, minutes: 0 },
    account: isSolana ? owner : "0x1234567890123456789012345678901234567890",
    fromTokenAddress: isSolana ? solanaCollateral : USDC_TOKEN.address,
    tokensData: isSolana
      ? {
          [solanaCollateral]: collateralToken,
          [dogeMint]: indexToken,
          [NATIVE_TOKEN_ADDRESS]: solanaFixture.nativeToken,
        }
      : undefined,
    marketInfo: isSolana
      ? createMockMarketInfo(indexToken, { ...registeredMarket, tradeMath: "gmsol", shortToken: collateralToken })
      : createMockMarketInfo(),
    collateralAddress: isSolana ? solanaCollateral : USDC_TOKEN.address,
    toTokenAddress: isSolana ? dogeMint : ETH_TOKEN.address,
  });
  inputs.amounts = {
    sizeDeltaUsd: 100n * usd,
    sizeDeltaInTokens: 10n ** 18n,
    collateralDeltaAmount: 0n,
    triggerPrice: 2100n * usd,
    acceptablePrice: 2100n * usd,
    triggerOrderType: OrderType.LimitDecrease,
    decreaseSwapType: 0,
  } as DecreasePositionAmounts;
  inputs.increase = {
    sizeDeltaUsd: 100n * usd,
    sizeDeltaInTokens: 10n ** 18n,
    initialCollateralAmount: 10_000_000n,
    collateralDeltaAmount: 10_000_000n,
    limitOrderType: tradeMode === TradeMode.Limit ? OrderType.LimitIncrease : undefined,
    triggerPrice: tradeMode === TradeMode.Limit ? 2001n * usd : undefined,
    acceptablePrice: 2000n * usd,
    swapStrategy: { type: "noSwap" },
  } as IncreasePositionAmounts;
}

function entry(txnType: "create" | "update" | "cancel", orderType = OrderType.LimitDecrease): SidecarOrderEntry {
  return {
    txnType,
    decreaseAmounts: { ...inputs.amounts, triggerOrderType: orderType },
    price: { input: "2100", value: 2100n * usd, error: null },
    sizeUsd: { input: "100", value: 100n * usd, error: null },
    percentage: { input: "100", value: 10000n, error: null },
    order:
      txnType === "create"
        ? null
        : {
            key: `0x${"1".repeat(64)}`,
            orderType,
            sizeDeltaUsd: 100n * usd,
            autoCancel: true,
            decreasePositionSwapType: 0,
          },
  } as SidecarOrderEntry;
}

let batch: OrderBatch | undefined;
function Probe() {
  batch = useTradeboxOrderBatch({
    entries: inputs.entries,
    isEnabled: true,
    hasError: inputs.groupError,
    exceedsPosition: inputs.groupError,
  });
  return null;
}

describe("TradeBox raw and encoded order batches", () => {
  it("encodes a new 100% stop loss as a full-position close TRD-306", () => {
    setMarket(false);
    const stop = entry("create", OrderType.StopLossDecrease);
    stop.percentage.value = 100n;
    inputs.entries = [stop];
    render(<Probe />);
    expect(batch?.evmTxnParams?.createOrderParams[1].orderPayload.numbers.sizeDeltaUsd).toBe(MaxUint256);
  });

  it("signs the stored $2500 stop when the preview is capped at $2300 TRD-306", () => {
    setMarket(false);
    const stop = entry("update", OrderType.StopLossDecrease);
    stop.order!.sizeDeltaUsd = 2500n * usd;
    stop.decreaseAmounts!.sizeDeltaUsd = 2300n * usd;
    stop.percentage.value = 100n;
    inputs.entries = [stop];
    render(<Probe />);
    expect(batch?.evmTxnParams?.updateOrderParams[0].updatePayload.sizeDeltaUsd).toBe(2500n * usd);
  });

  it("preserves EVM create/update/cancel payloads and never runs EVM token encoding for gmsol mints TRD-70", () => {
    setMarket(false);
    inputs.entries = [entry("create"), entry("create", OrderType.StopLossDecrease), entry("update"), entry("cancel")];
    const { rerender } = render(<Probe />);
    expect(batch?.evmTxnParams?.createOrderParams.map((payload) => payload.orderPayload.orderType)).toEqual([
      OrderType.MarketIncrease,
      OrderType.LimitDecrease,
      OrderType.StopLossDecrease,
    ]);
    expect(batch?.evmTxnParams?.updateOrderParams[0].updatePayload.sizeDeltaUsd).toBe(100n * usd);
    expect(batch?.evmTxnParams?.cancelOrderParams).toEqual([
      { orderKey: `0x${"1".repeat(64)}`, orderType: OrderType.LimitDecrease },
    ]);
    expect(batch?.createOrderParams).toEqual(batch?.evmTxnParams?.createOrderParams.map(({ params }) => params));

    setMarket(true);
    inputs.entries = [entry("create"), entry("create", OrderType.StopLossDecrease)];
    rerender(<Probe />);
    expect(batch).toMatchObject({
      origin: OrderTxnOrigin.Tradebox,
      target: {
        positionKey: getPositionKey(owner, solanaFixture.registeredMarket.marketTokenAddress, solanaCollateral, true),
        orderKey: undefined,
      },
      evmTxnParams: undefined,
    });
    expect(batch?.createOrderParams.map(({ orderType }) => orderType)).toEqual([
      OrderType.MarketIncrease,
      OrderType.LimitDecrease,
      OrderType.StopLossDecrease,
    ]);
    expect(batch?.createOrderParams.slice(1)).toEqual([
      expect.objectContaining({ sizeDeltaUsd: 100n * usd, receiver: owner, autoCancel: false, executionFeeAmount: 0n }),
      expect.objectContaining({ sizeDeltaUsd: 100n * usd, receiver: owner, autoCancel: false, executionFeeAmount: 0n }),
    ]);

    setMarket(false);
    inputs.entries = [entry("create")];
    rerender(<Probe />);
    expect(batch?.evmTxnParams?.createOrderParams[1].orderPayload.addresses.initialCollateralToken).toBe(
      USDC_TOKEN.address
    );
    expect(batch?.evmTxnParams?.createOrderParams[1].orderPayload.numbers.triggerPrice).toBe(2100n * 10n ** 12n);
  });

  it("does not require or spend EVM execution fees for a Solana primary; EVM still requires them TRD-70", () => {
    setMarket(false);
    expect(selectTradeboxPrimaryOrder(inputs.state)?.evmPayloads?.[0].params).toMatchObject({
      indexTokenAddress: ETH_TOKEN.address,
    });
    expect(selectTradeboxPrimaryOrder(inputs.state)?.evmPayloads?.[0].orderPayload.numbers.sizeDeltaUsd).toBe(
      100n * usd
    );
    setMarket(false);
    inputs.feeLoaded = false;
    expect(selectTradeboxPrimaryOrder(inputs.state)).toBeUndefined();
    setMarket(true);
    inputs.feeLoaded = false;
    expect(selectTradeboxPrimaryOrder(inputs.state)).toMatchObject({
      params: {
        receiver: owner,
        indexTokenAddress: dogeMint,
        executionFeeAmount: 0n,
        uiFeeReceiver: undefined,
        referralCode: undefined,
      },
      evmPayloads: undefined,
    });
  });

  it("uses the four encoded TWAP parts, not the unsplit form amount, for the neutral EVM entries", () => {
    setMarket(false, TradeMode.Twap);
    render(<Probe />);
    const encoded = batch?.evmTxnParams?.createOrderParams;
    expect(encoded).toHaveLength(4);
    expect(batch?.createOrderParams).toEqual(encoded?.map(({ params }) => params));
    for (const { orderPayload } of encoded!) {
      expect(orderPayload.orderType).toBe(OrderType.LimitIncrease);
      expect(orderPayload.numbers.sizeDeltaUsd).toBe(25n * usd);
      expect(orderPayload.dataList).not.toHaveLength(0);
    }
  });

  it.each([
    [TradeMode.Market, OrderType.LimitIncrease],
    [TradeMode.Limit, undefined],
    [TradeMode.StopMarket, OrderType.LimitIncrease],
    [TradeMode.Twap, undefined],
  ] as const)("does not reinterpret mismatched Solana %s amounts as a fresh market increase", (mode, orderType) => {
    setMarket(true, mode);
    inputs.increase = { ...inputs.increase, limitOrderType: orderType, triggerPrice: undefined };
    expect(selectTradeboxDraftError(inputs.state)).toBe("This order type is not supported on Solana");
    render(<Probe />);
    expect(batch).toBeUndefined();
  });

  it("refuses a different collateral mint when the quote falls back to no swap", () => {
    setMarket(true);
    inputs.state.tradebox.fromTokenAddress = NATIVE_TOKEN_ADDRESS;
    expect(selectTradeboxDraftError(inputs.state)).toBe("No swap path found");
    expect(selectTradeboxPrimaryOrder(inputs.state)).toBeUndefined();
  });

  it.each([
    { mode: TradeMode.Market, swapPath: ["BvC73rarCMrhEnk3JmqaLntpnrwfUCR5eTrf7HQu6ieg"], amountOut: 5_500_000n },
    { mode: TradeMode.Limit, swapPath: ["BvC73rarCMrhEnk3JmqaLntpnrwfUCR5eTrf7HQu6ieg"], amountOut: 5_500_000n },
    { mode: TradeMode.Market, swapPath: [], amountOut: 5_500_000n },
    { mode: TradeMode.Market, swapPath: ["BvC73rarCMrhEnk3JmqaLntpnrwfUCR5eTrf7HQu6ieg"], amountOut: 0n },
  ])(
    "builds Solana $mode orders only with a usable collateral swap quote ($swapPath, $amountOut)",
    ({ mode, swapPath, amountOut }) => {
      setMarket(true, mode);
      inputs.state.tradebox.fromTokenAddress = NATIVE_TOKEN_ADDRESS;
      inputs.increase = {
        ...inputs.increase,
        swapStrategy: {
          ...inputs.increase.swapStrategy,
          type: "internalSwap",
          externalSwapQuote: undefined,
          amountOut,
          swapPathStats: {
            swapPath,
            swapSteps: [],
            tokenInAddress: NATIVE_TOKEN_ADDRESS,
            tokenOutAddress: solanaCollateral,
            totalSwapPriceImpactDeltaUsd: 0n,
            totalSwapFeeUsd: 0n,
            totalFeesDeltaUsd: 0n,
            usdOut: 10n * usd,
            amountOut,
          },
        },
      };
      render(<Probe />);
      if (swapPath.length === 0 || amountOut === 0n) {
        expect(selectTradeboxDraftError(inputs.state)).toBe("No swap path found");
        expect(batch).toBeUndefined();
        return;
      }
      expect(selectTradeboxDraftError(inputs.state)).toBeUndefined();
      expect(batch?.createOrderParams).toMatchObject([
        {
          orderType: mode === TradeMode.Market ? OrderType.MarketIncrease : OrderType.LimitIncrease,
          payTokenAddress: NATIVE_TOKEN_ADDRESS,
          payTokenAmount: 10_000_000n,
          collateralTokenAddress: solanaCollateral,
          minCollateralOutput: mode === TradeMode.Market ? (amountOut * 99n) / 100n : undefined,
          swapPath,
        },
      ]);
    }
  );

  it.each([undefined, "another-owner", owner])(
    "builds a standalone Solana trigger only for its owner (%s)",
    (positionOwner) => {
      setMarket(true, TradeMode.Trigger);
      if (positionOwner !== undefined) {
        const { registeredMarket, indexToken, collateralToken } = solanaFixture;
        const key = getPositionKey(owner, registeredMarket.marketTokenAddress, solanaCollateral, true);
        const marketInfo = inputs.state.tradebox.marketInfo!;
        inputs.state.globals.positionsInfo.positionsInfoData = {
          [key]: {
            ...createMockPositionInfo({ account: MOCK_ACCOUNT }),
            key,
            account: positionOwner,
            marketAddress: marketInfo.marketTokenAddress,
            marketInfo,
            indexToken,
            collateralTokenAddress: collateralToken.address,
            collateralToken,
          },
        };
      }
      // Hidden increase-sidecar edits, including errors, must neither veto nor join a standalone trigger.
      inputs.entries = [entry("update")];
      inputs.groupError = true;
      render(<Probe />);
      if (positionOwner !== owner) {
        expect(selectTradeboxDraftError(inputs.state)).toBe("Select a position");
        expect(batch).toBeUndefined();
      } else {
        expect(batch?.createOrderParams).toEqual([
          expect.objectContaining({
            receiver: owner,
            orderType: OrderType.LimitDecrease,
            autoCancel: false,
            executionFeeAmount: 0n,
          }),
        ]);
        expect(batch?.updateOrderParams).toEqual([]);
        expect(batch?.evmTxnParams).toBeUndefined();
      }
    }
  );

  it("shows a prerequisite before a field error, but a field or draft error before a fee/plan refusal", () => {
    const tradeError = { buttonErrorMessage: "Enter an amount" };
    const batchError = { buttonErrorMessage: "Not enough SOL" };
    const draftError = "Review your TP/SL orders";
    expect(
      getTradeboxOrderError({
        batchError: { buttonErrorMessage: "Loading...", phase: "prerequisite" },
        tradeError,
        draftError,
      }).buttonErrorMessage
    ).toBe("Loading...");
    expect(getTradeboxOrderError({ batchError, tradeError, draftError })).toBe(tradeError);
    expect(getTradeboxOrderError({ batchError, tradeError: {}, draftError }).buttonErrorMessage).toBe(draftError);
    expect(getTradeboxOrderError({ batchError, tradeError: {}, draftError: undefined })).toBe(batchError);
  });

  it.each(["update", "cancel", "field error", "error only", "group error", "missing amounts"] as const)(
    "never sends the primary alone when its Solana sidecar has %s",
    (problem) => {
      setMarket(true);
      const requested = entry(problem === "update" || problem === "cancel" ? problem : "create");
      if (problem === "field error") requested.price.error = "invalid";
      if (problem === "error only") requested.price = { input: "", value: null, error: "invalid" };
      if (problem === "group error") inputs.groupError = true;
      if (problem === "missing amounts") requested.decreaseAmounts = undefined;
      inputs.entries = [requested];
      render(<Probe />);
      expect(batch).toBeUndefined();
    }
  );

  it("ignores cleared rows and uses the form's actual limit price for a limit increase", () => {
    setMarket(true);
    const cleared = entry("create");
    cleared.price.value = null;
    inputs.entries = [cleared];
    const { rerender } = render(<Probe />);
    expect(batch?.createOrderParams).toHaveLength(1);
    setMarket(true, TradeMode.Limit);
    inputs.entries = [entry("create")];
    rerender(<Probe />);
    expect(batch?.createOrderParams).toEqual([
      expect.objectContaining({ orderType: OrderType.LimitIncrease, triggerPrice: 2001n * usd }),
    ]);
  });
});

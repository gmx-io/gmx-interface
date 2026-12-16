import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { useMemo } from "react";
import { MemoryRouter } from "react-router-dom";
import { zeroHash } from "viem";
import { afterEach, expect, it, onTestFinished, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import { selectTradeboxSelectedPositionKey } from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import { StateCtx } from "context/SyntheticsStateContext/utils";
import type { ExpressTxnParams } from "domain/synthetics/express";
import { OrderBatchEntryList, OrderTxnOrigin } from "domain/synthetics/orders/orderBatch";
import type { OrderTxnResult, OrderTxnSender } from "domain/synthetics/orders/orderTxnSender";
import { useIsCurrentOrderTxnTarget } from "domain/synthetics/orders/useOrderTxnSender";
import { useTradeboxSubmission } from "domain/synthetics/trade/useTradeboxSubmission";
import { MOCK_GAS_LIMITS, MOCK_GAS_PRICE } from "domain/testUtils/mockChainData";
import { createMockMarketInfo } from "domain/testUtils/mockMarketInfo";
import { createMockSubaccount } from "domain/testUtils/mockSubaccount";
import { createMockSyntheticsState, MOCK_ACCOUNT } from "domain/testUtils/mockSyntheticsState";
import { ETH_TOKEN, NATIVE_ETH_TOKEN, USDC_TOKEN } from "domain/testUtils/mockTokens";
import type * as Chains from "lib/chains";
import type * as MetricUtils from "lib/metrics/utils";
import type * as UserAnalytics from "lib/userAnalytics";
import { OrderType } from "sdk/utils/orders/types";
import { getEmptyExternalCallsPayload } from "sdk/utils/orderTransactions";

import { useIsCurtainOpen } from "../Curtain";
import { useTradeboxTransactions } from "../hooks/useTradeboxTransactions";

// Only the wallet/IO boundary is allowed to complete a dispatch. Nothing is signed, sent or reported.
let estimate: Promise<ExpressTxnParams | undefined> | undefined;
let displayedQuote: ExpressTxnParams | undefined;
vi.mock("lib/chains", async (original) => ({
  ...(await original<typeof Chains>()),
  useChainId: () => ({ networkId: ARBITRUM, chainId: ARBITRUM }),
}));
vi.mock("domain/synthetics/express/useRelayerFeeHandler", () => ({
  useExpressOrdersParams: () => ({ expressParams: displayedQuote, expressParamsPromise: estimate }),
}));
vi.mock("domain/synthetics/orders/estimateWrapOrUnwrapExecutionFee", () => ({
  useWrapOrUnwrapExecutionFee: () => ({}),
}));
vi.mock("domain/referrals", () => ({ useUserReferralCode: () => ({}) }));
vi.mock("context/SettingsContext/SettingsContextProvider", () => ({ useSettings: () => ({}) }));
vi.mock("context/TokenPermitsContext/TokenPermitsContextProvider", () => ({
  useTokenPermitsContext: () => ({ classicTokenPermits: [] }),
}));
vi.mock("domain/synthetics/trade/useMaxAutoCancelOrdersState", () => ({
  useMaxAutoCancelOrdersState: () => ({ autoCancelOrdersLimit: 0 }),
}));
vi.mock("lib/metrics/utils", async (original) => ({
  ...(await original<typeof MetricUtils>()),
  initIncreaseOrderMetricData: () => ({ metricId: "offline", requestId: "offline" }),
  sendOrderSubmittedMetric: vi.fn(),
}));
vi.mock("lib/userAnalytics", async (original) => ({
  ...(await original<typeof UserAnalytics>()),
  userAnalytics: { getInteractionId: vi.fn() },
  sendUserAnalyticsOrderConfirmClickEvent: vi.fn(),
}));

const tokens = [ETH_TOKEN, NATIVE_ETH_TOKEN, USDC_TOKEN];
const base = createMockSyntheticsState({
  account: MOCK_ACCOUNT,
  marketInfo: createMockMarketInfo(),
  tokensData: Object.fromEntries(tokens.map((token) => [token.address, token])),
});
base.globals.gasLimits = MOCK_GAS_LIMITS;
base.globals.gasPrice = MOCK_GAS_PRICE;
base.tradebox.keepLeverage = true;
base.tradebox.tokensAllowance = { isLoading: false, isLoaded: true, tokensAllowanceData: {} };
base.tokenPermitsState = {
  tokenPermits: [],
  accountType: undefined,
  isClassicEnabled: false,
  classicTokenPermits: [],
  getIsPermitAvailable: () => false,
  getPermitUnavailableReason: () => undefined,
  addTokenPermit: vi.fn(),
  removeTokenPermits: vi.fn(),
  disableTokenPermits: vi.fn(),
};

const confirmed: OrderTxnResult = {
  sentEntries: [{ list: OrderBatchEntryList.Create, index: 0 }],
  wait: async () => ({ status: "success", transactionHash: undefined, blockNumber: undefined }),
};
const send = vi.fn<OrderTxnSender["sendOrderTxn"]>();
const makeOrderTxnCallback = vi.fn<OrderTxnSender["makeOrderTxnCallback"]>(() => ({
  network: "evm",
  callback: vi.fn(),
}));
const sender = {
  getIsOrderBatchSendable: (batch) => Boolean(batch?.evmTxnParams?.createOrderParams.length),
  sendOrderTxn: send,
  makeOrderTxnCallback,
} satisfies Pick<OrderTxnSender, "getIsOrderBatchSendable" | "sendOrderTxn" | "makeOrderTxnCallback">;
const sidecars = { isEnabled: false, entries: [], exceedsPosition: false, hasError: false };
let lastSubmit: Promise<boolean>;

function TradeForm() {
  const [open, setOpen] = useIsCurtainOpen();
  const isCurrentTarget = useIsCurrentOrderTxnTarget({
    origin: OrderTxnOrigin.Tradebox,
    target: { positionKey: selectTradeboxSelectedPositionKey(base), orderKey: undefined },
    isOpen: true,
    scopeKey: String(open),
  });
  const { onSubmitTrade } = useTradeboxTransactions({
    sender,
    sidecars,
    isCurrentTarget,
    setPendingTxns: vi.fn(),
    canSwitchGasPaymentToken: false,
  });
  return (
    <>
      <output aria-label="curtain">{open ? "open" : "closed"}</output>
      <button onClick={() => setOpen(!open)}>Toggle curtain</button>
      <button
        onClick={() => {
          lastSubmit = onSubmitTrade();
          void lastSubmit.then((sent) => {
            if (sent && isCurrentTarget()) setOpen(false);
          });
        }}
      >
        Submit
      </button>
    </>
  );
}
function StateOwner() {
  const { stage, submitTradeboxTransaction } = useTradeboxSubmission(ARBITRUM, MOCK_ACCOUNT);
  const state = useMemo(
    () => ({ ...base, tradebox: { ...base.tradebox, stage, submitTradeboxTransaction } }),
    [stage, submitTradeboxTransaction]
  );
  return (
    <StateCtx.Provider value={state}>
      <output aria-label="stage">{stage}</output>
      <TradeForm />
    </StateCtx.Provider>
  );
}
function renderForm() {
  const tree = (key: number) => (
    <MemoryRouter>
      <StateOwner key={key} />
    </MemoryRouter>
  );
  const view = render(tree(0));
  const toggle = () => fireEvent.click(view.getByRole("button", { name: "Toggle curtain" }));
  if (view.getByLabelText("curtain").textContent === "closed") toggle();
  const submit = () => {
    fireEvent.click(view.getByRole("button", { name: "Submit" }));
    return lastSubmit;
  };
  return { view, submit, toggle, remount: () => view.rerender(tree(1)) };
}

function oneClickQuote(): ExpressTxnParams {
  return {
    chainId: ARBITRUM,
    subaccount: createMockSubaccount(),
    gasLimit: 1n,
    l1GasLimit: 0n,
    gasPrice: 1n,
    executionFeeAmount: 1n,
    classicExecutionFeeAmount: 1n,
    executionGasLimit: 1n,
    estimationMethod: "estimateGas",
    gasPaymentParams: {
      gasPaymentToken: ETH_TOKEN,
      relayFeeToken: ETH_TOKEN,
      gasPaymentTokenAddress: ETH_TOKEN.address,
      relayerFeeTokenAddress: ETH_TOKEN.address,
      gasPaymentTokenAmount: 1n,
      gasPaymentTokenAsCollateralAmount: 0n,
      relayerFeeAmount: 1n,
      totalRelayerFeeTokenAmount: 1n,
    },
    relayParamsPayload: {
      oracleParams: { tokens: [], providers: [], data: [] },
      tokenPermits: [],
      externalCalls: getEmptyExternalCallsPayload(),
      fee: { feeToken: ETH_TOKEN.address, feeAmount: 1n, feeSwapPath: [] },
      desChainId: BigInt(ARBITRUM),
      userNonce: 0n,
      eip6492SignatureWrapperHash: zeroHash,
    },
    gasPaymentValidations: {
      isGasPaymentTokenBalanceLoaded: true,
      isOutGasTokenBalance: false,
      needGasPaymentTokenApproval: false,
      isValid: true,
    },
    subaccountValidations: undefined,
    isGmxAccount: false,
  };
}

afterEach(() => {
  cleanup();
  send.mockReset();
  estimate = undefined;
  displayedQuote = undefined;
  vi.useRealTimers();
});

it("keeps an EVM increase locked across a curtain reopen while estimating, and a form/provider remount while sending", async () => {
  const quote = Promise.withResolvers<ExpressTxnParams | undefined>();
  const wallet = Promise.withResolvers<OrderTxnResult>();
  estimate = quote.promise;
  send.mockReturnValueOnce(wallet.promise).mockResolvedValue(confirmed);
  const { view, submit, toggle, remount } = renderForm();
  const first = submit();
  toggle();
  toggle();
  expect(view.getByLabelText("stage").textContent).toBe("processing");
  const secondWhileEstimating = submit();
  expect(send).not.toHaveBeenCalled();
  await act(async () => {
    quote.resolve(undefined);
    await quote.promise;
  });
  expect(send.mock.calls.map(([p]) => p.orderBatch.evmTxnParams?.createOrderParams[0].orderPayload.orderType)).toEqual([
    OrderType.MarketIncrease,
  ]);
  await expect(secondWhileEstimating).resolves.toBe(false);
  remount();
  expect(view.getByLabelText("stage").textContent).toBe("processing");
  await expect(submit()).resolves.toBe(false);
  await act(async () => {
    wallet.resolve(confirmed);
    expect(await first).toBe(true);
  });
  expect(send).toHaveBeenCalledOnce();
  expect(view.getByLabelText("curtain").textContent).toBe("open");
  expect(view.getByLabelText("stage").textContent).toBe("trade");
  await act(async () => {
    expect(await submit()).toBe(true);
  });
  expect(send).toHaveBeenCalledTimes(2);
  expect(view.getByLabelText("curtain").textContent).toBe("closed");
});

it.each(["wallet-first", "timer-first"])(
  "holds one-click submission until both confirmation and 2,000 ms: %s",
  async (ordering) => {
    vi.useFakeTimers();
    const wallet = Promise.withResolvers<OrderTxnResult>();
    const finalQuote = oneClickQuote();
    // The estimate can select a subaccount after the button was pressed.
    displayedQuote = ordering === "timer-first" ? finalQuote : undefined;
    estimate = Promise.resolve(finalQuote);
    send.mockReturnValue(wallet.promise);
    const { view, submit, toggle } = renderForm();
    const first = submit();
    await act(async () => {
      await estimate;
    });
    expect(send.mock.calls[0][0].expressParams?.subaccount?.address).toBe(finalQuote.subaccount?.address);
    expect(makeOrderTxnCallback).toHaveBeenLastCalledWith(expect.objectContaining({ canFallBackToClassic: true }));
    toggle();
    toggle();
    if (ordering === "wallet-first") wallet.resolve(confirmed);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ordering === "wallet-first" ? 1999 : 2000);
    });
    await expect(submit()).resolves.toBe(false);
    expect(view.getByLabelText("stage").textContent).toBe("processing");
    await act(async () => {
      if (ordering === "wallet-first") await vi.advanceTimersByTimeAsync(1);
      else wallet.resolve(confirmed);
      expect(await first).toBe(true);
    });
    expect(send).toHaveBeenCalledOnce();
    expect(view.getByLabelText("stage").textContent).toBe("trade");
    expect(view.getByLabelText("curtain").textContent).toBe("open");
  }
);

it("tells the failed-send toast that the native token can't stand in for a fee moved to the pay token TRD-323", async () => {
  // the fee token picked in settings is WETH; the estimate moved the fee to the USDC being paid
  const savedGasPaymentTokenAddress = base.settings.gasPaymentTokenAddress;
  base.settings.gasPaymentTokenAddress = ETH_TOKEN.address;
  onTestFinished(() => {
    base.settings.gasPaymentTokenAddress = savedGasPaymentTokenAddress;
  });
  const quote = oneClickQuote();
  estimate = Promise.resolve({
    ...quote,
    gasPaymentParams: {
      ...quote.gasPaymentParams,
      gasPaymentToken: USDC_TOKEN,
      gasPaymentTokenAddress: USDC_TOKEN.address,
    },
  });
  send.mockResolvedValue(confirmed);
  const { submit } = renderForm();
  await act(async () => {
    await submit();
  });

  expect(makeOrderTxnCallback).toHaveBeenLastCalledWith(expect.objectContaining({ canFallBackToClassic: false }));
});

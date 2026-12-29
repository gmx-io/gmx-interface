import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { zeroAddress } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PendingTransaction } from "context/PendingTxnsContext/PendingTxnsContext";
import { markOrderChangeRequestConfirmed } from "domain/synthetics/orderChanges/orderChangeRequestToasts";
import type { DecreasePositionAmounts } from "domain/synthetics/trade";
import { createMockPositionInfo } from "domain/testUtils/mockPositionInfo";
import { TokenPermitsCheckError } from "domain/tokens/checkTokenPermits";
import type { PendingTpSlOrderBatch } from "domain/tpsl/types";
import { helperToast } from "lib/helperToast";
import { sendTokenPermitMetric } from "lib/metrics/tokenPermitMetrics";
import { expandDecimals } from "lib/numbers";
import { TxnEventBuilder } from "lib/transactions";
import { OrderType } from "sdk/utils/orders/types";
import { buildUpdateOrderPayload } from "sdk/utils/orderTransactions";
import type { SignedTokenPermit } from "sdk/utils/tokens/types";

import { buildTriggerOrdersBatch } from "../positionOrderBatches";
import type { BatchOrderTxnCtx, WalletTxnCostEstimate } from "../sendBatchOrderTxn";
import { type CallbackUiCtx, useOrderTxnCallbacks } from "../useOrderTxnCallbacks";

const state = vi.hoisted(() => ({
  batches: [] as PendingTpSlOrderBatch[],
  pendingTxns: [] as PendingTransaction[],
  srcChainId: undefined as number | undefined,
  nativeWalletBalance: undefined as bigint | undefined,
  classicTxnCost: undefined as WalletTxnCostEstimate | undefined,
  callbackCtx: {} as CallbackUiCtx,
  setPendingOrder: vi.fn(),
  setPendingExpressTxn: vi.fn(),
  updatePendingExpressTxn: vi.fn(),
  errorToast: vi.fn(),
  removeTokenPermits: vi.fn(),
  disableTokenPermits: vi.fn(),
  isPermitSignatureErrorOnSimulation: false,
  isPermitNonceUsed: false as boolean | undefined,
  orderChangeApplyFee: undefined as bigint | undefined,
  ordersInfoData: {} as Record<string, unknown>,
  setPendingOrderUpdate: vi.fn(),
}));

vi.mock("context/SyntheticsEvents", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSyntheticsEvents: () => ({
    orderStatuses: {},
    setPendingTpSlOrderBatches: (update: (batches: PendingTpSlOrderBatch[]) => PendingTpSlOrderBatch[]) => {
      state.batches = update(state.batches);
    },
    setPendingOrder: state.setPendingOrder,
    setPendingOrderUpdate: state.setPendingOrderUpdate,
    setPendingExpressTxn: state.setPendingExpressTxn,
    updatePendingExpressTxn: state.updatePendingExpressTxn,
  }),
}));
vi.mock("context/PendingTxnsContext/PendingTxnsContext", () => ({
  usePendingTxns: () => ({
    setPendingTxns: (update: (txns: PendingTransaction[]) => PendingTransaction[]) => {
      state.pendingTxns = update(state.pendingTxns);
    },
  }),
}));
vi.mock("context/SettingsContext/SettingsContextProvider", () => ({ useSettings: () => ({}) }));
vi.mock("context/SubaccountContext/SubaccountContextProvider", () => ({ useSubaccountContext: () => ({}) }));
vi.mock("context/TokenPermitsContext/TokenPermitsContextProvider", () => ({
  useTokenPermitsContext: () => ({
    removeTokenPermits: state.removeTokenPermits,
    disableTokenPermits: state.disableTokenPermits,
    accountType: "eoa",
  }),
}));
vi.mock("lib/metrics/tokenPermitMetrics", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  sendTokenPermitMetric: vi.fn(),
}));
vi.mock("lib/errors/customErrors", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getIsPermitSignatureErrorOnSimulation: () => state.isPermitSignatureErrorOnSimulation,
}));
vi.mock("domain/tokens/permitUtils", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  validateTokenPermitSignature: async () => ({ isValid: true }),
  getIsTokenPermitNonceUsed: async () => state.isPermitNonceUsed,
}));
vi.mock("context/TokensBalancesContext/TokensBalancesContextProvider", () => ({
  useTokensBalancesUpdates: () => ({ addOptimisticTokensBalancesUpdates: vi.fn() }),
}));
vi.mock("context/SyntheticsStateContext/utils", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSelector: (selector: (s: unknown) => unknown) =>
    selector({
      globals: {
        gasPrice: 1_330_000_000n,
        ordersInfo: { ordersInfoData: state.ordersInfoData },
        tokensDataResult: { tokensData: { [zeroAddress]: { walletBalance: state.nativeWalletBalance } } },
      },
    }),
}));
vi.mock("context/SyntheticsStateContext/selectors/orderChangesSelectors", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  selectOrderChangeApplyFee: () => state.orderChangeApplyFee,
  selectOrderChangeConfig: () => undefined,
}));
vi.mock("lib/chains", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useChainId: () => ({ chainId: 42161, srcChainId: state.srcChainId }),
}));
vi.mock("lib/useBlockNumber", () => ({ useBlockNumber: () => 1n }));
vi.mock("lib/helperToast", () => ({ helperToast: { success: vi.fn(), error: state.errorToast } }));
vi.mock("../sendBatchOrderTxn", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  estimateWalletBatchOrderTxnCost: async () => state.classicTxnCost,
}));
vi.mock("domain/synthetics/subaccount", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getRemainingSubaccountActions: () => 100n,
}));

const position = createMockPositionInfo({ account: "0x1111111111111111111111111111111111111111" });
const batchParams = buildTriggerOrdersBatch({
  position,
  chainId: 42161,
  account: position.account,
  marketAddress: position.marketAddress,
  indexTokenAddress: position.indexToken.address,
  collateralTokenAddress: position.collateralTokenAddress,
  isLong: true,
  isGmxAccount: false,
  isGmxAccountPosition: false,
  isOrdersLoading: false,
  autoCancelOrdersLimit: 2,
  entries: [OrderType.LimitDecrease, OrderType.StopLossDecrease].map((triggerOrderType) => ({
    amounts: {
      isFullClose: false,
      sizeDeltaUsd: expandDecimals(100, 30),
      sizeDeltaInTokens: expandDecimals(1, 18),
      collateralDeltaAmount: 0n,
      triggerPrice: expandDecimals(triggerOrderType === OrderType.LimitDecrease ? 2500 : 1500, 30),
      acceptablePrice: 0n,
      triggerOrderType,
      decreaseSwapType: 0,
    } as DecreasePositionAmounts,
    executionFeeAmount: 1n,
    executionGasLimit: 1n,
  })),
  userReferralCode: undefined,
  orderChangeApplyFee: undefined,
}).orderBatch.evmTxnParams!;

let callback: ReturnType<ReturnType<typeof useOrderTxnCallbacks>["makeOrderTxnCallback"]>;
let keepOtherToasts: boolean | undefined;
function Harness() {
  callback = useOrderTxnCallbacks().makeOrderTxnCallback({
    actionName: "Add TP/SL",
    keepOtherToasts,
    ...state.callbackCtx,
  });
  return null;
}

function events(
  mode: "wallet" | "express" | "one-click" | "gmx-account",
  tokenPermits: SignedTokenPermit[] = [],
  params: BatchOrderTxnCtx["batchParams"] = batchParams
) {
  state.srcChainId = mode === "gmx-account" ? 1 : undefined;
  render(<Harness />);
  return new TxnEventBuilder<BatchOrderTxnCtx>({
    batchId: "batch",
    batchParams: params,
    signer: {} as BatchOrderTxnCtx["signer"],
    walletTokenPermits: mode === "wallet" ? tokenPermits : undefined,
    expressParams:
      mode === "wallet"
        ? undefined
        : ({
            isGmxAccount: mode === "gmx-account",
            gasPaymentParams: {
              gasPaymentTokenAddress: position.collateralTokenAddress,
              gasPaymentTokenAmount: 1n,
              totalRelayerFeeTokenAmount: 1n,
            },
            classicExecutionFeeAmount: 2n,
            gasLimit: 1n,
            relayParamsPayload: { tokenPermits, externalCalls: { externalCallDataList: [] } },
            subaccount: mode === "one-click" ? { signedApproval: {} } : undefined,
          } as unknown as BatchOrderTxnCtx["expressParams"]),
  });
}

beforeEach(() => {
  i18n.load("en", {});
  i18n.activate("en");
  state.batches = [];
  state.pendingTxns = [];
  state.isPermitSignatureErrorOnSimulation = false;
  state.nativeWalletBalance = undefined;
  state.classicTxnCost = undefined;
  state.callbackCtx = {};
  state.orderChangeApplyFee = undefined;
  state.ordersInfoData = {};
  keepOtherToasts = undefined;
  vi.clearAllMocks();
});
afterEach(cleanup);

describe.each(["wallet", "express", "one-click", "gmx-account"] as const)("%s TP/SL creation tracking", (mode) => {
  it("registers every submitted entry and attaches its transaction identity", () => {
    const builder = events(mode);
    callback(builder.Submitted());
    expect(state.batches).toHaveLength(1);
    expect(state.batches[0].orders.map((order) => order.orderType)).toEqual([
      OrderType.LimitDecrease,
      OrderType.StopLossDecrease,
    ]);
    expect(state.setPendingOrder).toHaveBeenCalledTimes(mode === "one-click" ? 1 : 0);
    callback(builder.Sending());
    expect(state.setPendingOrder).toHaveBeenCalledTimes(mode === "wallet" ? 0 : 1);
    callback(
      builder.Sent(
        mode === "wallet" ? { type: "wallet", transactionHash: "tx" } : { type: "relay", relayTaskId: "task" }
      )
    );
    expect(state.batches[0]).toMatchObject(mode === "wallet" ? { transactionHash: "tx" } : { relayTaskId: "task" });
    expect(state.setPendingOrder).toHaveBeenCalledTimes(1);
    if (mode === "wallet") {
      expect(state.pendingTxns).toHaveLength(1);
      expect(state.pendingTxns[0]).toMatchObject({ hash: "tx", chainId: 42161 });
      expect(state.setPendingExpressTxn).not.toHaveBeenCalled();
    } else {
      expect(state.pendingTxns).toEqual([]);
      expect(state.setPendingExpressTxn).toHaveBeenCalledWith(
        expect.objectContaining({ isGmxAccount: mode === "gmx-account" })
      );
      expect(state.updatePendingExpressTxn).toHaveBeenCalledWith(expect.objectContaining({ taskId: "task" }));
    }
  });
});

it("keeps the toasts of the first Classic split transaction from the second one", () => {
  keepOtherToasts = true;
  const builder = events("wallet");
  callback(builder.Submitted());
  callback(builder.Sent({ type: "wallet", transactionHash: "tx" }));
  expect(state.pendingTxns[0]).toMatchObject({ hash: "tx", keepOtherToasts: true });
  callback(builder.Error(new Error("Rejected")));
  expect(state.errorToast).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ keepOtherToasts: true }));
});

it.each(["wallet", "express"] as const)("clears only the rejected %s batch and preserves error feedback", (mode) => {
  const builder = events(mode);
  callback(builder.Submitted());
  const otherBatch = { ...state.batches[0], id: "other-batch" };
  state.batches.push(otherBatch);
  callback(builder.Error(new Error("Rejected")));
  expect(state.batches).toEqual([otherBatch]);
  expect(state.errorToast).toHaveBeenCalledTimes(1);
  if (mode === "express") {
    expect(state.updatePendingExpressTxn).toHaveBeenCalledWith(expect.objectContaining({ sendFailed: true }));
  } else {
    expect(state.updatePendingExpressTxn).not.toHaveBeenCalled();
  }
});

it.each([
  {
    name: "ETH can't pay the Classic execution fee",
    nativeWalletBalance: 1n,
    classicTxnCost: undefined,
    canFallBackToClassic: undefined,
    expected: true,
  },
  {
    name: "ETH pays the Classic execution fee but not its gas",
    nativeWalletBalance: 2n,
    classicTxnCost: { gasCost: 1n },
    canFallBackToClassic: undefined,
    expected: true,
  },
  {
    name: "ETH pays the Classic execution fee and gas",
    nativeWalletBalance: 3n,
    classicTxnCost: { gasCost: 1n },
    canFallBackToClassic: undefined,
    expected: false,
  },
  {
    name: "the order can't go Classic",
    nativeWalletBalance: 1n,
    classicTxnCost: undefined,
    canFallBackToClassic: false,
    expected: false,
  },
])("lets the failure toast of an Express send suggest ETH only when $name TRD-323", async ({ expected, ...p }) => {
  state.nativeWalletBalance = p.nativeWalletBalance;
  state.classicTxnCost = p.classicTxnCost;
  state.callbackCtx = { canFallBackToClassic: p.canFallBackToClassic };
  const builder = events("express");
  callback(builder.Sending());
  callback(builder.Error(new Error("execution reverted: ERC20: transfer amount exceeds balance")));

  await expect(state.setPendingExpressTxn.mock.calls[0][0].getShouldSuggestNativeToken()).resolves.toBe(expected);
  await vi.waitFor(() => expect(state.errorToast).toHaveBeenCalled());
  const toastText = render(
    <I18nProvider i18n={i18n}>
      <MemoryRouter>{state.errorToast.mock.calls[0][0] as ReactNode}</MemoryRouter>
    </I18nProvider>
  ).container.textContent;
  expect(toastText).toContain(
    expected ? "Not enough USDC or ETH in your wallet to pay the network fee" : "Insufficient USDC in your Wallet"
  );
});

describe("delayed cancel request toast", () => {
  const ORDER_KEY = "0x0000000000000000000000000000000000000000000000000000000000000001";
  const cancelBatch = {
    createOrderParams: [],
    updateOrderParams: [],
    cancelOrderParams: [{ orderKey: ORDER_KEY, orderType: OrderType.LimitDecrease }],
    isDelayedOrderChange: true,
  } as unknown as BatchOrderTxnCtx["batchParams"];

  it("shows the requesting toast under the order's id, so the request event replaces it", () => {
    const builder = events("wallet", [], cancelBatch);
    callback(builder.Sent({ type: "wallet", transactionHash: "0xsent" }));

    expect(helperToast.success).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ toastId: `order-change-request-${ORDER_KEY}` })
    );
  });

  it("shows no requesting toast once the request event arrived before the transaction hash", () => {
    markOrderChangeRequestConfirmed("0xconfirmed");
    const builder = events("wallet", [], cancelBatch);
    callback(builder.Sent({ type: "wallet", transactionHash: "0xconfirmed" }));

    expect(helperToast.success).not.toHaveBeenCalled();
  });
});

function buildEditUpdates(count: number, gasLimit: bigint) {
  return [OrderType.LimitDecrease, OrderType.StopLossDecrease].slice(0, count).map((orderType) =>
    buildUpdateOrderPayload({
      chainId: 42161,
      orderType,
      orderKey: String(orderType),
      indexTokenAddress: position.indexToken.address,
      sizeDeltaUsd: position.sizeInUsd,
      triggerPrice: expandDecimals(2000, 30),
      acceptablePrice: 0n,
      minOutputAmount: 0n,
      autoCancel: true,
      validFromTime: 0n,
      decreasePositionSwapType: 0,
      executionFeeTopUp: 0n,
      executionGasLimit: gasLimit,
    })
  );
}

it.each([false, true])(
  "counts the apply fee in the gas quote of a delayed Classic edit only, delayed: %s",
  (isDelayedOrderChange) => {
    // apply fee of 2,987,876 gas at the quoted 1.33 gwei
    state.orderChangeApplyFee = 2_987_876n * 1_330_000_000n;
    const builder = events("wallet");
    const gasLimit = 23_808_889n;
    builder.ctx.batchParams = {
      createOrderParams: [],
      updateOrderParams: buildEditUpdates(1, gasLimit),
      cancelOrderParams: [],
      isDelayedOrderChange,
    };
    callback(builder.Sent({ type: "wallet", transactionHash: "edit" }));
    expect(state.pendingTxns[0].editGasEstimate).toEqual({
      gasPrice: 1_330_000_000n,
      gasLimit: isDelayedOrderChange ? gasLimit + 2_987_876n : gasLimit,
    });
  }
);

it.each([false, true])(
  "shows the requested values of a Classic edit at once only when it isn't delayed: %s",
  (isDelayed) => {
    const updates = buildEditUpdates(1, 1n);
    state.ordersInfoData = { [updates[0].params.orderKey]: { key: updates[0].params.orderKey } };
    const builder = events("wallet");
    builder.ctx.batchParams = {
      createOrderParams: [],
      updateOrderParams: updates,
      cancelOrderParams: [],
      isDelayedOrderChange: isDelayed,
    };
    callback(builder.Sent({ type: "wallet", transactionHash: "edit" }));
    expect(state.setPendingOrderUpdate).toHaveBeenCalledTimes(isDelayed ? 0 : 1);
  }
);

it.each([1, 2])("carries the UI gas quote into the pending transaction for %i Classic edits TRD-334", (count) => {
  const builder = events("wallet");
  const gasLimit = 4_123_486n;
  const updates = [OrderType.LimitDecrease, OrderType.StopLossDecrease].slice(0, count).map((orderType) =>
    buildUpdateOrderPayload({
      chainId: 42161,
      orderType,
      orderKey: String(orderType),
      indexTokenAddress: position.indexToken.address,
      sizeDeltaUsd: position.sizeInUsd,
      triggerPrice: expandDecimals(2000, 30),
      acceptablePrice: 0n,
      minOutputAmount: 0n,
      autoCancel: true,
      validFromTime: 0n,
      decreasePositionSwapType: 0,
      executionFeeTopUp: 0n,
      executionGasLimit: gasLimit,
    })
  );
  builder.ctx.batchParams = { createOrderParams: [], updateOrderParams: updates, cancelOrderParams: [] };
  callback(builder.Sent({ type: "wallet", transactionHash: "edit" }));
  expect(state.pendingTxns[0].editGasEstimate).toEqual({ gasPrice: 1_330_000_000n, gasLimit });
});

it("removes a wallet batch when receipt polling reports an on-chain failure", () => {
  const builder = events("wallet");
  callback(builder.Submitted());
  callback(builder.Sent({ type: "wallet", transactionHash: "tx" }));
  expect(state.batches).toHaveLength(1);
  state.pendingTxns[0].onError?.();
  expect(state.batches).toEqual([]);
});

it("marks only the wallet batch whose transaction isn't found TRD-452", () => {
  const other = { id: "other", chainId: 42161, orders: [], existingOrderKeys: [] };
  state.batches = [other];
  const builder = events("wallet");
  callback(builder.Submitted());
  callback(builder.Sent({ type: "wallet", transactionHash: "tx" }));
  state.pendingTxns[0].onNotFound?.();
  expect(state.batches).toEqual([other, expect.objectContaining({ transactionHash: "tx", isNotFound: true })]);
});

it("tracks the replacement hash when a wallet TP/SL transaction is sped up", () => {
  const builder = events("wallet");
  callback(builder.Submitted());
  callback(builder.Sent({ type: "wallet", transactionHash: "tx" }));
  expect(state.pendingTxns[0].chainId).toBe(42161);
  state.pendingTxns[0].onReplaced?.("replacement");
  expect(state.batches[0].transactionHash).toBe("replacement");
});

describe("token permits", () => {
  const permit = { token: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", r: "0x1" } as SignedTokenPermit;

  it("sends tokens whose permit failed the pre-send check back to the approval transaction", () => {
    const builder = events("express");
    callback(builder.Error(new TokenPermitsCheckError([permit])));

    expect(state.disableTokenPermits).toHaveBeenCalledWith([permit.token]);
    expect(state.removeTokenPermits).toHaveBeenCalledWith([permit]);
  });

  it.each([
    {
      name: "is still unused",
      isPermitNonceUsed: false,
      disableCalls: [[[permit.token], { chainId: 42161, account: permit.owner }]],
    },
    { name: "was used by another order", isPermitNonceUsed: true, disableCalls: [] },
    { name: "can't be read", isPermitNonceUsed: undefined, disableCalls: [] },
  ])(
    "drops a permit the simulation rejects, and keeps its token on approvals only when the nonce $name",
    async ({ isPermitNonceUsed, disableCalls }) => {
      state.isPermitSignatureErrorOnSimulation = true;
      state.isPermitNonceUsed = isPermitNonceUsed;
      const signedPermit = { ...permit, onchainParams: { name: "USD Coin", version: "2", nonce: 0n } };
      const builder = events("express", [signedPermit]);
      callback(builder.Error(new Error("ExternalCallFailed: invalid signature")));

      expect(state.removeTokenPermits).toHaveBeenCalledWith([signedPermit]);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(state.disableTokenPermits.mock.calls).toEqual(disableCalls);
    }
  );

  it("forgets the permits a wallet transaction carried once it is sent, and reports them once it is mined", () => {
    const builder = events("wallet", [permit]);
    callback(builder.Submitted());
    callback(builder.Sent({ type: "wallet", transactionHash: "tx" }));

    expect(state.removeTokenPermits).toHaveBeenCalledWith([permit]);
    expect(sendTokenPermitMetric).not.toHaveBeenCalled();

    state.pendingTxns[0].onSuccess?.();

    expect(sendTokenPermitMetric).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: "executed", tokenAddress: permit.token })
    );
  });

  it("drops a wallet transaction's permit the simulation rejects", () => {
    state.isPermitSignatureErrorOnSimulation = true;
    const signedPermit = { ...permit, onchainParams: { name: "USD Coin", version: "2", nonce: 0n } };
    const builder = events("wallet", [signedPermit]);
    callback(builder.Error(new Error("ExternalCallFailed: invalid signature")));

    expect(state.removeTokenPermits).toHaveBeenCalledWith([signedPermit]);
  });
});

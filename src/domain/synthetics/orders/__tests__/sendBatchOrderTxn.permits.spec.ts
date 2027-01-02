import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import type { ExpressTxnParams } from "domain/synthetics/express";
import { TokenPermitsCheckError, type TokenPermitsCheckResult } from "domain/tokens/checkTokenPermits";
import { TransactionCancelledError } from "lib/errors/transactionCancelledError";
import type { WalletSigner } from "lib/wallets";
import { OrderType } from "sdk/utils/orders/types";
import { getEmptyExternalCallsPayload, type BatchOrderTxnParams } from "sdk/utils/orderTransactions";
import type { SignedTokenPermit } from "sdk/utils/tokens/types";

import { estimateWalletBatchOrderTxnCost, sendBatchOrderTxn } from "../sendBatchOrderTxn";

const mocks = vi.hoisted(() => ({
  checkTokenPermits: vi.fn(),
  buildAndSign: vi.fn(),
  sendExpressTransaction: vi.fn(),
  sendWalletTransaction: vi.fn(),
  estimateWalletTransactionGasLimit: vi.fn(),
  getGasPrice: vi.fn(),
  getBatchOrderMulticallPayload: vi.fn(),
  pushError: vi.fn(),
  simulateExecution: vi.fn(),
}));

vi.mock("lib/wallets/walletConfig", () => ({ getPublicClientWithRpc: () => ({}) }));
vi.mock("domain/tokens/checkTokenPermits", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  checkTokenPermits: mocks.checkTokenPermits,
}));
vi.mock("domain/synthetics/express/expressOrderUtils", () => ({
  buildAndSignExpressBatchOrderTxn: mocks.buildAndSign,
  GAS_SIMULATION_TIMEOUT_MS: 3_000,
  SIGNATURE_VALIDATION_UNAVAILABLE_ERROR: "Signature validation unavailable",
}));
vi.mock("lib/transactions/sendExpressTransaction", () => ({ sendExpressTransaction: mocks.sendExpressTransaction }));
vi.mock("lib/transactions/sendWalletTransaction", () => ({
  sendWalletTransaction: mocks.sendWalletTransaction,
  estimateWalletTransactionGasLimit: mocks.estimateWalletTransactionGasLimit,
}));
vi.mock("lib/rpc", async (importOriginal) => ({ ...(await importOriginal<object>()), getProvider: () => ({}) }));
vi.mock("sdk/utils/orderTransactions", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getBatchOrderMulticallPayload: mocks.getBatchOrderMulticallPayload,
}));
vi.mock("lib/metrics", () => ({ metrics: { pushError: mocks.pushError } }));
vi.mock("lib/gas/gasPrice", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getGasPrice: mocks.getGasPrice,
}));
vi.mock("../simulation", () => ({
  simulateExecution: mocks.simulateExecution,
  getSimulationPrices: () => ({}),
  getOrdersTriggerPriceOverrides: () => [],
}));
vi.mock("../jitOrderUtils", () => ({
  encodeJitBatchOrderMetadata: (batchParams: BatchOrderTxnParams) => batchParams,
  getNeedsJitOrder: () => false,
  isJitShiftError: () => false,
}));

const OWNER = "0x0000000000000000000000000000000000000001";
const ROUTER = "0x7452c558d45f8afC8c83dAe62C3f8A5BE19c71f6";
const USDC = "0xaf88d065e77c8cC2239327C5EDb3A432268e5831";
const WETH = "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1";

function permit(token: string, value: bigint): SignedTokenPermit {
  return {
    token,
    owner: OWNER,
    spender: ROUTER,
    value,
    deadline: 2000000000n,
    v: 27,
    r: `0x${"11".repeat(32)}`,
    s: `0x${"22".repeat(32)}`,
    onchainParams: { name: "Token", version: "1", nonce: 0n },
  };
}

function makeExpressParams(tokenPermits: SignedTokenPermit[]): ExpressTxnParams {
  return {
    isGmxAccount: false,
    subaccount: undefined,
    relayParamsPayload: { tokenPermits },
    gasPaymentParams: {
      gasPaymentTokenAddress: USDC,
      gasPaymentTokenAmount: 10n,
      relayerFeeTokenAddress: WETH,
      relayerFeeAmount: 1n,
    },
  } as unknown as ExpressTxnParams;
}

function makeBatchParams(payAmount?: bigint): BatchOrderTxnParams {
  return {
    createOrderParams:
      payAmount === undefined ? [] : [{ tokenTransfersParams: { payTokenAddress: USDC, payTokenAmount: payAmount } }],
    updateOrderParams: [],
    cancelOrderParams: [],
  } as unknown as BatchOrderTxnParams;
}

function mockCheck(result: Partial<TokenPermitsCheckResult>) {
  mocks.checkTokenPermits.mockResolvedValue({
    validPermits: [],
    stalePermits: [],
    failedPermits: [],
    outdatedPermits: [],
    ...result,
  });
}

function send(
  expressParams: ExpressTxnParams,
  batchParams: BatchOrderTxnParams,
  callback = vi.fn(),
  validateSubmission?: () => void
) {
  return sendBatchOrderTxn({
    chainId: ARBITRUM,
    signer: { address: OWNER } as WalletSigner,
    isGmxAccount: false,
    provider: {} as any,
    batchParams,
    expressParams,
    simulationParams: undefined,
    callback,
    validateSubmission,
  });
}

function getSentPermits() {
  return mocks.buildAndSign.mock.calls[0][0].relayParamsPayload.tokenPermits;
}

describe("sendBatchOrderTxn pre-send permit check", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.buildAndSign.mockResolvedValue({ callData: "0x", to: ROUTER, feeToken: WETH, feeAmount: 1n });
    mocks.sendExpressTransaction.mockResolvedValue({ taskId: "task" });
  });

  it.each([
    { name: "the pay amount plus the relay fee", payAmount: 100n, required: 110n },
    { name: "the relay fee on update and cancel batches", payAmount: undefined, required: 10n },
  ])("relays a permit checked against $name", async ({ payAmount, required }) => {
    const usdcPermit = permit(USDC, 110n);
    mockCheck({ validPermits: [usdcPermit] });

    await send(makeExpressParams([usdcPermit]), makeBatchParams(payAmount));

    expect(mocks.checkTokenPermits).toHaveBeenCalledWith(
      expect.objectContaining({ permits: [usdcPermit], requiredAmounts: { [USDC]: required } })
    );
    expect(getSentPermits()).toEqual([usdcPermit]);
    expect(mocks.sendExpressTransaction).toHaveBeenCalledTimes(1);
  });

  it("checks signer eligibility again before retrying the relay", async () => {
    const verifySigner = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
    mocks.buildAndSign.mockResolvedValueOnce({
      callData: "0x",
      to: ROUTER,
      verifyExternalOrderSwapSigner: verifySigner,
    });
    mocks.sendExpressTransaction.mockRejectedValueOnce(new Error("Relay temporarily unavailable"));

    await expect(send(makeExpressParams([]), makeBatchParams())).rejects.toThrow("Signature validation unavailable");
    expect(verifySigner).toHaveBeenCalledTimes(2);
    expect(mocks.sendExpressTransaction).toHaveBeenCalledTimes(1);
  });

  it("rejects an external batch missing its quote before requesting a signature", async () => {
    const batch = makeBatchParams(100n);
    batch.createOrderParams[0].tokenTransfersParams!.externalCalls = getEmptyExternalCallsPayload();

    await expect(send(makeExpressParams([]), batch)).rejects.toThrow("Invalid external order swap");
    expect(mocks.buildAndSign).not.toHaveBeenCalled();
    expect(mocks.sendExpressTransaction).not.toHaveBeenCalled();
    expect(mocks.sendWalletTransaction).not.toHaveBeenCalled();
  });

  it("sends nothing and reports the failed permits when the allowance would stay short", async () => {
    const usdcPermit = permit(USDC, 110n);
    mockCheck({ failedPermits: [usdcPermit] });
    const callback = vi.fn();

    const error = await send(makeExpressParams([usdcPermit]), makeBatchParams(100n), callback).catch((e) => e);

    expect(error).toBeInstanceOf(TokenPermitsCheckError);
    expect(error.failedPermits).toEqual([usdcPermit]);
    expect(mocks.buildAndSign).not.toHaveBeenCalled();
    expect(mocks.sendExpressTransaction).not.toHaveBeenCalled();
    expect(callback).toHaveBeenCalledWith(expect.objectContaining({ event: "Error" }));
    expect(callback).not.toHaveBeenCalledWith(expect.objectContaining({ event: "Submitted" }));
  });

  it.each(["signature", "relay retry"])("does not relay after the wallet changes during %s", async (phase) => {
    const entered = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    let active = true;
    const held = async () => {
      entered.resolve();
      await resume.promise;
      if (phase === "relay retry") throw new Error("temporary relay error");
      return { callData: "0x", to: ROUTER, feeToken: WETH, feeAmount: 1n };
    };
    (phase === "signature" ? mocks.buildAndSign : mocks.sendExpressTransaction).mockImplementationOnce(held);
    const sent = send(makeExpressParams([]), makeBatchParams(), undefined, () => {
      if (!active) throw new TransactionCancelledError();
    });
    await entered.promise;
    active = false;
    resume.resolve();
    await expect(sent).rejects.toThrow("Transaction cancelled");
    expect(mocks.sendExpressTransaction).toHaveBeenCalledTimes(phase === "signature" ? 0 : 1);
  });

  it("drops a stale permit from the relay call when the allowance already covers the spend", async () => {
    const usdcPermit = permit(USDC, 110n);
    mockCheck({ stalePermits: [usdcPermit] });
    const callback = vi.fn();

    await send(makeExpressParams([usdcPermit]), makeBatchParams(100n), callback);

    expect(getSentPermits()).toEqual([]);
    expect(callback).toHaveBeenCalledWith(
      expect.objectContaining({ event: "Submitted", data: expect.objectContaining({ stalePermits: [usdcPermit] }) })
    );
  });

  // an unchecked unlimited permit can overwrite a newer, smaller approval
  it("stops the send when the check can't reach the rpc after a retry", async () => {
    const usdcPermit = permit(USDC, 110n);
    mocks.checkTokenPermits.mockRejectedValue(new Error("rpc down"));

    await expect(send(makeExpressParams([usdcPermit]), makeBatchParams(100n))).rejects.toThrow("rpc down");

    expect(mocks.checkTokenPermits).toHaveBeenCalledTimes(2);
    expect(mocks.pushError).toHaveBeenCalledWith(expect.any(Error), "expressOrders.tokenPermitsCheck");
    expect(mocks.buildAndSign).not.toHaveBeenCalled();
  });
});

describe("sendBatchOrderTxn permits in a wallet transaction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getBatchOrderMulticallPayload.mockReturnValue({ callData: "0x", value: 0n });
    mocks.sendWalletTransaction.mockResolvedValue({ transactionHash: "0xhash" });
  });

  function sendFromWallet(tokenPermits: SignedTokenPermit[], callback = vi.fn()) {
    return sendBatchOrderTxn({
      chainId: ARBITRUM,
      signer: { address: OWNER } as WalletSigner,
      isGmxAccount: false,
      provider: {} as any,
      batchParams: makeBatchParams(100n),
      expressParams: undefined,
      simulationParams: undefined,
      callback,
      tokenPermits,
    });
  }

  it("puts the checked permit of the paid token in front of the orders, and leaves other tokens' permits out", async () => {
    const usdcPermit = permit(USDC, 100n);
    mockCheck({ validPermits: [usdcPermit] });
    const callback = vi.fn();

    await sendFromWallet([usdcPermit, permit(WETH, 100n)], callback);

    expect(mocks.checkTokenPermits).toHaveBeenCalledWith(
      expect.objectContaining({ permits: [usdcPermit], requiredAmounts: { [USDC]: 100n } })
    );
    expect(mocks.getBatchOrderMulticallPayload).toHaveBeenCalledWith(
      expect.objectContaining({ tokenPermits: [usdcPermit] })
    );
    expect(callback).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "Submitted",
        data: expect.objectContaining({ walletTokenPermits: [usdcPermit] }),
      })
    );
  });

  it("sends the order without a permit the allowance already covers", async () => {
    const usdcPermit = permit(USDC, 100n);
    mockCheck({ stalePermits: [usdcPermit] });
    const callback = vi.fn();

    await sendFromWallet([usdcPermit], callback);

    expect(mocks.getBatchOrderMulticallPayload).toHaveBeenCalledWith(expect.objectContaining({ tokenPermits: [] }));
    expect(callback).toHaveBeenCalledWith(
      expect.objectContaining({ event: "Submitted", data: expect.objectContaining({ stalePermits: [usdcPermit] }) })
    );
  });

  it("doesn't check anything when no stored permit covers a paid token", async () => {
    await sendFromWallet([permit(WETH, 100n)]);

    expect(mocks.checkTokenPermits).not.toHaveBeenCalled();
    expect(mocks.getBatchOrderMulticallPayload).toHaveBeenCalledWith(expect.objectContaining({ tokenPermits: [] }));
    expect(mocks.sendWalletTransaction).toHaveBeenCalledTimes(1);
  });
});

describe("Classic gas estimate of a wallet send TRD-323", () => {
  // gas of a market increase with a take-profit on Arbitrum
  const GAS_LIMIT = 2_169_226n;
  const GAS_PRICE = 24_237_600n;
  const RELAY_GAS_LIMIT = 2_600_000n;
  const usdcPermit = permit(USDC, 100n);

  beforeEach(() => {
    vi.clearAllMocks();
    mockCheck({ validPermits: [usdcPermit] });
    mocks.getBatchOrderMulticallPayload.mockImplementation(
      ({ tokenPermits }: { tokenPermits: SignedTokenPermit[] }) => ({
        callData: tokenPermits.map((tokenPermit) => tokenPermit.token).join(),
        value: 0n,
      })
    );
  });

  it.each([
    {
      case: "estimates the send with the checked permit of the paid token only",
      tokenPermits: [usdcPermit, permit(WETH, 100n)],
      expected: { gasCost: GAS_LIMIT * GAS_PRICE },
    },
    {
      case: "prices the gas at the max fee where the network has one",
      tokenPermits: [usdcPermit],
      gasPrice: { maxFeePerGas: GAS_PRICE, maxPriorityFeePerGas: 0n },
      expected: { gasCost: GAS_LIMIT * GAS_PRICE },
    },
    {
      case: "reports the node's refusal for funds",
      tokenPermits: [usdcPermit],
      nodeError: "insufficient funds for gas * price + value",
      approximateGasLimit: RELAY_GAS_LIMIT,
      expected: { isInsufficientFunds: true },
    },
    { case: "has no estimate for a send that reverts", tokenPermits: [], expected: undefined },
    {
      case: "prices the approximate gas limit for a send that fails to estimate",
      tokenPermits: [],
      approximateGasLimit: RELAY_GAS_LIMIT,
      expected: { gasCost: RELAY_GAS_LIMIT * GAS_PRICE, isApproximate: true },
    },
  ])(
    "$case",
    async ({ tokenPermits, gasPrice = { gasPrice: GAS_PRICE }, nodeError, approximateGasLimit, expected }) => {
      mocks.getGasPrice.mockResolvedValue(gasPrice);
      // like the node: without the permit of the paid USDC the send reverts
      mocks.estimateWalletTransactionGasLimit.mockImplementation(async ({ callData }: { callData: string }) => {
        if (nodeError) throw new Error(nodeError);
        if (callData !== USDC) throw new Error("execution reverted: ERC20: transfer amount exceeds allowance");
        return GAS_LIMIT;
      });

      await expect(
        estimateWalletBatchOrderTxnCost({
          chainId: ARBITRUM,
          account: OWNER,
          batchParams: makeBatchParams(100n),
          tokenPermits,
          approximateGasLimit,
          orderChangeConfig: undefined,
        })
      ).resolves.toEqual(expected);
    }
  );

  it("prices the approximate gas limit when the node doesn't answer the estimate in time", async () => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    mocks.getGasPrice.mockResolvedValue({ gasPrice: GAS_PRICE });
    mocks.estimateWalletTransactionGasLimit.mockReturnValue(new Promise(() => undefined));

    const estimate = estimateWalletBatchOrderTxnCost({
      chainId: ARBITRUM,
      account: OWNER,
      batchParams: makeBatchParams(100n),
      tokenPermits: [usdcPermit],
      approximateGasLimit: RELAY_GAS_LIMIT,
      orderChangeConfig: undefined,
    });
    await vi.advanceTimersByTimeAsync(3_000);

    await expect(estimate).resolves.toEqual({ gasCost: RELAY_GAS_LIMIT * GAS_PRICE, isApproximate: true });
  });

  it.each([
    {
      case: "rejects a stored permit that the send would drop",
      check: () => mockCheck({ outdatedPermits: [usdcPermit] }),
      outcome: expect.any(TokenPermitsCheckError),
    },
    {
      case: "has no estimate when the permit check fails",
      check: () => mocks.checkTokenPermits.mockRejectedValue(new Error("rpc down")),
      outcome: undefined,
    },
  ])("$case", async ({ check, outcome }) => {
    check();

    await expect(
      estimateWalletBatchOrderTxnCost({
        chainId: ARBITRUM,
        account: OWNER,
        batchParams: makeBatchParams(100n),
        tokenPermits: [usdcPermit],
        orderChangeConfig: undefined,
      }).catch((error) => error)
    ).resolves.toEqual(outcome);
  });
});

describe("sendBatchOrderTxn simulation of an Express batch with a delayed order change", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getBatchOrderMulticallPayload.mockReturnValue({ encodedMulticall: [], value: 0n });
    mocks.buildAndSign.mockResolvedValue({});
    mocks.sendExpressTransaction.mockResolvedValue({ taskId: "task" });
  });

  it("simulates only the created order, since the cancel request leaves the deposit open", async () => {
    const close = {
      orderPayload: {
        orderType: OrderType.MarketDecrease,
        addresses: { receiver: OWNER },
        numbers: { validFromTime: 0n },
      },
    };
    const batchParams = {
      createOrderParams: [close],
      updateOrderParams: [],
      cancelOrderParams: [{ orderKey: `0x${"11".repeat(32)}`, orderType: OrderType.LimitIncrease }],
      isDelayedOrderChange: true,
    } as unknown as BatchOrderTxnParams;

    await sendBatchOrderTxn({
      chainId: ARBITRUM,
      signer: { address: OWNER } as WalletSigner,
      isGmxAccount: false,
      provider: {} as any,
      batchParams,
      expressParams: {
        ...makeExpressParams([]),
        gasPaymentValidations: { isOutGasTokenBalance: false, needGasPaymentTokenApproval: false },
      } as ExpressTxnParams,
      simulationParams: { tokensData: {}, blockTimestampData: undefined },
      callback: vi.fn(),
    });

    expect(mocks.getBatchOrderMulticallPayload).toHaveBeenCalledWith(
      expect.objectContaining({
        params: { createOrderParams: [close], updateOrderParams: [], cancelOrderParams: [] },
      })
    );
    expect(mocks.simulateExecution).toHaveBeenCalledTimes(1);
    expect(mocks.buildAndSign).toHaveBeenCalledWith(expect.objectContaining({ batchParams }));
  });
});

// the delayed part of a Classic batch goes out after the first receipt, with fees estimated at 10 gwei
describe("sendBatchOrderTxn wallet gas price cap TRD-362", () => {
  const GWEI = 10n ** 9n;

  it.each([
    { name: "no cap", maxGasPrice: undefined, current: { gasPrice: 20n * GWEI }, sent: undefined },
    {
      name: "legacy price above the fee's",
      maxGasPrice: 10n * GWEI,
      current: { gasPrice: 20n * GWEI },
      sent: { gasPrice: 10n * GWEI },
    },
    {
      name: "priority fee above the fee's price",
      maxGasPrice: 10n * GWEI,
      current: { maxFeePerGas: 200n * GWEI, maxPriorityFeePerGas: 13n * GWEI },
      sent: { maxFeePerGas: 10n * GWEI, maxPriorityFeePerGas: 10n * GWEI },
    },
    {
      name: "price below the fee's",
      maxGasPrice: 10n * GWEI,
      current: { maxFeePerGas: 200n * GWEI, maxPriorityFeePerGas: 2n * GWEI },
      sent: { maxFeePerGas: 10n * GWEI, maxPriorityFeePerGas: 2n * GWEI },
    },
    { name: "price read failed", maxGasPrice: 10n * GWEI, current: undefined, sent: { gasPrice: 10n * GWEI } },
  ])(
    "sends a wallet batch at most at the price its fees were estimated with, $name",
    async ({ maxGasPrice, current, sent }) => {
      vi.clearAllMocks();
      mocks.getBatchOrderMulticallPayload.mockReturnValue({ callData: "0x", value: 0n });
      mocks.sendWalletTransaction.mockResolvedValue({ transactionHash: "0xhash" });
      if (current) mocks.getGasPrice.mockResolvedValue(current);
      else mocks.getGasPrice.mockRejectedValue(new Error("rpc down"));

      await sendBatchOrderTxn({
        chainId: ARBITRUM,
        signer: { address: OWNER } as WalletSigner,
        isGmxAccount: false,
        provider: {} as any,
        batchParams: makeBatchParams(),
        expressParams: undefined,
        simulationParams: undefined,
        callback: undefined,
        maxGasPrice,
      });

      expect(mocks.sendWalletTransaction).toHaveBeenCalledWith(expect.objectContaining({ gasPriceData: sent }));
    }
  );
});

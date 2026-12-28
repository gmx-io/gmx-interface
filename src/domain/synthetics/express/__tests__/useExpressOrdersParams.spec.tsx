import { act, waitFor } from "@testing-library/react";
import { zeroAddress } from "viem";
import { beforeEach, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import {
  selectIsExpressTransactionAvailable,
  selectSettlementChainExpressGlobalParams,
  selectUnavailableGasPaymentTokens,
} from "context/SyntheticsStateContext/selectors/expressSelectors";
import { estimateWalletBatchOrderTxnCost } from "domain/synthetics/orders/sendBatchOrderTxn";
import { renderHookProbe } from "domain/testUtils/renderHookProbe";
import { TokenPermitsCheckError } from "domain/tokens/checkTokenPermits";
import { expandDecimals, USD_DECIMALS } from "lib/numbers";
import { getContract } from "sdk/configs/contracts";
import { getTokenBySymbol, getWrappedToken } from "sdk/configs/tokens";
import { OrderType } from "sdk/utils/orders/types";
import {
  type BatchOrderTxnParams,
  buildIncreaseOrderPayload,
  getBatchExternalCalls,
} from "sdk/utils/orderTransactions";
import type { SignedTokenPermit } from "sdk/utils/tokens/types";

import { getExpressParamsRequest, useExpressOrdersParams } from "../useRelayerFeeHandler";

const { selectorValues, boundary } = vi.hoisted(() => ({
  selectorValues: new Map<unknown, unknown>(),
  boundary: {
    signer: { address: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266" },
    globalExpressParams: undefined as unknown,
    expressParams: undefined as unknown,
    allowance: {} as Record<string, bigint>,
  },
}));

vi.mock("context/SyntheticsStateContext/utils", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSelector: (selector: unknown) => selectorValues.get(selector),
}));
vi.mock("lib/chains", () => ({ useChainId: () => ({ chainId: 42161 }) }));
vi.mock("lib/wallets/useWallet", () => ({ default: () => ({ signer: boundary.signer }) }));
vi.mock("lib/rpc", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useJsonRpcProvider: () => ({ provider: {} }),
}));
vi.mock("../useGasPaymentTokenFallback", () => ({
  useGasPaymentTokenFallback: () => ({
    globalExpressParams: boundary.globalExpressParams,
    recordExpressParams: vi.fn(),
  }),
}));
vi.mock("../useGasPaymentTokenUnavailableToast", () => ({ useGasPaymentTokenUnavailableToast: vi.fn() }));
vi.mock("../useSwitchGasPaymentTokenIfRequired", () => ({
  useSwitchGasPaymentTokenIfRequiredFromExpressParams: vi.fn(),
}));
vi.mock("../expressOrderUtils", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  estimateBatchExpressParams: async () => boundary.expressParams,
}));
vi.mock("domain/synthetics/tokens", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTokensAllowanceData: () => ({ tokensAllowanceData: boundary.allowance, isLoading: false }),
}));
vi.mock("domain/synthetics/orders/sendBatchOrderTxn", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  estimateWalletBatchOrderTxnCost: vi.fn(),
}));

const ACCOUNT = boundary.signer.address;
const USDC = getTokenBySymbol(ARBITRUM, "USDC");
const WETH = getWrappedToken(ARBITRUM);
const PAY_AMOUNT = expandDecimals(10, USDC.decimals);
const CLASSIC_EXECUTION_FEE = expandDecimals(2, 14);
const GAS_COST = expandDecimals(3, 13);
const RELAY_GAS_LIMIT = 1_500_000n;
const GAS_PRICE = 24_237_600n;

const batch: BatchOrderTxnParams = {
  createOrderParams: [
    buildIncreaseOrderPayload({
      chainId: ARBITRUM,
      receiver: ACCOUNT,
      executionFeeAmount: CLASSIC_EXECUTION_FEE,
      executionGasLimit: 3_000_000n,
      referralCode: undefined,
      uiFeeReceiver: undefined,
      allowedSlippage: 30,
      autoCancel: false,
      validFromTime: undefined,
      marketAddress: "0x70d95587d40A2caf56bd97485aB3Eec10Bee6336",
      indexTokenAddress: WETH.address,
      isLong: true,
      sizeDeltaUsd: expandDecimals(20, USD_DECIMALS),
      sizeDeltaInTokens: expandDecimals(20, WETH.decimals) / 3000n,
      acceptablePrice: expandDecimals(3000, USD_DECIMALS),
      triggerPrice: undefined,
      payTokenAddress: USDC.address,
      payTokenAmount: PAY_AMOUNT,
      swapPath: [],
      collateralDeltaAmount: PAY_AMOUNT,
      collateralTokenAddress: USDC.address,
      externalSwapQuote: undefined,
      orderType: OrderType.MarketIncrease,
    }),
  ],
  updateOrderParams: [],
  cancelOrderParams: [],
};
// a second part of a TWAP order
const batchOfTwoOrders: BatchOrderTxnParams = {
  ...batch,
  createOrderParams: [...batch.createOrderParams, ...batch.createOrderParams],
};
const permit: SignedTokenPermit = {
  owner: ACCOUNT,
  spender: getContract(ARBITRUM, "SyntheticsRouter"),
  value: 2n * PAY_AMOUNT,
  deadline: BigInt(Math.floor(Date.now() / 1000) + 3600),
  v: 27,
  r: `0x${"11".repeat(32)}`,
  s: `0x${"22".repeat(32)}`,
  token: USDC.address,
  onchainParams: { name: "USD Coin", version: "2", nonce: 0n },
};

beforeEach(() => {
  vi.clearAllMocks();
  selectorValues.clear();
});

function setUpWalletOutOfFeeToken({ canPayFee = false }: { canPayFee?: boolean } = {}) {
  selectorValues.set(selectIsExpressTransactionAvailable, true);
  selectorValues.set(selectUnavailableGasPaymentTokens, {});
  boundary.allowance = { [USDC.address]: 0n };
  boundary.globalExpressParams = {
    gasPaymentTokenAddress: USDC.address,
    gasPaymentToken: USDC,
    tokensData: {
      [zeroAddress]: { walletBalance: expandDecimals(1, 18) },
      [USDC.address]: { walletBalance: PAY_AMOUNT },
    },
  };
  boundary.expressParams = {
    isGmxAccount: false,
    relayParamsPayload: { externalCalls: getBatchExternalCalls(batch) },
    gasPaymentParams: { gasPaymentTokenAddress: USDC.address, totalRelayerFeeTokenAmount: CLASSIC_EXECUTION_FEE / 2n },
    gasPaymentValidations: { isOutGasTokenBalance: !canPayFee, isGasPaymentTokenBalanceLoaded: true },
    classicExecutionFeeAmount: CLASSIC_EXECUTION_FEE,
    gasLimit: RELAY_GAS_LIMIT,
  };
}

it("waits for the Classic gas of a wallet out of the fee token, estimates it again with the permit signed for the pay token and for a batch that gains an order, drops a late estimate of the old batch and keeps the cost through a failed estimate TRD-323", async () => {
  setUpWalletOutOfFeeToken();
  // estimates in flight by the order count of their batch
  const answers = new Map<number, (() => void)[]>();
  // like the node: without an allowance or a permit for the pay token the send reverts and has no gas estimate
  vi.mocked(estimateWalletBatchOrderTxnCost).mockImplementation(async ({ batchParams, tokenPermits }) => {
    const ordersCount = batchParams.createOrderParams.length;
    await new Promise<void>((resolve) => answers.set(ordersCount, [...(answers.get(ordersCount) ?? []), resolve]));
    return tokenPermits?.some((permit) => permit.token === USDC.address)
      ? { gasCost: BigInt(ordersCount) * GAS_COST }
      : undefined;
  });
  const answer = async (ordersCount: number) => {
    await waitFor(() => expect(answers.get(ordersCount)?.length).toBeGreaterThan(0));
    const calls = answers.get(ordersCount)!;
    answers.delete(ordersCount);
    await act(async () => calls.forEach((resolve) => resolve()));
  };

  const { result, rerender } = renderHookProbe(
    ({
      orderParams,
      classicTokenPermits,
    }: {
      orderParams: BatchOrderTxnParams;
      classicTokenPermits: SignedTokenPermit[];
    }) =>
      useExpressOrdersParams({
        orderParams,
        isGmxAccount: false,
        canSwitchGasPaymentToken: false,
        classicTokenPermits,
      }),
    { orderParams: batch, classicTokenPermits: [] as SignedTokenPermit[] }
  );

  await waitFor(() => expect(estimateWalletBatchOrderTxnCost).toHaveBeenCalled());
  expect(result.current).toMatchObject({ isLoading: true, expressParams: undefined });

  await answer(1);
  await waitFor(() => expect(result.current.isLoading).toBe(false));
  expect(result.current.expressParams).toMatchObject({ classicExecutionFeeAmount: CLASSIC_EXECUTION_FEE });
  expect(result.current.expressParams?.classicTxnCost).toBeUndefined();

  rerender({ orderParams: batch, classicTokenPermits: [permit] });
  await waitFor(() => expect(answers.get(1)?.length).toBeGreaterThan(0));
  expect(result.current).toMatchObject({ isLoading: true, expressParams: undefined });

  rerender({ orderParams: batchOfTwoOrders, classicTokenPermits: [permit] });
  await answer(2);
  await waitFor(() => expect(result.current.expressParams?.classicTxnCost).toEqual({ gasCost: 2n * GAS_COST }));
  expect(getExpressParamsRequest(result.current.expressParams!)).toMatchObject({ chainId: ARBITRUM, account: ACCOUNT });

  await answer(1);
  expect(result.current.expressParams?.classicTxnCost).toEqual({ gasCost: 2n * GAS_COST });

  // the permit is used up: the estimate reverts without an allowance
  rerender({ orderParams: batchOfTwoOrders, classicTokenPermits: [] });
  await answer(2);
  expect(result.current.expressParams?.classicTxnCost).toEqual({ gasCost: 2n * GAS_COST });
});

it.each([
  { case: "estimates the Classic gas when a conversion spends the fee token first", isFeeInPayToken: false },
  { case: "skips the Classic gas when the fee moved to the pay token", isFeeInPayToken: true },
])("$case TRD-323", async ({ isFeeInPayToken }) => {
  setUpWalletOutOfFeeToken({ canPayFee: !isFeeInPayToken });
  // the saved fee token needs an approval, so the trade box moved the fee to the pay token
  selectorValues.set(selectSettlementChainExpressGlobalParams, {
    gasPaymentTokenAddress: isFeeInPayToken ? WETH.address : USDC.address,
  });
  boundary.allowance = { [USDC.address]: PAY_AMOUNT };
  const classicEstimate = Promise.withResolvers<{ gasCost: bigint }>();
  vi.mocked(estimateWalletBatchOrderTxnCost).mockReturnValue(classicEstimate.promise);

  const { result } = renderHookProbe(
    (isGasPaymentTokenSpentFirst: boolean) =>
      useExpressOrdersParams({
        orderParams: batch,
        isGmxAccount: false,
        canSwitchGasPaymentToken: false,
        payTokenFeeToken: { address: USDC.address, payTokenAddress: USDC.address, setFeeUsdByToken: vi.fn() },
        isGasPaymentTokenSpentFirst,
      }),
    !isFeeInPayToken
  );

  if (isFeeInPayToken) {
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.expressParams?.classicTxnCost).toBeUndefined();
    expect(estimateWalletBatchOrderTxnCost).not.toHaveBeenCalled();
  } else {
    await waitFor(() => expect(estimateWalletBatchOrderTxnCost).toHaveBeenCalled());
    expect(result.current).toMatchObject({ isLoading: true, expressParams: undefined });
    await act(async () => classicEstimate.resolve({ gasCost: GAS_COST }));
    await waitFor(() => expect(result.current.expressParams?.classicTxnCost).toEqual({ gasCost: GAS_COST }));
  }
});

it.each([
  {
    case: "checks the fees without gas when the estimate rejects the stored permit, and waits again for a permit that replaces it",
    isPermitRejected: true,
  },
  {
    case: "checks the approximate gas of the relay when the estimate with a valid stored permit fails",
    isPermitRejected: false,
  },
])("$case TRD-323", async ({ isPermitRejected }) => {
  setUpWalletOutOfFeeToken();
  const classicEstimate = Promise.withResolvers<void>();
  vi.mocked(estimateWalletBatchOrderTxnCost).mockImplementation(async ({ approximateGasLimit }) => {
    await classicEstimate.promise;

    if (isPermitRejected) {
      throw new TokenPermitsCheckError([], [permit]);
    }

    // the node doesn't answer the estimate, so the given gas limit is priced instead
    return approximateGasLimit === undefined
      ? undefined
      : { gasCost: approximateGasLimit * GAS_PRICE, isApproximate: true };
  });

  const { result, rerender } = renderHookProbe(
    (classicTokenPermits: SignedTokenPermit[]) =>
      useExpressOrdersParams({
        orderParams: batch,
        isGmxAccount: false,
        canSwitchGasPaymentToken: false,
        classicTokenPermits,
      }),
    [permit]
  );

  await waitFor(() => expect(estimateWalletBatchOrderTxnCost).toHaveBeenCalled());
  await act(async () => {
    classicEstimate.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  expect(result.current).toMatchObject({
    isLoading: false,
    expressParams: expect.objectContaining({
      classicTxnCost: isPermitRejected ? undefined : { gasCost: RELAY_GAS_LIMIT * GAS_PRICE, isApproximate: true },
    }),
  });

  // a permit signed again, for example in another form: the estimate hasn't rejected it yet
  rerender([{ ...permit, r: `0x${"33".repeat(32)}` }]);
  expect(result.current.isLoading).toBe(isPermitRejected);
});

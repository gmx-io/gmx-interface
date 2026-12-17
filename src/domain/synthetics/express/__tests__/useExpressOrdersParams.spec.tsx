import { act, waitFor } from "@testing-library/react";
import { zeroAddress } from "viem";
import { expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import {
  selectIsExpressTransactionAvailable,
  selectUnavailableGasPaymentTokens,
} from "context/SyntheticsStateContext/selectors/expressSelectors";
import { estimateWalletBatchOrderTxnCost } from "domain/synthetics/orders/sendBatchOrderTxn";
import { renderHookProbe } from "domain/testUtils/renderHookProbe";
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

it("waits for the Classic gas of a wallet out of the fee token, estimates it again with the permit signed for the pay token and for a batch that gains an order, and keeps it through a failed estimate TRD-323", async () => {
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
    gasPaymentValidations: { isOutGasTokenBalance: true, isGasPaymentTokenBalanceLoaded: true },
    classicExecutionFeeAmount: CLASSIC_EXECUTION_FEE,
  };
  let finishFirstEstimate!: () => void;
  const firstEstimate = new Promise<void>((resolve) => (finishFirstEstimate = resolve));
  // like the node: without an allowance or a permit for the pay token the send reverts and has no gas estimate
  vi.mocked(estimateWalletBatchOrderTxnCost).mockImplementation(async ({ tokenPermits }) => {
    await firstEstimate;
    return tokenPermits?.some((permit) => permit.token === USDC.address) ? { gasCost: GAS_COST } : undefined;
  });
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

  finishFirstEstimate();
  await waitFor(() => expect(result.current.isLoading).toBe(false));
  expect(result.current.expressParams).toMatchObject({ classicExecutionFeeAmount: CLASSIC_EXECUTION_FEE });
  expect(result.current.expressParams?.classicTxnCost).toBeUndefined();

  rerender({ orderParams: batch, classicTokenPermits: [permit] });
  await waitFor(() => expect(result.current.expressParams?.classicTxnCost).toEqual({ gasCost: GAS_COST }));
  expect(getExpressParamsRequest(result.current.expressParams!)).toMatchObject({ chainId: ARBITRUM, account: ACCOUNT });

  let finishTwoOrdersEstimate!: () => void;
  const twoOrdersEstimate = new Promise<void>((resolve) => (finishTwoOrdersEstimate = resolve));
  vi.mocked(estimateWalletBatchOrderTxnCost).mockImplementation(async () => {
    await twoOrdersEstimate;
    return { gasCost: 2n * GAS_COST };
  });
  rerender({ orderParams: batchOfTwoOrders, classicTokenPermits: [permit] });
  await waitFor(() => expect(result.current).toMatchObject({ isLoading: true, expressParams: undefined }));
  finishTwoOrdersEstimate();
  await waitFor(() => expect(result.current.expressParams?.classicTxnCost).toEqual({ gasCost: 2n * GAS_COST }));

  // the permit is used up: the estimate reverts without an allowance
  vi.mocked(estimateWalletBatchOrderTxnCost).mockResolvedValue(undefined);
  const estimates = vi.mocked(estimateWalletBatchOrderTxnCost).mock.results;
  const estimatesBefore = estimates.length;
  rerender({ orderParams: batchOfTwoOrders, classicTokenPermits: [] });
  await waitFor(() => expect(estimates.length).toBeGreaterThan(estimatesBefore));
  await act(() => Promise.all(estimates.map((estimate) => estimate.value)));
  expect(result.current.expressParams?.classicTxnCost).toEqual({ gasCost: 2n * GAS_COST });
});

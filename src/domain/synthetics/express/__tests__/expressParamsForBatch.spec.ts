import { type JsonRpcProvider, Wallet } from "ethers";
import { createPublicClient, custom, maxUint256, zeroHash } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import type { ExpressTxnParams } from "domain/synthetics/express";
import { sendBatchOrderTxn } from "domain/synthetics/orders/sendBatchOrderTxn";
import * as simulation from "domain/synthetics/orders/simulation";
import { MOCK_GAS_LIMITS } from "domain/testUtils/mockChainData";
import { createMockSubaccount } from "domain/testUtils/mockSubaccount";
import type { TokenData, TokensData } from "domain/tokens";
import {
  applyMinimalBuffer,
  applyValidMinimalBuffer,
  getMaxAvailableTokenAmount,
} from "domain/tokens/useMaxAvailableAmount";
import { EXPRESS_EXTERNAL_CALLS_MISMATCH_ERROR } from "lib/errors/customErrors";
import * as gas from "lib/gas/gasPrice";
import { expandDecimals, USD_DECIMALS } from "lib/numbers";
import * as rpc from "lib/rpc";
import * as relay from "lib/transactions/sendExpressTransaction";
import type { WalletSigner } from "lib/wallets";
import * as signing from "lib/wallets/signing";
import * as walletConfig from "lib/wallets/walletConfig";
import { getContract } from "sdk/configs/contracts";
import { getTokenBySymbol, getWrappedToken } from "sdk/configs/tokens";
import { mockExternalSwap } from "sdk/test/mock";
import { buildGlobalExpressParams, getRawRelayerParams } from "sdk/utils/express";
import { OrderType } from "sdk/utils/orders/types";
import {
  type BatchOrderTxnParams,
  buildIncreaseOrderPayload,
  buildUpdateOrderPayload,
  getBatchExternalCalls,
} from "sdk/utils/orderTransactions";

import {
  buildAndSignExpressBatchOrderTxn,
  estimateBatchExpressParams,
  getBatchExpressEstimatorParams,
} from "../expressOrderUtils";
import { getGasPaymentTokenAmountForMax, getGasPaymentTokenAmountWithoutSpikeBuffer } from "../feeBalance";
import { getMatchingExpressParamsPromise, getNextStepGasPaymentReserve } from "../useRelayerFeeHandler";

const ACCOUNT = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const ETH_MARKET = "0x70d95587d40A2caf56bd97485aB3Eec10Bee6336";
const USDC_USDT_MARKET = "0xB686BcB112660343E6d15BDb65297e110C8311c4";
const USDC = getTokenBySymbol(ARBITRUM, "USDC");
const USDT = getTokenBySymbol(ARBITRUM, "USDT");
const WETH = getWrappedToken(ARBITRUM);

// the reporter's case: 3,000 USDT goes through KyberSwap, 500 USDT through the GMX pool
function makeBatch(
  payUsd: number,
  route: "kyberSwap" | "pool" | "usdc",
  executionFeeAmount = expandDecimals(1, 14),
  payTokenAmount = expandDecimals(payUsd, USDT.decimals)
): BatchOrderTxnParams {
  return {
    createOrderParams: [
      buildIncreaseOrderPayload({
        chainId: ARBITRUM,
        receiver: ACCOUNT,
        executionFeeAmount,
        executionGasLimit: 3_000_000n,
        referralCode: undefined,
        uiFeeReceiver: undefined,
        allowedSlippage: 30,
        autoCancel: false,
        validFromTime: undefined,
        marketAddress: ETH_MARKET,
        indexTokenAddress: WETH.address,
        isLong: true,
        sizeDeltaUsd: expandDecimals(payUsd * 2, USD_DECIMALS),
        sizeDeltaInTokens: expandDecimals(payUsd * 2, WETH.decimals) / 3000n,
        acceptablePrice: expandDecimals(3000, USD_DECIMALS),
        triggerPrice: undefined,
        payTokenAddress: route === "usdc" ? USDC.address : USDT.address,
        payTokenAmount,
        swapPath: route === "pool" ? [USDC_USDT_MARKET] : [],
        collateralDeltaAmount: payTokenAmount,
        collateralTokenAddress: USDC.address,
        externalSwapQuote:
          route === "kyberSwap"
            ? mockExternalSwap({
                inToken: USDT,
                outToken: USDC,
                amountIn: payTokenAmount,
                amountOut: expandDecimals(payUsd, USDC.decimals),
                priceIn: expandDecimals(1, USD_DECIMALS),
                priceOut: expandDecimals(1, USD_DECIMALS),
                receiver: getContract(ARBITRUM, "OrderVault"),
              })
            : undefined,
        orderType: OrderType.MarketIncrease,
      }),
    ],
    updateOrderParams: [],
    cancelOrderParams: [],
  };
}

function makeExpressParams(estimatedBatch: BatchOrderTxnParams): ExpressTxnParams {
  return {
    isGmxAccount: false,
    relayParamsPayload: getRawRelayerParams({
      chainId: ARBITRUM,
      gasPaymentTokenAddress: USDC.address,
      relayerFeeTokenAddress: WETH.address,
      feeParams: { feeToken: USDC.address, feeAmount: expandDecimals(1, USDC.decimals), feeSwapPath: [ETH_MARKET] },
      externalCalls: getBatchExternalCalls(estimatedBatch),
      tokenPermits: [],
    }),
    gasPaymentParams: { relayerFeeTokenAddress: WETH.address, relayerFeeAmount: expandDecimals(1, 14) },
  } as ExpressTxnParams;
}

const kyberSwap3000 = makeBatch(3000, "kyberSwap");
const kyberSwap2000 = makeBatch(2000, "kyberSwap");
const pool500 = makeBatch(500, "pool");

const executionGasLimit = 3_000_000n;
const KEEP_GAS_WETH = 6_666_666_666_666_666n;
const cappedGasLimits = { ...MOCK_GAS_LIMITS, maxRelayFeeSwapUsd: expandDecimals(100, USD_DECIMALS) };
const createBatch = (gasPrice: bigint) => makeBatch(500, "usdc", (gasPrice + 30_000_000n) * executionGasLimit);

type EstimateOptions = {
  gasPrice?: bigint;
  bufferBps?: number;
  token?: typeof WETH;
  balance?: bigint;
  reservedGasPaymentTokenAmount?: bigint;
  allowance?: bigint;
  isGmxAccount?: boolean;
  gasLimits?: typeof MOCK_GAS_LIMITS;
};

function estimate(batchParams: BatchOrderTxnParams, options: EstimateOptions = {}) {
  const {
    gasPrice = 28_000_000n,
    bufferBps = 3000,
    token = WETH,
    balance = maxUint256,
    reservedGasPaymentTokenAmount,
    allowance = maxUint256,
    isGmxAccount = false,
    gasLimits = MOCK_GAS_LIMITS,
  } = options;
  const usd = expandDecimals(1, USD_DECIMALS);
  const balances = { walletBalance: isGmxAccount ? 0n : balance, gmxAccountBalance: isGmxAccount ? balance : 0n };
  const tokensData = {
    [WETH.address]: {
      ...WETH,
      prices: { minPrice: 3000n * usd, maxPrice: 3000n * usd },
      ...balances,
    },
    [USDC.address]: { ...USDC, prices: { minPrice: usd, maxPrice: usd }, ...balances },
  };
  return estimateBatchExpressParams({
    chainId: ARBITRUM,
    signer: { address: ACCOUNT, provider: { getNetwork: async () => ({ chainId: BigInt(ARBITRUM) }) } } as WalletSigner,
    provider: {} as JsonRpcProvider,
    batchParams,
    reservedGasPaymentTokenAmount,
    isGmxAccount,
    requireValidations: false,
    estimationMethod: "approximate",
    subaccount: undefined,
    orderChangeConfig: undefined,
    globalExpressParams: {
      ...buildGlobalExpressParams({
        chainId: ARBITRUM,
        gasLimits,
        gasPrice,
        bufferBps,
        tokensData,
        gasPaymentTokenAddress: token.address,
        marketsInfoData: {},
      }),
      findFeeSwapPath: (usdIn) => ({
        swapPath: [ETH_MARKET],
        swapSteps: [],
        tokenInAddress: USDC.address,
        tokenOutAddress: WETH.address,
        usdOut: usdIn,
        amountOut: usdIn / (3000n * 10n ** 12n),
        totalSwapPriceImpactDeltaUsd: 0n,
        totalSwapFeeUsd: 0n,
        totalFeesDeltaUsd: 0n,
      }),
      gasPaymentAllowanceData: { [token.address]: allowance },
    },
  });
}

describe("Express gas price spikes TRD-319", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    { gasPrice: 28_000_000n, bufferBps: 3000, extra: 37_800_000n },
    { gasPrice: 22_000_000n, bufferBps: 0, extra: 44_000_000n },
    { gasPrice: 1_960_000_000n, bufferBps: 3000, extra: 200_000_000n },
  ])(
    "signs both fees at $gasPrice wei without inflating the displayed estimate",
    async ({ gasPrice, bufferBps, extra }) => {
      const batchParams = createBatch(gasPrice);
      const expressParams = (await estimate(batchParams, { gasPrice, bufferBps }))!;
      const relayGas = bufferBps === 0 ? 950_000n : 1_235_000n;
      const maxPrice = gasPrice + extra;
      const bufferedRelayGas = bufferBps === 0 ? 1_045_000n : relayGas;
      expect(expressParams.executionFeeAmount).toBe(executionGasLimit * maxPrice);
      expect(expressParams.gasPaymentParams.relayerFeeAmount).toBe(bufferedRelayGas * maxPrice);
      expect(expressParams.relayParamsPayload.fee.feeAmount).toBe((executionGasLimit + bufferedRelayGas) * maxPrice);
      expect(expressParams.gasPaymentParams.feesWithoutSpikeBuffer).toEqual({
        gasPaymentTokenAmount: (executionGasLimit + relayGas) * gasPrice,
        totalRelayerFeeTokenAmount: (executionGasLimit + relayGas) * gasPrice,
      });
      const client = createPublicClient({ transport: custom({ request: async () => "0x01" }) });
      vi.spyOn(walletConfig, "getPublicClientWithRpc").mockReturnValue(client);
      const wallet = Wallet.createRandom();
      const signer = { address: wallet.address, signTypedData: wallet.signTypedData.bind(wallet) } as WalletSigner;
      const sign = vi.spyOn(signing, "signTypedData");
      vi.spyOn(relay, "sendExpressTransaction").mockResolvedValue({ taskId: "test", wait: vi.fn() });
      await sendBatchOrderTxn({
        chainId: ARBITRUM,
        signer,
        provider: {} as JsonRpcProvider,
        batchParams,
        expressParams,
        isGmxAccount: false,
        simulationParams: undefined,
        callback: undefined,
      });
      expect(sign.mock.calls[0][0].typedData.createOrderParamsList).toMatchObject([
        { numbers: { executionFee: executionGasLimit * maxPrice } },
      ]);
    }
  );

  it.each([
    { balance: KEEP_GAS_WETH + 200_000_000_000_000n },
    { allowance: KEEP_GAS_WETH + 200_000_000_000_000n },
    { balance: KEEP_GAS_WETH + 200_000_000_000_000n, allowance: 0n, isGmxAccount: true },
  ])("retains Express within the spending limit %o", async (options) => {
    const params = (await estimate(createBatch(28_000_000n), options))!;
    expect(params.gasPaymentValidations.isValid).toBe(true);
    expect(params.spikeBufferGasPrice).toBeGreaterThan(0n);
    expect(params.spikeBufferGasPrice).toBeLessThan(37_800_000n);
    expect(params.spikeBufferLimit).toBe(options.balance ? "balance" : "allowance");
    const full = (await estimate(createBatch(28_000_000n), { isGmxAccount: options.isGmxAccount }))!;
    expect(getGasPaymentTokenAmountForMax(params.gasPaymentParams)).toBe(full.gasPaymentParams.gasPaymentTokenAmount);
  });

  it.each([100, 5000])("protects the current order after Max from %i USDC", async (input) => {
    const options = { gasPrice: 70_000_000n, token: USDC, balance: 5_000_000_000n, gasLimits: cappedGasLimits };
    const batch = (usd: number, amount?: bigint) => makeBatch(usd, "usdc", 100_000_000n * executionGasLimit, amount);
    const { gasPaymentParams } = (await estimate(batch(input), options))!;
    const { maxAvailableAmount } = getMaxAvailableTokenAmount({
      chainId: ARBITRUM,
      fromTokenAddress: USDC.address,
      fromTokenBalance: options.balance,
      feeToken: gasPaymentParams.gasPaymentToken,
      feeTokenAmount: getGasPaymentTokenAmountForMax(gasPaymentParams),
      fallbackFeeTokenAmount: undefined,
      reserveToken: undefined,
    });
    const afterMax = (await estimate(batch(5000, maxAvailableAmount), {
      ...options,
      reservedGasPaymentTokenAmount: getNextStepGasPaymentReserve({
        feeTokenAddress: USDC.address,
        maxPayTokenAddress: USDC.address,
      }),
    }))!;
    expect(afterMax.gasPaymentValidations.isValid).toBe(true);
    expect(afterMax.executionFeeAmount).toBe(164_500_000n * executionGasLimit);
    expect(options.balance - maxAvailableAmount).toBe(
      applyValidMinimalBuffer(afterMax.gasPaymentParams.gasPaymentTokenAmount)
    );
  });

  it.each([{ balance: 154_154_000_000_000n }, { balance: 200_000_000_000_000n }, { allowance: 200_000_000_000_000n }])(
    "keeps the original fee when the reserve leaves no room for extra gas %o",
    async (options) => {
      const params = (await estimate(createBatch(28_000_000n), options))!;
      expect(params.gasPaymentValidations.isValid).toBe(true);
      expect(params.spikeBufferGasPrice).toBe(0n);
      expect(params.gasPaymentParams.gasPaymentTokenAmount).toBe(118_580_000_000_000n);
    }
  );

  it("reserves collateral first and skips the spike when the swap cap is unknown", async () => {
    const gasPrice = 70_000_000n;
    const batch = createBatch(gasPrice);
    const options = { gasPrice, token: USDC, balance: 501_800_000n, reservedGasPaymentTokenAmount: 0n };
    const limited = (await estimate(batch, { ...options, gasLimits: cappedGasLimits }))!;
    expect(limited.gasPaymentValidations.isValid).toBe(true);
    expect(limited.spikeBufferGasPrice).toBeGreaterThan(0n);
    expect(limited.gasPaymentParams.gasPaymentTokenAmount).toBeLessThanOrEqual(1_384_616n);
    expect((await estimate(batch, options))?.spikeBufferGasPrice).toBe(0n);
  });

  it.each([
    { payer: "wallet USDC", token: USDC, isGmxAccount: false },
    { payer: "GMX Account USDC", token: USDC, isGmxAccount: true },
    { payer: "wallet WETH", token: WETH, isGmxAccount: false },
    { payer: "GMX Account WETH", token: WETH, isGmxAccount: true },
  ])(
    "keeps open, stop loss, take profit and close on Express wherever the release fee fits ($payer)",
    async ({ token, isGmxAccount }) => {
      const gasPrice = 50_000_000n;
      const executionFee = (gasPrice + 30_000_000n) * executionGasLimit;
      const steps = [makeBatch(100, "usdc", executionFee), ...Array(3).fill(makeBatch(100, "usdc", executionFee, 0n))];
      const options = { gasPrice, token, gasLimits: cappedGasLimits, isGmxAccount };
      const usdToToken = (cents: bigint) =>
        (cents * 10n ** BigInt(token.decimals)) / (token === WETH ? 300_000n : 100n);
      const collateral = token === USDC ? 100_000_000n : 0n;
      let buffered = 0;

      for (let spareCents = 50n; spareCents <= 6000n; spareCents += 50n) {
        let release = collateral + usdToToken(spareCents);
        let branch = release;
        let releasePasses = true;
        let branchPasses = true;
        for (const batch of steps) {
          const { gasPaymentParams, gasPaymentValidations, spikeBufferGasPrice } = (await estimate(batch, {
            ...options,
            balance: branch,
          }))!;
          const spent = gasPaymentParams.gasPaymentTokenAsCollateralAmount;
          const releaseFee = getGasPaymentTokenAmountWithoutSpikeBuffer(gasPaymentParams);
          releasePasses = releasePasses && release >= spent + applyMinimalBuffer(releaseFee);
          release -= spent + releaseFee;
          branchPasses = branchPasses && gasPaymentValidations.isValid;
          branch -= spent + gasPaymentParams.gasPaymentTokenAmount;
          if ((spikeBufferGasPrice ?? 0n) > 0n) buffered++;
        }
        expect(releasePasses && !branchPasses, `spare ${spareCents} cents`).toBe(false);
      }

      expect(buffered).toBeGreaterThan(0);
    }
  );

  it.each([false, true])(
    "spends only gas token above the Keep gas reserve unless Max is used (GMX Account %s)",
    async (isGmxAccount) => {
      const gasPrice = 50_000_000n;
      const balance = 200_000_000n;
      const options = { gasPrice, token: USDC, gasLimits: cappedGasLimits, isGmxAccount, balance };
      const batch = (amount?: bigint) => makeBatch(100, "usdc", (gasPrice + 30_000_000n) * executionGasLimit, amount);
      const { gasPaymentParams } = (await estimate(batch(), options))!;
      const fullFee = getGasPaymentTokenAmountForMax(gasPaymentParams);
      const { keepGasAmount, maxAvailableAmount, reserveAmount } = getMaxAvailableTokenAmount({
        chainId: ARBITRUM,
        fromTokenAddress: USDC.address,
        fromTokenBalance: balance,
        feeToken: gasPaymentParams.gasPaymentToken,
        feeTokenAmount: fullFee,
        fallbackFeeTokenAmount: undefined,
        reserveFeeTokenAmount: getGasPaymentTokenAmountWithoutSpikeBuffer(gasPaymentParams),
        reserveToken: gasPaymentParams.gasPaymentToken,
      });
      expect(reserveAmount).toBe(expandDecimals(20, USDC.decimals));

      const afterKeepGas = (await estimate(batch(keepGasAmount), options))!;
      expect(afterKeepGas.gasPaymentParams.gasPaymentTokenAmount).toBe(fullFee);

      for (let amount = keepGasAmount!; amount <= maxAvailableAmount; amount += 1_000_000n) {
        const params = (await estimate(batch(amount), options))!;
        const fee = params.gasPaymentParams.gasPaymentTokenAmount;
        expect(
          fee === getGasPaymentTokenAmountWithoutSpikeBuffer(params.gasPaymentParams) ||
            balance - amount - fee >= reserveAmount!
        ).toBe(true);
      }

      const afterMax = (await estimate(batch(maxAvailableAmount), {
        ...options,
        reservedGasPaymentTokenAmount: getNextStepGasPaymentReserve({
          feeTokenAddress: USDC.address,
          maxPayTokenAddress: USDC.address,
        }),
      }))!;
      expect(afterMax.gasPaymentParams.gasPaymentTokenAmount).toBe(fullFee);
      expect(
        getNextStepGasPaymentReserve({
          feeTokenAddress: USDC.address,
          nextStepGasPaymentParams: gasPaymentParams,
        })
      ).toBeUndefined();
    }
  );

  it.each([false, true])(
    "leaves the second USDG step its fee without reducing Max (GMX Account %s)",
    async (isGmxAccount) => {
      const gasPrice = 50_000_000n;
      const batch = createBatch(gasPrice);
      const options = { gasPrice, token: USDC, gasLimits: cappedGasLimits, isGmxAccount };
      const full = (await estimate(batch, options))!;
      const conversion = (await estimate(batch, {
        ...options,
        balance: 502_600_000n,
        reservedGasPaymentTokenAmount: 1_300_000n,
      }))!;
      expect(conversion.gasPaymentValidations.isValid).toBe(true);
      expect(conversion.spikeBufferGasPrice).toBeGreaterThan(0n);
      expect(conversion.gasPaymentParams.gasPaymentTokenAmount).toBeLessThanOrEqual(1_300_000n);
      expect(getGasPaymentTokenAmountForMax(conversion.gasPaymentParams)).toBe(
        full.gasPaymentParams.gasPaymentTokenAmount
      );
    }
  );

  it.each([false, true])(
    "keeps the order affordable when gas rises 20% after conversion (GMX Account %s)",
    async (isGmxAccount) => {
      const balance = 103_500_000n;
      const batch = (price: bigint) => makeBatch(100, "usdc", (price + 30_000_000n) * executionGasLimit);
      const options = { token: USDC, gasLimits: cappedGasLimits, gasPrice: 70_000_000n, isGmxAccount };
      const order = (await estimate(batch(options.gasPrice), { ...options, balance }))!;
      const reserve = getNextStepGasPaymentReserve({
        feeTokenAddress: USDC.address,
        nextStepGasPaymentParams: order.gasPaymentParams,
        maxPayTokenAddress: USDC.address,
      });
      expect(
        getNextStepGasPaymentReserve({
          feeTokenAddress: WETH.address,
          nextStepGasPaymentParams: order.gasPaymentParams,
          maxPayTokenAddress: USDC.address,
        })
      ).toBeUndefined();
      const conversion = (await estimate(batch(options.gasPrice), {
        ...options,
        balance,
        reservedGasPaymentTokenAmount: reserve,
      }))!;
      const remaining = balance - 100_000_000n - conversion.gasPaymentParams.gasPaymentTokenAmount;
      const nextPrice = 84_000_000n;
      const nextOrder = (await estimate(batch(nextPrice), { ...options, gasPrice: nextPrice }))!;
      expect(remaining).toBeGreaterThanOrEqual(
        applyMinimalBuffer(getGasPaymentTokenAmountWithoutSpikeBuffer(nextOrder.gasPaymentParams))
      );
      expect(conversion.gasPaymentValidations.isValid).toBe(true);
      expect(conversion.spikeBufferGasPrice).toBe(0n);
    }
  );

  it("limits the USDC fee swap for a 30-part TWAP", async () => {
    const gasPrice = 150_000_000n;
    const batch = createBatch(gasPrice);
    batch.createOrderParams = Array(30).fill(batch.createOrderParams[0]);
    const params = (await estimate(batch, { gasPrice, token: USDC, gasLimits: cappedGasLimits }))!;
    expect(params.spikeBufferGasPrice).toBeGreaterThan(0n);
    expect(params.spikeBufferGasPrice).toBeLessThan(200_000_000n);
    expect(params.relayParamsPayload.fee.feeAmount).toBeLessThanOrEqual(99_000_000n);
    expect(params.spikeBufferLimit).toBe("swap");
    const noRoom = (await estimate(batch, {
      gasPrice,
      token: USDC,
      gasLimits: cappedGasLimits,
      balance: 15_000_000_000n,
    }))!;
    expect(noRoom.spikeBufferGasPrice).toBe(0n);
    expect(getGasPaymentTokenAmountForMax(noRoom.gasPaymentParams)).toBe(params.relayParamsPayload.fee.feeAmount);
  });

  it("does not buffer an update-only batch", async () => {
    const update = buildUpdateOrderPayload({
      chainId: ARBITRUM,
      indexTokenAddress: WETH.address,
      orderKey: zeroHash,
      orderType: OrderType.LimitIncrease,
      sizeDeltaUsd: 0n,
      triggerPrice: 0n,
      acceptablePrice: 0n,
      minOutputAmount: 0n,
      autoCancel: false,
      validFromTime: 0n,
      decreasePositionSwapType: 0,
      executionFeeTopUp: 100_000_000_000_000n,
      executionGasLimit,
    });
    const params = (await estimate({ createOrderParams: [], updateOrderParams: [update], cancelOrderParams: [] }))!;
    expect(params.spikeBufferGasPrice).toBe(0n);
    expect(params.executionFeeAmount).toBe(10_000_000_000_000n);
  });
});

describe("Express params estimated for another order TRD-39", () => {
  it.each([
    { name: "its own batch", estimatedBatch: kyberSwap3000, batch: kyberSwap3000, isSigned: true },
    { name: "KyberSwap 3000 -> pool 500", estimatedBatch: kyberSwap3000, batch: pool500, isSigned: false },
    { name: "KyberSwap 3000 -> KyberSwap 2000", estimatedBatch: kyberSwap3000, batch: kyberSwap2000, isSigned: false },
    { name: "pool 500 -> KyberSwap 3000", estimatedBatch: pool500, batch: kyberSwap3000, isSigned: false },
  ])(
    "signs relay params only for the batch they were estimated for: $name",
    async ({ estimatedBatch, batch, isSigned }) => {
      const expressParams = makeExpressParams(estimatedBatch);

      const txn = buildAndSignExpressBatchOrderTxn({
        chainId: ARBITRUM,
        batchParams: batch,
        spikeBufferGasPrice: expressParams.spikeBufferGasPrice,
        relayParamsPayload: expressParams.relayParamsPayload,
        relayerFeeTokenAddress: expressParams.gasPaymentParams.relayerFeeTokenAddress,
        relayerFeeAmount: expressParams.gasPaymentParams.relayerFeeAmount,
        subaccount: undefined,
        signer: { address: ACCOUNT } as WalletSigner,
        isGmxAccount: false,
        emptySignature: true,
      });

      if (isSigned) {
        await expect(txn).resolves.toMatchObject({ to: getContract(ARBITRUM, "GelatoRelayRouter") });
      } else {
        await expect(txn).rejects.toThrow(EXPRESS_EXTERNAL_CALLS_MISMATCH_ERROR);
      }
    }
  );

  it("discards a conversion estimate made before the order fee was reserved TRD-319", async () => {
    const params = await getMatchingExpressParamsPromise({
      fastExpressPromise: Promise.resolve(makeExpressParams(pool500)),
      asyncExpressPromise: undefined,
      isAsyncEnabled: false,
      isGmxAccount: false,
      batchExternalCalls: getBatchExternalCalls(pool500),
      reservedGasPaymentTokenAmount: 1_300_000n,
    });
    expect(params).toBeUndefined();
  });

  it.each([
    {
      name: "old swap first, edited order later",
      fast: () => Promise.resolve(makeExpressParams(kyberSwap3000)),
      async: () =>
        new Promise<ExpressTxnParams>((resolve) => setTimeout(() => resolve(makeExpressParams(pool500)), 10)),
      expected: pool500,
    },
    {
      name: "old swap only",
      fast: () => Promise.resolve(makeExpressParams(kyberSwap3000)),
      async: () => Promise.resolve(makeExpressParams(kyberSwap3000)),
      expected: undefined,
    },
  ])("submits only the estimate made for the edited order: $name", async ({ fast, async, expected }) => {
    const expressParams = await getMatchingExpressParamsPromise({
      fastExpressPromise: fast(),
      asyncExpressPromise: async(),
      isAsyncEnabled: true,
      isGmxAccount: false,
      batchExternalCalls: getBatchExternalCalls(pool500),
    });

    expect(expressParams?.relayParamsPayload.externalCalls).toEqual(
      expected ? getBatchExternalCalls(expected) : undefined
    );
  });
});

it("passes the Classic execution fee of the batch, which keeps the priority allowance that Express leaves out TRD-323", () => {
  const ethPrice = expandDecimals(3000, USD_DECIMALS);
  const params = getBatchExpressEstimatorParams({
    signer: { address: ACCOUNT } as WalletSigner,
    batchParams: pool500,
    gasLimits: MOCK_GAS_LIMITS,
    gasPaymentToken: USDC as TokenData,
    isGmxAccount: false,
    chainId: ARBITRUM,
    tokensData: { [WETH.address]: { ...WETH, prices: { minPrice: ethPrice, maxPrice: ethPrice } } } as TokensData,
  });

  expect(params?.classicExecutionFeeAmount).toBe(expandDecimals(1, 14));
  expect(params?.executionFeeAmount).toBeLessThan(expandDecimals(1, 14));
});

describe("order admission after simulation", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each(["classic", "express", "1CT"] as const)("does not prompt or broadcast a stale %s order", async (mode) => {
    const entered = Promise.withResolvers<void>();
    const simulated = Promise.withResolvers<void>();
    vi.spyOn(simulation, "simulateExecution").mockImplementation(async () => {
      entered.resolve();
      await simulated.promise;
    });
    const provider = {} as JsonRpcProvider;
    vi.spyOn(rpc, "getProvider").mockReturnValue(provider);
    vi.spyOn(gas, "getGasPrice").mockResolvedValue({ gasPrice: 1n });
    const client = createPublicClient({ transport: custom({ request: async () => "0x186a0" }) });
    vi.spyOn(walletConfig, "getPublicClientWithRpc").mockReturnValue(client);
    const broadcast = vi.spyOn(relay, "sendExpressTransaction").mockRejectedValue(new Error("unexpected relay"));
    const sendTransaction = vi.fn().mockResolvedValue({ hash: "0x1234" });
    const signTypedData = vi.fn().mockRejectedValue(new Error("unexpected signature"));
    const signer = { address: ACCOUNT, sendTransaction, signTypedData } as unknown as WalletSigner;
    const express = makeExpressParams(pool500);
    express.gasPaymentValidations = {
      isGasPaymentTokenBalanceLoaded: true,
      isOutGasTokenBalance: false,
      needGasPaymentTokenApproval: false,
      isValid: true,
    };
    const oneClickSign = vi.fn().mockRejectedValue(new Error("unexpected 1CT signature"));
    if (mode === "1CT") {
      const subaccount = createMockSubaccount();
      express.subaccount = {
        ...subaccount,
        signer: { address: subaccount.address, signTypedData: oneClickSign, signMessage: vi.fn() },
      };
    }
    let active = true;
    const sent = sendBatchOrderTxn({
      chainId: ARBITRUM,
      signer,
      provider,
      batchParams: pool500,
      isGmxAccount: false,
      expressParams: mode === "classic" ? undefined : express,
      simulationParams: { tokensData: {}, blockTimestampData: undefined },
      callback: undefined,
      validateSubmission: () => {
        if (!active) throw new Error("session changed");
      },
    });
    await entered.promise;
    active = false;
    simulated.resolve();
    await expect(sent).rejects.toThrow("session changed");
    expect(sendTransaction).not.toHaveBeenCalled();
    expect(signTypedData).not.toHaveBeenCalled();
    expect(oneClickSign).not.toHaveBeenCalled();
    expect(broadcast).not.toHaveBeenCalled();
  });
});

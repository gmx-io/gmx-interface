import { decodeFunctionData, type Hex, type ReplacementReason } from "viem";
import { describe, expect, it, vi } from "vitest";

import { getAbi } from "abis/getAbi";
import type { GmxSdk } from "clients/v1";
import { ARBITRUM_SEPOLIA } from "configs/chainIds";
import { getContract } from "configs/contracts";
import { ORDER_CHANGE_DELAY_KEY, orderTypeKey } from "configs/dataStore";
import { NATIVE_TOKEN_ADDRESS } from "configs/tokens";
import { DecreasePositionSwapType, OrderType } from "utils/orders/types";
import type { Token, TokenData } from "utils/tokens/types";

import { cancelOrdersTxn } from "../cancelOrdersTxn";
import {
  createIncreaseOrderTxn,
  type SecondaryCancelOrderParams,
  type SecondaryUpdateOrderParams,
} from "../createIncreaseOrderTxn";
import { updateOrderTxn } from "../updateOrderTxn";

const LIMIT_KEY = "0x1111111111111111111111111111111111111111111111111111111111111111";
const MARKET_KEY = "0x2222222222222222222222222222222222222222222222222222222222222222";
// 500k gas of applyOrderUpdate at 1 gwei
const GAS_PRICE = 10n ** 9n;
const APPLY_FEE = 500_000n * GAS_PRICE;
const STOP_LOSS_KEY = "0x3333333333333333333333333333333333333333333333333333333333333333";

function makeSdk(delay: bigint, receiptStatus: "success" | "reverted" = "success", replacement?: ReplacementReason) {
  const storedValues: Record<string, bigint> = {
    [ORDER_CHANGE_DELAY_KEY]: delay,
    [orderTypeKey(LIMIT_KEY)]: BigInt(OrderType.LimitDecrease),
    [orderTypeKey(MARKET_KEY)]: BigInt(OrderType.MarketDecrease),
    [orderTypeKey(STOP_LOSS_KEY)]: BigInt(OrderType.StopLossDecrease),
  };
  const callContract = vi.fn(
    async (_router: string, _abi: unknown, _method: string, _params: [Hex[]], _opts?: unknown) => "0xhash"
  );
  const sdk = {
    chainId: ARBITRUM_SEPOLIA,
    callContract,
    config: {},
    utils: {
      getGasLimits: async () => ({
        estimatedGasFeeBaseAmount: 0n,
        estimatedGasFeePerOraclePrice: 0n,
        estimatedFeeMultiplierFactor: 10n ** 30n,
      }),
      getGasPrice: async () => GAS_PRICE,
    },
    tokens: {
      getTokensData: async () => ({
        tokensData: {
          [NATIVE_TOKEN_ADDRESS]: { decimals: 18, prices: { minPrice: 10n ** 36n, maxPrice: 10n ** 36n } },
        },
      }),
    },
    publicClient: {
      waitForTransactionReceipt: async ({
        onReplaced,
      }: {
        onReplaced?: (r: { reason: ReplacementReason }) => void;
      }) => {
        if (replacement) onReplaced?.({ reason: replacement });
        return { status: receiptStatus };
      },
    },
    executeMulticall: async (request: { dataStore: { calls: Record<string, { params: [string] }> } }) => ({
      data: {
        dataStore: Object.fromEntries(
          Object.entries(request.dataStore.calls).map(([callKey, call]) => [
            callKey,
            { returnValues: [storedValues[call.params[0]]] },
          ])
        ),
      },
    }),
  } as unknown as GmxSdk;

  // [router, cancelled or updated order keys] per transaction
  const getSentTxns = () =>
    callContract.mock.calls.map(([router, , , [multicall]]) => [
      router,
      multicall.flatMap((data) => {
        const { functionName, args } = decodeFunctionData({ abi: getAbi(ARBITRUM_SEPOLIA, "ExchangeRouter"), data });

        return functionName === "cancelOrder" || functionName === "updateOrder" ? [args[0]] : [];
      }),
    ]);

  const getSentValues = () => callContract.mock.calls.map(([, , , , opts]) => (opts as { value: bigint }).value);

  return { sdk, getSentTxns, getSentValues };
}

const EXCHANGE_ROUTER = getContract(ARBITRUM_SEPOLIA, "ExchangeRouter");
const ORDER_CHANGE_ROUTER = getContract(ARBITRUM_SEPOLIA, "OrderChangeRouter");

describe("SDK v1 cancels and edits while the order change delay is on", () => {
  it("cancels a delayed order type through OrderChangeRouter after the other cancels", async () => {
    const { sdk, getSentTxns } = makeSdk(300n);

    await cancelOrdersTxn(sdk, { orderKeys: [LIMIT_KEY, MARKET_KEY] });

    expect(getSentTxns()).toEqual([
      [EXCHANGE_ROUTER, [MARKET_KEY]],
      [ORDER_CHANGE_ROUTER, [LIMIT_KEY]],
    ]);
  });

  it("keeps all cancels on ExchangeRouter while the delay is 0", async () => {
    const { sdk, getSentTxns } = makeSdk(0n);

    await cancelOrdersTxn(sdk, { orderKeys: [LIMIT_KEY, MARKET_KEY] });

    expect(getSentTxns()).toEqual([[EXCHANGE_ROUTER, [LIMIT_KEY, MARKET_KEY]]]);
  });

  it.each([
    { delay: 300n, router: ORDER_CHANGE_ROUTER },
    { delay: 0n, router: EXCHANGE_ROUTER },
  ])("edits a delayed order type through $router with delay $delay", async ({ delay, router }) => {
    const { sdk, getSentTxns, getSentValues } = makeSdk(delay);

    await updateOrderTxn(sdk, {
      orderKey: LIMIT_KEY,
      orderType: OrderType.LimitDecrease,
      indexToken: { address: getContract(ARBITRUM_SEPOLIA, "NATIVE_TOKEN"), decimals: 18 } as Token,
      sizeDeltaUsd: 1n,
      triggerPrice: 1n,
      acceptablePrice: 1n,
      minOutputAmount: 0n,
      decreasePositionSwapType: DecreasePositionSwapType.NoSwap,
      autoCancel: false,
    });

    expect(getSentTxns()).toEqual([[router, [LIMIT_KEY]]]);
    // a delayed edit tops the order's fee up by what the keeper takes to apply it
    expect(getSentValues()).toEqual([router === ORDER_CHANGE_ROUTER ? APPLY_FEE : undefined]);
  });

  it.each([
    { receiptStatus: "success" as const, replacement: undefined, routers: [EXCHANGE_ROUTER, ORDER_CHANGE_ROUTER] },
    { receiptStatus: "reverted" as const, replacement: undefined, routers: [EXCHANGE_ROUTER] },
    {
      receiptStatus: "success" as const,
      replacement: "repriced" as const,
      routers: [EXCHANGE_ROUTER, ORDER_CHANGE_ROUTER],
    },
    { receiptStatus: "success" as const, replacement: "cancelled" as const, routers: [EXCHANGE_ROUTER] },
    { receiptStatus: "success" as const, replacement: "replaced" as const, routers: [EXCHANGE_ROUTER] },
  ])(
    "sends the delayed TP/SL changes of an increase after its $receiptStatus order, replacement $replacement",
    async ({ receiptStatus, replacement, routers }) => {
      const { sdk, getSentTxns, getSentValues } = makeSdk(300n, receiptStatus, replacement);
      const indexToken = { address: getContract(ARBITRUM_SEPOLIA, "NATIVE_TOKEN"), decimals: 18 } as TokenData;
      const secondary = { indexToken, account: LIMIT_KEY.slice(0, 42), executionFee: 7n };

      await createIncreaseOrderTxn({
        sdk,
        createIncreaseOrderParams: {
          account: secondary.account,
          marketAddress: secondary.account,
          initialCollateralAddress: secondary.account,
          targetCollateralAddress: secondary.account,
          initialCollateralAmount: 1n,
          collateralDeltaAmount: 1n,
          swapPath: [],
          sizeDeltaUsd: 1n,
          sizeDeltaInTokens: 1n,
          acceptablePrice: 1n,
          triggerPrice: undefined,
          isLong: true,
          orderType: OrderType.MarketIncrease,
          executionFee: 100n,
          allowedSlippage: 0,
          skipSimulation: true,
          referralCode: undefined,
          indexToken,
          tokensData: {},
        },
        cancelOrderParams: [
          { ...secondary, orderKey: MARKET_KEY },
          { ...secondary, orderKey: LIMIT_KEY },
        ] as unknown as SecondaryCancelOrderParams[],
        updateOrderParams: [
          {
            ...secondary,
            orderKey: STOP_LOSS_KEY,
            orderType: OrderType.StopLossDecrease,
            sizeDeltaUsd: 1n,
            triggerPrice: 1n,
            acceptablePrice: 1n,
            minOutputAmount: 0n,
            autoCancel: false,
            decreasePositionSwapType: DecreasePositionSwapType.NoSwap,
          },
        ] as unknown as SecondaryUpdateOrderParams[],
      });

      expect(getSentTxns()).toEqual(
        [
          [EXCHANGE_ROUTER, [MARKET_KEY]],
          [ORDER_CHANGE_ROUTER, [LIMIT_KEY, STOP_LOSS_KEY]],
        ].filter(([router]) => routers.includes(router as string))
      );
      // the increase pays only its own fee, the request pays the edit's
      expect(getSentValues()).toEqual([100n, 7n + APPLY_FEE].slice(0, routers.length));
    }
  );
});

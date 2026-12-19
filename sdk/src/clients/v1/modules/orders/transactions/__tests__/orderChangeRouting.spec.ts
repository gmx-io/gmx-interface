import { decodeFunctionData, type Hex, type ReplacementReason } from "viem";
import { describe, expect, it, vi } from "vitest";

import { getAbi } from "abis/getAbi";
import type { GmxSdk } from "clients/v1";
import { ARBITRUM_SEPOLIA } from "configs/chainIds";
import { getContract } from "configs/contracts";
import { ORDER_CHANGE_DELAY_KEY, orderTypeKey } from "configs/dataStore";
import { NATIVE_TOKEN_ADDRESS } from "configs/tokens";
import { DecreasePositionSwapType, OrderType } from "utils/orders/types";
import type { Token, TokenData, TokensData } from "utils/tokens/types";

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
const TAKE_PROFIT_KEY = "0x4444444444444444444444444444444444444444444444444444444444444444";
const NATIVE_TOKEN_DATA = {
  [NATIVE_TOKEN_ADDRESS]: { decimals: 18, prices: { minPrice: 10n ** 36n, maxPrice: 10n ** 36n } },
} as unknown as TokensData;

function makeSdk(delay: bigint, receiptStatus: "success" | "reverted" = "success", replacement?: ReplacementReason) {
  const storedValues: Record<string, bigint> = {
    [ORDER_CHANGE_DELAY_KEY]: delay,
    [orderTypeKey(LIMIT_KEY)]: BigInt(OrderType.LimitDecrease),
    [orderTypeKey(MARKET_KEY)]: BigInt(OrderType.MarketDecrease),
    [orderTypeKey(STOP_LOSS_KEY)]: BigInt(OrderType.StopLossDecrease),
    [orderTypeKey(TAKE_PROFIT_KEY)]: BigInt(OrderType.LimitDecrease),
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
      getTokensData: vi.fn(async () => ({ tokensData: NATIVE_TOKEN_DATA })),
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

  // what each transaction's payload moves into the order vault: it must be what it pays
  const getSentWnt = () =>
    callContract.mock.calls.map(([, , , [multicall]]) =>
      multicall.reduce((total, data) => {
        const { functionName, args } = decodeFunctionData({ abi: getAbi(ARBITRUM_SEPOLIA, "ExchangeRouter"), data });

        return functionName === "sendWnt" ? total + (args[1] as bigint) : total;
      }, 0n)
    );

  return { sdk, getSentTxns, getSentValues, getSentWnt, callContract };
}

function increaseWithTpSlChanges(
  sdk: GmxSdk,
  { tokensData = NATIVE_TOKEN_DATA, withEdits = true }: { tokensData?: TokensData; withEdits?: boolean } = {}
) {
  const indexToken = { address: getContract(ARBITRUM_SEPOLIA, "NATIVE_TOKEN"), decimals: 18 } as TokenData;
  const secondary = { indexToken, account: LIMIT_KEY.slice(0, 42), executionFee: 7n };
  const update = {
    ...secondary,
    orderType: OrderType.StopLossDecrease,
    sizeDeltaUsd: 1n,
    triggerPrice: 1n,
    acceptablePrice: 1n,
    minOutputAmount: 0n,
    autoCancel: false,
    decreasePositionSwapType: DecreasePositionSwapType.NoSwap,
  };

  return createIncreaseOrderTxn({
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
      tokensData,
    },
    cancelOrderParams: [
      { ...secondary, orderKey: MARKET_KEY },
      { ...secondary, orderKey: LIMIT_KEY },
    ] as unknown as SecondaryCancelOrderParams[],
    updateOrderParams: (withEdits
      ? [
          { ...update, orderKey: STOP_LOSS_KEY },
          { ...update, orderKey: TAKE_PROFIT_KEY, orderType: OrderType.LimitDecrease },
        ]
      : []) as unknown as SecondaryUpdateOrderParams[],
  });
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
    const { sdk, getSentTxns, getSentValues, getSentWnt } = makeSdk(delay);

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
    expect(getSentWnt()).toEqual([router === ORDER_CHANGE_ROUTER ? APPLY_FEE : 0n]);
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
      const { sdk, getSentTxns, getSentValues, getSentWnt } = makeSdk(300n, receiptStatus, replacement);

      await increaseWithTpSlChanges(sdk);

      expect(getSentTxns()).toEqual(
        [
          [EXCHANGE_ROUTER, [MARKET_KEY]],
          [ORDER_CHANGE_ROUTER, [LIMIT_KEY, STOP_LOSS_KEY, TAKE_PROFIT_KEY]],
        ].filter(([router]) => routers.includes(router as string))
      );
      // the increase pays only its own fee, the request pays each edit's with its apply fee
      expect(getSentValues()).toEqual([100n, 2n * (7n + APPLY_FEE)].slice(0, routers.length));
      expect(getSentWnt()).toEqual(getSentValues());
      expect(sdk.tokens.getTokensData).not.toHaveBeenCalled();
    }
  );
  it("reads the native token itself when the caller's tokens data lacks it TRD-362", async () => {
    const { sdk, getSentValues } = makeSdk(300n);

    await increaseWithTpSlChanges(sdk, { tokensData: {} });

    expect(getSentValues()).toEqual([100n, 2n * (7n + APPLY_FEE)]);
  });
  it.each([
    { name: "with delayed TP/SL edits", withEdits: true, sends: 0 },
    { name: "with only delayed cancels", withEdits: false, sends: 2 },
  ])("sends an increase $name when the apply fee can't be read only if it needs none TRD-362", async (row) => {
    const { sdk, callContract } = makeSdk(300n);
    sdk.utils.getGasPrice = async () => {
      throw new Error("rpc down");
    };

    const sent = increaseWithTpSlChanges(sdk, { withEdits: row.withEdits });

    await (row.sends ? expect(sent).resolves.not.toThrow() : expect(sent).rejects.toThrow());
    expect(callContract).toHaveBeenCalledTimes(row.sends);
  });
});

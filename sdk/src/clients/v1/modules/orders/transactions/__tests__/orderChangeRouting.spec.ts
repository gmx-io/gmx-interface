import { decodeFunctionData, type Hex } from "viem";
import { describe, expect, it, vi } from "vitest";

import { getAbi } from "abis/getAbi";
import type { GmxSdk } from "clients/v1";
import { ARBITRUM_SEPOLIA } from "configs/chainIds";
import { getContract } from "configs/contracts";
import { ORDER_CHANGE_DELAY_KEY, orderTypeKey } from "configs/dataStore";
import { DecreasePositionSwapType, OrderType } from "utils/orders/types";
import type { Token } from "utils/tokens/types";

import { cancelOrdersTxn } from "../cancelOrdersTxn";
import { updateOrderTxn } from "../updateOrderTxn";

const LIMIT_KEY = "0x1111111111111111111111111111111111111111111111111111111111111111";
const MARKET_KEY = "0x2222222222222222222222222222222222222222222222222222222222222222";

function makeSdk(delay: bigint) {
  const storedValues: Record<string, bigint> = {
    [ORDER_CHANGE_DELAY_KEY]: delay,
    [orderTypeKey(LIMIT_KEY)]: BigInt(OrderType.LimitDecrease),
    [orderTypeKey(MARKET_KEY)]: BigInt(OrderType.MarketDecrease),
  };
  const callContract = vi.fn(
    async (_router: string, _abi: unknown, _method: string, _params: [Hex[]], _opts?: unknown) => "0xhash"
  );
  const sdk = {
    chainId: ARBITRUM_SEPOLIA,
    callContract,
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

  return { sdk, getSentTxns };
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
    const { sdk, getSentTxns } = makeSdk(delay);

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
  });
});

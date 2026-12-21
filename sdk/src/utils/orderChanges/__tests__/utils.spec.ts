import { decodeFunctionData, encodeAbiParameters, type Hex, keccak256 } from "viem";
import { describe, expect, it } from "vitest";

import { getAbi } from "abis/getAbi";
import { ARBITRUM_SEPOLIA, SOURCE_SEPOLIA } from "configs/chainIds";
import { getContract } from "configs/contracts";
import {
  cancelOrderFeatureDisabledKey,
  MAX_ORACLE_PRICE_AGE_KEY,
  ORDER_CHANGE_DELAY_KEY,
  orderTypeKey,
  pendingOrderChangeKey,
  updateOrderFeatureDisabledKey,
} from "configs/dataStore";
import { buildBatchOrderCalldata, getRawRelayerParams } from "utils/express";
import { OrderType } from "utils/orders/types";
import {
  getBatchExternalCalls,
  getBatchOrderMulticallPayload,
  getBatchOrderWalletRouterAddress,
} from "utils/orderTransactions";
import type { BatchOrderTxnParams } from "utils/orderTransactions";
import { getEmptySubaccountApproval } from "utils/subaccount/getEmptySubaccountApproval";

import { OrderChangeBatchRoute, PendingOrderChangeKind, PendingOrderChangeStatus } from "../types";
import type { OrderChangeConfig } from "../types";
import {
  getIsOrderChangePaused,
  getOrderChangeBatchRoute,
  getOrderChangeRouterContractName,
  getPendingOrderChangeStatus,
} from "../utils";

const ORDER_KEY = "0x1111111111111111111111111111111111111111111111111111111111111111";
const OTHER_ORDER_KEY = "0x2222222222222222222222222222222222222222222222222222222222222222";
const HANDLER = "0x6281619aBFE960E23614400f617E5A531AA3eABd";

function abiEncodedStringHash(value: string) {
  return keccak256(encodeAbiParameters([{ type: "string" }], [value]));
}

function config(overrides: Partial<OrderChangeConfig> = {}): OrderChangeConfig {
  return {
    delay: 300n,
    maxOraclePriceAge: 300n,
    pausedCancelOrderTypes: [],
    pausedUpdateOrderTypes: [],
    ...overrides,
  };
}

function cancel(orderKey: string, orderType: OrderType | undefined) {
  return { orderKey, orderType } as BatchOrderTxnParams["cancelOrderParams"][number];
}

function update(orderKey: string, orderType: OrderType) {
  return { params: { orderKey, orderType } } as BatchOrderTxnParams["updateOrderParams"][number];
}

const CREATE = {
  orderPayload: { orderType: OrderType.MarketDecrease },
} as BatchOrderTxnParams["createOrderParams"][number];

function batch(p: Partial<BatchOrderTxnParams>): BatchOrderTxnParams {
  return { createOrderParams: [], updateOrderParams: [], cancelOrderParams: [], ...p };
}

describe("getOrderChangeBatchRoute", () => {
  it.each([
    {
      name: "delay 0 keeps the 2.2.1 routers",
      batchParams: batch({ cancelOrderParams: [cancel(ORDER_KEY, OrderType.LimitIncrease)] }),
      isOrderChangeEnabled: false,
      canCreateOrders: false,
      expected: OrderChangeBatchRoute.Default,
    },
    {
      name: "a delayed cancel goes to the order change router",
      batchParams: batch({ cancelOrderParams: [cancel(ORDER_KEY, OrderType.StopLossDecrease)] }),
      isOrderChangeEnabled: true,
      canCreateOrders: false,
      expected: OrderChangeBatchRoute.OrderChange,
    },
    {
      name: "a delayed edit goes to the order change router",
      batchParams: batch({ updateOrderParams: [update(ORDER_KEY, OrderType.LimitSwap)] }),
      isOrderChangeEnabled: true,
      canCreateOrders: false,
      expected: OrderChangeBatchRoute.OrderChange,
    },
    {
      name: "a market order cancel stays on the 2.2.1 routers",
      batchParams: batch({ cancelOrderParams: [cancel(ORDER_KEY, OrderType.MarketIncrease)] }),
      isOrderChangeEnabled: true,
      canCreateOrders: false,
      expected: OrderChangeBatchRoute.Default,
    },
    {
      name: "a cancel with an unknown type can go to neither router",
      batchParams: batch({ cancelOrderParams: [cancel(ORDER_KEY, undefined)] }),
      isOrderChangeEnabled: true,
      canCreateOrders: true,
      expected: OrderChangeBatchRoute.Unsupported,
    },
    {
      name: "a cancel with an unknown type keeps the 2.2.1 routers while the delay is 0",
      batchParams: batch({ cancelOrderParams: [cancel(ORDER_KEY, undefined)] }),
      isOrderChangeEnabled: false,
      canCreateOrders: true,
      expected: OrderChangeBatchRoute.Default,
    },
    {
      name: "delayed and other changes can't go in one atomic batch",
      batchParams: batch({
        cancelOrderParams: [cancel(ORDER_KEY, OrderType.LimitDecrease), cancel(OTHER_ORDER_KEY, OrderType.MarketSwap)],
      }),
      isOrderChangeEnabled: true,
      canCreateOrders: true,
      expected: OrderChangeBatchRoute.Unsupported,
    },
    {
      name: "the wallet router can't create orders",
      batchParams: batch({
        createOrderParams: [CREATE],
        cancelOrderParams: [cancel(ORDER_KEY, OrderType.LimitIncrease)],
      }),
      isOrderChangeEnabled: true,
      canCreateOrders: false,
      expected: OrderChangeBatchRoute.Unsupported,
    },
    {
      name: "a relay router creates orders next to delayed changes",
      batchParams: batch({
        createOrderParams: [CREATE],
        cancelOrderParams: [cancel(ORDER_KEY, OrderType.LimitIncrease)],
      }),
      isOrderChangeEnabled: true,
      canCreateOrders: true,
      expected: OrderChangeBatchRoute.OrderChange,
    },
    {
      name: "a batch of creates only stays on the 2.2.1 routers",
      batchParams: batch({ createOrderParams: [CREATE] }),
      isOrderChangeEnabled: true,
      canCreateOrders: false,
      expected: OrderChangeBatchRoute.Default,
    },
  ])("$name", ({ batchParams, isOrderChangeEnabled, canCreateOrders, expected }) => {
    expect(getOrderChangeBatchRoute({ batchParams, isOrderChangeEnabled, canCreateOrders })).toBe(expected);
  });
});

describe("getPendingOrderChangeStatus", () => {
  // effectiveTime 1000, keeper window 300 s: anyone can complete from 1300
  it.each([
    { nowInSeconds: 999.9, expected: PendingOrderChangeStatus.Pending },
    { nowInSeconds: 1000, expected: PendingOrderChangeStatus.Completing },
    { nowInSeconds: 1299, expected: PendingOrderChangeStatus.Completing },
    { nowInSeconds: 1300, expected: PendingOrderChangeStatus.Ready },
  ])("at $nowInSeconds is $expected", ({ nowInSeconds, expected }) => {
    expect(getPendingOrderChangeStatus({ effectiveTime: 1000n, maxOraclePriceAge: 300n, nowInSeconds })).toBe(expected);
  });
});

describe("getIsOrderChangePaused", () => {
  const paused = config({ pausedCancelOrderTypes: [OrderType.StopLossDecrease] });

  it("reads the flag of the request kind and order type", () => {
    const params = { config: paused, orderType: OrderType.StopLossDecrease };

    expect(getIsOrderChangePaused({ ...params, kind: PendingOrderChangeKind.Cancel })).toBe(true);
    expect(getIsOrderChangePaused({ ...params, kind: PendingOrderChangeKind.Update })).toBe(false);
  });

  it("is off while the delay is 0", () => {
    expect(
      getIsOrderChangePaused({
        config: { ...paused, delay: 0n },
        orderType: OrderType.StopLossDecrease,
        kind: PendingOrderChangeKind.Cancel,
      })
    ).toBe(false);
  });
});

describe("getOrderChangeRouterContractName", () => {
  it.each([
    { isRelay: false, isSubaccount: false, isMultichain: false, expected: "OrderChangeRouter" },
    { isRelay: true, isSubaccount: false, isMultichain: false, expected: "GelatoRelayOrderChangeRouter" },
    { isRelay: true, isSubaccount: true, isMultichain: false, expected: "SubaccountGelatoRelayOrderChangeRouter" },
    { isRelay: true, isSubaccount: false, isMultichain: true, expected: "MultichainOrderChangeRouter" },
    { isRelay: true, isSubaccount: true, isMultichain: true, expected: "MultichainSubaccountOrderChangeRouter" },
  ])("$expected", ({ expected, ...params }) => {
    expect(getOrderChangeRouterContractName(params)).toBe(expected);
  });
});

describe("order change DataStore keys", () => {
  const encode = (types: { type: string }[], values: unknown[]) => keccak256(encodeAbiParameters(types, values));
  const bytes32 = { type: "bytes32" };

  it.each([
    ["kind", "PENDING_ORDER_CHANGE_KIND"],
    ["effectiveTime", "PENDING_ORDER_CHANGE_EFFECTIVE_TIME"],
    ["sizeDeltaUsd", "PENDING_ORDER_CHANGE_SIZE_DELTA_USD"],
    ["triggerPrice", "PENDING_ORDER_CHANGE_TRIGGER_PRICE"],
  ] as const)("%s matches OrderChangeStoreUtils", (field, name) => {
    expect(pendingOrderChangeKey(ORDER_KEY, field)).toBe(
      encode([bytes32, bytes32], [ORDER_KEY, abiEncodedStringHash(name)])
    );
  });

  it("order type matches OrderStoreUtils", () => {
    expect(orderTypeKey(ORDER_KEY)).toBe(encode([bytes32, bytes32], [ORDER_KEY, abiEncodedStringHash("ORDER_TYPE")]));
  });

  it("delay and oracle price age match Keys", () => {
    expect(ORDER_CHANGE_DELAY_KEY).toBe(abiEncodedStringHash("ORDER_CHANGE_DELAY"));
    expect(MAX_ORACLE_PRICE_AGE_KEY).toBe(abiEncodedStringHash("MAX_ORACLE_PRICE_AGE"));
  });

  it.each([
    ["CANCEL_ORDER_FEATURE_DISABLED", cancelOrderFeatureDisabledKey],
    ["UPDATE_ORDER_FEATURE_DISABLED", updateOrderFeatureDisabledKey],
  ] as const)("%s matches Keys", (name, getKey) => {
    expect(getKey(HANDLER, OrderType.LimitIncrease)).toBe(
      encode(
        [bytes32, { type: "address" }, { type: "uint256" }],
        [abiEncodedStringHash(name), HANDLER, BigInt(OrderType.LimitIncrease)]
      )
    );
  });
});

describe("wallet router of a batch", () => {
  const delayedCancel = batch({
    cancelOrderParams: [cancel(ORDER_KEY, OrderType.LimitIncrease)],
    isDelayedOrderChange: true,
  });

  it("is OrderChangeRouter for a delayed change and ExchangeRouter otherwise", () => {
    expect(getBatchOrderWalletRouterAddress(ARBITRUM_SEPOLIA, delayedCancel)).toBe(
      getContract(ARBITRUM_SEPOLIA, "OrderChangeRouter")
    );
    expect(
      getBatchOrderWalletRouterAddress(ARBITRUM_SEPOLIA, { ...delayedCancel, isDelayedOrderChange: undefined })
    ).toBe(getContract(ARBITRUM_SEPOLIA, "ExchangeRouter"));
  });

  it("refuses to send creates to OrderChangeRouter", () => {
    expect(() =>
      getBatchOrderMulticallPayload({
        chainId: ARBITRUM_SEPOLIA,
        params: { ...delayedCancel, createOrderParams: [CREATE] },
      })
    ).toThrow("OrderChangeRouter can't create orders");
  });
});

describe("relay router of a delayed change", () => {
  const ACCOUNT = "0x0000000000000000000000000000000000000001";
  const SUBACCOUNT = "0x0000000000000000000000000000000000000002";
  const FEE_TOKEN = getContract(ARBITRUM_SEPOLIA, "NATIVE_TOKEN");

  // the keeper relays only `batch` of a relay router
  it.each([
    {
      name: "wallet",
      isSubaccount: false,
      isGmxAccount: false,
      router: "GelatoRelayOrderChangeRouter",
      abi: "GelatoRelayRouter",
    },
    {
      name: "1CT",
      isSubaccount: true,
      isGmxAccount: false,
      router: "SubaccountGelatoRelayOrderChangeRouter",
      abi: "SubaccountGelatoRelayRouter",
    },
    {
      name: "GMX Account",
      isSubaccount: false,
      isGmxAccount: true,
      router: "MultichainOrderChangeRouter",
      abi: "MultichainOrderRouter",
    },
    {
      name: "1CT with GMX Account",
      isSubaccount: true,
      isGmxAccount: true,
      router: "MultichainSubaccountOrderChangeRouter",
      abi: "MultichainSubaccountRouter",
    },
  ] as const)("$name sends batch to $router", ({ isSubaccount, isGmxAccount, router, abi }) => {
    const { to, callData } = buildBatchOrderCalldata({
      chainId: ARBITRUM_SEPOLIA,
      batchParams: batch({
        cancelOrderParams: [cancel(ORDER_KEY, OrderType.LimitIncrease)],
        isDelayedOrderChange: true,
      }),
      relayParamsPayload: getRawRelayerParams({
        chainId: ARBITRUM_SEPOLIA,
        gasPaymentTokenAddress: FEE_TOKEN,
        relayerFeeTokenAddress: FEE_TOKEN,
        feeParams: { feeToken: FEE_TOKEN, feeAmount: 1n, feeSwapPath: [] },
        externalCalls: getBatchExternalCalls(batch({})),
        tokenPermits: [],
      }),
      signature: "0x",
      account: ACCOUNT,
      srcChainId: isGmxAccount ? SOURCE_SEPOLIA : undefined,
      subaccountApproval: isSubaccount ? getEmptySubaccountApproval(ARBITRUM_SEPOLIA, SUBACCOUNT) : undefined,
      isGmxAccount,
    });

    expect(to).toBe(getContract(ARBITRUM_SEPOLIA, router));
    expect(decodeFunctionData({ abi: getAbi(ARBITRUM_SEPOLIA, abi), data: callData as Hex }).functionName).toBe(
      "batch"
    );
  });
});

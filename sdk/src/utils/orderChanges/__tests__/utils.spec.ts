import { encodeAbiParameters, keccak256 } from "viem";
import { describe, expect, it } from "vitest";

import { ARBITRUM, ARBITRUM_SEPOLIA } from "configs/chainIds";
import { getContract } from "configs/contracts";
import { cancelOrderFeatureDisabledKey, pendingOrderChangeKey } from "configs/dataStore";
import { OrderType } from "utils/orders/types";
import { getBatchOrderMulticallPayload, getBatchOrderWalletRouterAddress } from "utils/orderTransactions";
import type { BatchOrderTxnParams } from "utils/orderTransactions";

import { OrderChangeBatchRoute, PendingOrderChangeKind, PendingOrderChangeStatus } from "../types";
import type { OrderChangeConfig } from "../types";
import {
  getIsOrderChangeEnabled,
  getIsOrderChangePaused,
  getOrderChangeBatchRoute,
  getOrderChangeRouterContractName,
  getPendingOrderChangeStatus,
  parsePendingOrderChange,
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

describe("getIsOrderChangeEnabled", () => {
  it("is on only for a loaded delay above 0", () => {
    expect(getIsOrderChangeEnabled(undefined)).toBe(false);
    expect(getIsOrderChangeEnabled(config({ delay: 0n }))).toBe(false);
    expect(getIsOrderChangeEnabled(config({ delay: 3n }))).toBe(true);
  });
});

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
      name: "a cancel with an unknown type is treated as not delayed",
      batchParams: batch({ cancelOrderParams: [cancel(ORDER_KEY, undefined)] }),
      isOrderChangeEnabled: true,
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

describe("parsePendingOrderChange", () => {
  const raw = { effectiveTime: 1000n, sizeDeltaUsd: 5n, triggerPrice: 7n };

  it("returns nothing for an order without a change or an unknown kind", () => {
    expect(parsePendingOrderChange(ORDER_KEY, { ...raw, kind: 0n })).toBeUndefined();
    expect(parsePendingOrderChange(ORDER_KEY, { ...raw, kind: 3n })).toBeUndefined();
  });

  it("reads a cancel and an update", () => {
    expect(parsePendingOrderChange(ORDER_KEY, { ...raw, kind: 1n })).toEqual({
      orderKey: ORDER_KEY,
      kind: PendingOrderChangeKind.Cancel,
      effectiveTime: 1000n,
      sizeDeltaUsd: 5n,
      triggerPrice: 7n,
    });
    expect(parsePendingOrderChange(ORDER_KEY, { ...raw, kind: 2n })?.kind).toBe(PendingOrderChangeKind.Update);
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
  it("match OrderChangeStoreUtils", () => {
    const expected = keccak256(
      encodeAbiParameters(
        [{ type: "bytes32" }, { type: "bytes32" }],
        [ORDER_KEY, abiEncodedStringHash("PENDING_ORDER_CHANGE_KIND")]
      )
    );

    expect(pendingOrderChangeKey(ORDER_KEY, "kind")).toBe(expected);
  });

  it("match Keys.cancelOrderFeatureDisabledKey", () => {
    const expected = keccak256(
      encodeAbiParameters(
        [{ type: "bytes32" }, { type: "address" }, { type: "uint256" }],
        [abiEncodedStringHash("CANCEL_ORDER_FEATURE_DISABLED"), HANDLER, BigInt(OrderType.LimitIncrease)]
      )
    );

    expect(cancelOrderFeatureDisabledKey(HANDLER, OrderType.LimitIncrease)).toBe(expected);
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
    expect(getBatchOrderWalletRouterAddress(ARBITRUM, { ...delayedCancel, isDelayedOrderChange: undefined })).toBe(
      getContract(ARBITRUM, "ExchangeRouter")
    );
  });

  it("refuses to send creates to OrderChangeRouter", () => {
    expect(() =>
      getBatchOrderMulticallPayload({
        chainId: ARBITRUM_SEPOLIA,
        params: { ...delayedCancel, createOrderParams: [CREATE] },
      })
    ).toThrow();
  });
});

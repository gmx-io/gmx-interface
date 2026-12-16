import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ARBITRUM, ARBITRUM_SEPOLIA } from "config/chains";
import { getContract } from "config/contracts";
import { renderHookProbe } from "domain/testUtils/renderHookProbe";
import { useMulticall } from "lib/multicall";
import type { ContractsChainId } from "sdk/configs/chains";
import {
  cancelOrderFeatureDisabledKey,
  MAX_ORACLE_PRICE_AGE_KEY,
  ORDER_CHANGE_DELAY_KEY,
  PENDING_ORDER_CHANGE_LIST_KEY,
  pendingOrderChangeKey,
  updateOrderFeatureDisabledKey,
} from "sdk/configs/dataStore";
import { PendingOrderChangeKind } from "sdk/utils/orderChanges/types";
import type { PendingOrderChangesData } from "sdk/utils/orderChanges/types";
import { OrderType } from "sdk/utils/orders/types";
import type { Order, OrdersInfoData } from "sdk/utils/orders/types";

import { type OrderChangesResult, useCompletedOrderChanges, useOrderChangesRequest } from "../useOrderChangesRequest";

const pushError = vi.hoisted(() => vi.fn());

vi.mock("lib/metrics", () => ({ metrics: { pushError } }));
vi.mock("lib/multicall", () => ({ useMulticall: vi.fn() }));
vi.mock("context/SyntheticsEvents/SyntheticsEventsProvider", () => ({
  useSyntheticsEvents: () => ({ orderStatuses: {} }),
}));

const ACCOUNT = "0x1111111111111111111111111111111111111111";
const LIMIT_KEY = "0x0000000000000000000000000000000000000000000000000000000000000001";
const TWAP_PART_KEY = "0x0000000000000000000000000000000000000000000000000000000000000002";
const MARKET_KEY = "0x0000000000000000000000000000000000000000000000000000000000000003";
const EXECUTED_KEY = "0x0000000000000000000000000000000000000000000000000000000000000004";
const HANDLER = getContract(ARBITRUM_SEPOLIA, "OrderChangeHandler");

const ORDERS = {
  [LIMIT_KEY]: { key: LIMIT_KEY, orderType: OrderType.LimitDecrease },
  twap: {
    key: "twap",
    isTwap: true,
    orderType: OrderType.LimitSwap,
    orders: [{ key: TWAP_PART_KEY, orderType: OrderType.LimitSwap }],
  },
  [MARKET_KEY]: { key: MARKET_KEY, orderType: OrderType.MarketIncrease },
} as unknown as OrdersInfoData;

type Storage = Record<string, bigint | boolean>;

/**
 * Runs each multicall request against DataStore values stored by key; a request with a null key reads nothing.
 * `responses` answers a request by its name instead, e.g. with undefined while it loads
 */
function mockDataStore(storage: Storage, responses: Record<string, unknown> = {}, errors: Record<string, Error> = {}) {
  const readKeys: string[] = [];

  type Params = {
    key: unknown;
    request: () => { dataStore: { calls: Record<string, { methodName: string; params: [string] }> } };
    parseResponse: (res: { data: { dataStore: object } }) => unknown;
  };

  vi.mocked(useMulticall).mockImplementation(((
    _chainId: unknown,
    _name: string,
    { key, request, parseResponse }: Params
  ) => {
    if (key === null) {
      return { data: undefined, mutate: vi.fn() };
    }

    if (_name in responses) {
      return { data: responses[_name], error: errors[_name], mutate: vi.fn() };
    }

    const { dataStore } = request();
    const values = Object.fromEntries(
      Object.entries(dataStore.calls).map(([callKey, { methodName, params }]) => {
        readKeys.push(params[0]);
        const value = storage[params[0]] ?? (methodName === "getBool" ? false : 0n);

        return [callKey, { returnValues: [value] }];
      })
    );

    return { data: parseResponse({ data: { dataStore: values } }), mutate: vi.fn() };
  }) as unknown as typeof useMulticall);

  return readKeys;
}

function readOrderChanges(chainId: ContractsChainId = ARBITRUM_SEPOLIA) {
  const result: { current?: OrderChangesResult } = {};

  function Probe() {
    result.current = useOrderChangesRequest(chainId, { account: ACCOUNT, ordersInfoData: ORDERS });

    return null;
  }

  render(<Probe />);

  return result.current!;
}

function pendingCancel(orderKey: string, effectiveTime: bigint): Storage {
  return {
    [pendingOrderChangeKey(orderKey, "kind")]: BigInt(PendingOrderChangeKind.Cancel),
    [pendingOrderChangeKey(orderKey, "effectiveTime")]: effectiveTime,
  };
}

describe("useOrderChangesRequest", () => {
  afterEach(() => {
    cleanup();
    vi.mocked(useMulticall).mockReset();
  });

  it("reads the delay, the keeper window and the pause flags of each delayed order type", () => {
    mockDataStore({
      [ORDER_CHANGE_DELAY_KEY]: 300n,
      [MAX_ORACLE_PRICE_AGE_KEY]: 60n,
      [cancelOrderFeatureDisabledKey(HANDLER, OrderType.StopLossDecrease)]: true,
      [updateOrderFeatureDisabledKey(HANDLER, OrderType.LimitSwap)]: true,
    });

    expect(readOrderChanges().config).toEqual({
      delay: 300n,
      maxOraclePriceAge: 60n,
      pausedCancelOrderTypes: [OrderType.StopLossDecrease],
      pausedUpdateOrderTypes: [OrderType.LimitSwap],
    });
  });

  it("reads the pending changes of the account's delayed orders and TWAP parts only", () => {
    const readKeys = mockDataStore({
      [ORDER_CHANGE_DELAY_KEY]: 300n,
      ...pendingCancel(LIMIT_KEY, 1000n),
      ...pendingCancel(TWAP_PART_KEY, 2000n),
      ...pendingCancel(EXECUTED_KEY, 3000n),
    });

    const { pendingOrderChanges } = readOrderChanges();

    expect(Object.keys(pendingOrderChanges).sort()).toEqual([LIMIT_KEY, TWAP_PART_KEY]);
    expect(pendingOrderChanges[TWAP_PART_KEY]).toMatchObject({
      kind: PendingOrderChangeKind.Cancel,
      effectiveTime: 2000n,
    });
    expect(readKeys).not.toContain(pendingOrderChangeKey(MARKET_KEY, "kind"));
  });

  it("keeps a change of a kind the app does not know pending and reports it once", () => {
    mockDataStore({
      [ORDER_CHANGE_DELAY_KEY]: 300n,
      [pendingOrderChangeKey(LIMIT_KEY, "kind")]: 3n,
      [pendingOrderChangeKey(LIMIT_KEY, "effectiveTime")]: 1000n,
      [pendingOrderChangeKey(LIMIT_KEY, "triggerPrice")]: 5n,
    });

    for (let poll = 0; poll < 2; poll++) {
      expect(readOrderChanges().pendingOrderChanges).toEqual({
        [LIMIT_KEY]: {
          orderKey: LIMIT_KEY,
          kind: PendingOrderChangeKind.Unknown,
          effectiveTime: 1000n,
          sizeDeltaUsd: 0n,
          triggerPrice: 0n,
        },
      });
    }
    expect(pushError).toHaveBeenCalledTimes(1);
    expect(pushError).toHaveBeenCalledWith(expect.any(Error), "orderChanges", { orderKey: LIMIT_KEY });
  });

  it("keeps reading a change requested before the delay was set back to 0", () => {
    mockDataStore({ [PENDING_ORDER_CHANGE_LIST_KEY]: 1n, ...pendingCancel(LIMIT_KEY, 1000n) });

    expect(Object.keys(readOrderChanges().pendingOrderChanges)).toEqual([LIMIT_KEY]);
  });

  it("reads no pending changes while the delay is 0 and none is stored", () => {
    const readKeys = mockDataStore(pendingCancel(LIMIT_KEY, 1000n));

    expect(readOrderChanges().pendingOrderChanges).toEqual({});
    expect(readKeys).not.toContain(pendingOrderChangeKey(LIMIT_KEY, "kind"));
  });

  it("keeps the delayed orders loading until their pending changes are read", () => {
    const delayedKeys = [LIMIT_KEY, TWAP_PART_KEY];

    mockDataStore({ [ORDER_CHANGE_DELAY_KEY]: 300n }, { useOrderChangeConfig: undefined });
    expect([...readOrderChanges().loadingOrderKeys].sort()).toEqual(delayedKeys);
    cleanup();

    mockDataStore({ [ORDER_CHANGE_DELAY_KEY]: 300n }, { usePendingOrderChanges: undefined });
    expect([...readOrderChanges().loadingOrderKeys].sort()).toEqual(delayedKeys);
    cleanup();

    // a failed read doesn't lock the orders
    mockDataStore(
      { [ORDER_CHANGE_DELAY_KEY]: 300n },
      { usePendingOrderChanges: undefined },
      { usePendingOrderChanges: new Error("rpc") }
    );
    expect(readOrderChanges().loadingOrderKeys.size).toBe(0);
    cleanup();

    // the read kept from before the TWAP was created
    mockDataStore(
      { [ORDER_CHANGE_DELAY_KEY]: 300n },
      { usePendingOrderChanges: { changes: {}, orderKeys: [LIMIT_KEY] } }
    );
    expect([...readOrderChanges().loadingOrderKeys]).toEqual([TWAP_PART_KEY]);
    cleanup();

    mockDataStore({ [ORDER_CHANGE_DELAY_KEY]: 300n });
    expect(readOrderChanges().loadingOrderKeys.size).toBe(0);
    cleanup();

    // nothing to read while the delay is 0 and no change is stored
    mockDataStore({});
    expect(readOrderChanges().loadingOrderKeys.size).toBe(0);
    cleanup();

    mockDataStore({ [ORDER_CHANGE_DELAY_KEY]: 300n }, { useOrderChangeConfig: undefined });
    expect(readOrderChanges(ARBITRUM).loadingOrderKeys.size).toBe(0);
  });

  it("reads nothing on a chain without the order change contracts", () => {
    const readKeys = mockDataStore({ [ORDER_CHANGE_DELAY_KEY]: 300n });

    expect(readOrderChanges(ARBITRUM)).toMatchObject({ config: undefined, pendingOrderChanges: {} });
    expect(readKeys).toEqual([]);
  });
});

describe("useCompletedOrderChanges", () => {
  const order = (updatedAtTime: bigint) => ({ key: LIMIT_KEY, updatedAtTime }) as Order;
  const change = (kind: PendingOrderChangeKind.Cancel | PendingOrderChangeKind.Update) => ({
    orderKey: LIMIT_KEY,
    kind,
    effectiveTime: 1000n,
    sizeDeltaUsd: 0n,
    triggerPrice: 0n,
  });
  const renderCompletedOrderChanges = (initialProps: { pending: PendingOrderChangesData; orders: Order[] }) =>
    renderHookProbe(({ pending, orders }) => useCompletedOrderChanges(pending, orders), initialProps);

  it("keeps an applied update until the order list shows the order updated at its effective time", () => {
    const update = change(PendingOrderChangeKind.Update);
    const { result, rerender } = renderCompletedOrderChanges({
      pending: { [LIMIT_KEY]: update },
      orders: [order(900n)],
    });

    expect(result.current).toEqual({});

    rerender({ pending: {}, orders: [order(900n)] });
    expect(result.current).toEqual({ [LIMIT_KEY]: update });

    rerender({ pending: {}, orders: [order(999n)] });
    expect(result.current).toEqual({ [LIMIT_KEY]: update });

    rerender({ pending: {}, orders: [order(1000n)] });
    expect(result.current).toEqual({});
  });

  it("keeps a completed cancel until the order leaves the list", () => {
    const cancel = change(PendingOrderChangeKind.Cancel);
    const { result, rerender } = renderCompletedOrderChanges({
      pending: { [LIMIT_KEY]: cancel },
      orders: [order(900n)],
    });

    rerender({ pending: {}, orders: [order(900n)] });
    expect(result.current).toEqual({ [LIMIT_KEY]: cancel });

    rerender({ pending: {}, orders: [] });
    expect(result.current).toEqual({});
  });
});

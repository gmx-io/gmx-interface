import { useEffect, useMemo, useRef } from "react";

import { tryGetContract } from "config/contracts";
import { useSyntheticsEvents } from "context/SyntheticsEvents/SyntheticsEventsProvider";
import { metrics } from "lib/metrics";
import { useMulticall } from "lib/multicall";
import type { ContractCallConfig } from "lib/multicall/types";
import { CONFIG_UPDATE_INTERVAL, FREQUENT_UPDATE_INTERVAL } from "lib/timeConstants";
import type { ContractsChainId } from "sdk/configs/chains";
import { getContract } from "sdk/configs/contracts";
import {
  cancelOrderFeatureDisabledKey,
  MAX_ORACLE_PRICE_AGE_KEY,
  ORDER_CHANGE_DELAY_KEY,
  PENDING_ORDER_CHANGE_FIELD_KEYS,
  PENDING_ORDER_CHANGE_LIST_KEY,
  pendingOrderChangeKey,
  updateOrderFeatureDisabledKey,
} from "sdk/configs/dataStore";
import {
  PendingOrderChangeKind,
  type OrderChangeConfig,
  type PendingOrderChange,
  type PendingOrderChangesData,
} from "sdk/utils/orderChanges/types";
import { DELAYED_ORDER_TYPES, isDelayedOrderType, parsePendingOrderChange } from "sdk/utils/orderChanges/utils";
import { isTwapOrder } from "sdk/utils/orders";
import type { Order, OrdersInfoData } from "sdk/utils/orders/types";

import { _debugOrderChanges } from "./_debug";

export type OrderChangesResult = {
  config: OrderChangeConfig | undefined;
  pendingOrderChanges: PendingOrderChangesData;
  // orders whose pending change is not read yet
  loadingOrderKeys: ReadonlySet<string>;
  // completed changes that stay shown until the order list catches up: they can't be finished again
  completedOrderKeys: ReadonlySet<string>;
  mutatePendingOrderChanges: () => Promise<unknown> | void;
  // a chain whose finish is not a call to OrderChangeHandler (Solana)
  finishOrderChanges?: (changes: PendingOrderChange[]) => Promise<void>;
  // a keeper window long enough to look stuck (Solana's oracle_max_age) names when the owner can finish
  showsFinishTime?: boolean;
};

const EMPTY_PENDING_ORDER_CHANGES: PendingOrderChangesData = {};
const EMPTY_ORDER_KEYS: ReadonlySet<string> = new Set();

// for state providers without EVM order changes (Solana, tests)
export const EMPTY_ORDER_CHANGES_RESULT: OrderChangesResult = {
  config: undefined,
  pendingOrderChanges: EMPTY_PENDING_ORDER_CHANGES,
  loadingOrderKeys: EMPTY_ORDER_KEYS,
  completedOrderKeys: EMPTY_ORDER_KEYS,
  mutatePendingOrderChanges: () => undefined,
};

type PendingOrderChangeField = keyof typeof PENDING_ORDER_CHANGE_FIELD_KEYS;
const PENDING_ORDER_CHANGE_FIELDS = Object.keys(PENDING_ORDER_CHANGE_FIELD_KEYS) as PendingOrderChangeField[];

export function useOrderChangesRequest(
  chainId: ContractsChainId,
  { account, ordersInfoData }: { account: string | undefined; ordersInfoData: OrdersInfoData | undefined }
): OrderChangesResult {
  // chains without the 2.2.2 contracts read nothing; the handler address keys its pause flags
  const handlerAddress = tryGetContract(chainId, "OrderChangeHandler");

  const { data: configData } = useMulticall(chainId, "useOrderChangeConfig", {
    key: handlerAddress ? [handlerAddress] : null,
    refreshInterval: CONFIG_UPDATE_INTERVAL,
    request: () => {
      const calls: Record<string, ContractCallConfig> = {
        delay: { methodName: "getUint", params: [ORDER_CHANGE_DELAY_KEY] },
        pendingCount: { methodName: "getBytes32Count", params: [PENDING_ORDER_CHANGE_LIST_KEY] },
        maxOraclePriceAge: { methodName: "getUint", params: [MAX_ORACLE_PRICE_AGE_KEY] },
      };

      for (const orderType of DELAYED_ORDER_TYPES) {
        calls[`cancelPaused${orderType}`] = {
          methodName: "getBool",
          params: [cancelOrderFeatureDisabledKey(handlerAddress!, orderType)],
        };
        calls[`updatePaused${orderType}`] = {
          methodName: "getBool",
          params: [updateOrderFeatureDisabledKey(handlerAddress!, orderType)],
        };
      }

      return { dataStore: { contractAddress: getContract(chainId, "DataStore"), abiId: "DataStore", calls } };
    },
    parseResponse: (res) => {
      const values = res.data.dataStore;
      const getPaused = (callKey: string) =>
        DELAYED_ORDER_TYPES.filter((orderType) => values[`${callKey}${orderType}`]?.returnValues[0] === true);

      const config: OrderChangeConfig = {
        delay: BigInt(values.delay.returnValues[0]),
        maxOraclePriceAge: BigInt(values.maxOraclePriceAge.returnValues[0]),
        pausedCancelOrderTypes: getPaused("cancelPaused"),
        pausedUpdateOrderTypes: getPaused("updatePaused"),
      };

      return { config, pendingCount: BigInt(values.pendingCount.returnValues[0]) };
    },
  });

  const config = useMemo(
    () => (_debugOrderChanges ? _debugOrderChanges.getConfig(configData?.config) : configData?.config),
    [configData?.config]
  );

  const delayedOrders = useMemo(() => {
    if (!ordersInfoData) {
      return [];
    }

    return Object.values(ordersInfoData)
      .flatMap((order): Order[] => (isTwapOrder(order) ? order.orders : [order]))
      .filter((order) => isDelayedOrderType(order.orderType));
  }, [ordersInfoData]);

  const orderKeys = useMemo(() => delayedOrders.map((order) => order.key).sort(), [delayedOrders]);

  // a change requested while the delay was above 0 stays pending after the delay is set back to 0
  const hasPendingChanges = Boolean(configData && (configData.config.delay > 0n || configData.pendingCount > 0n));
  const shouldReadPending = Boolean(handlerAddress && account && hasPendingChanges && orderKeys.length > 0);

  const {
    data: pendingData,
    error: pendingError,
    mutate,
  } = useMulticall(chainId, "usePendingOrderChanges", {
    key: shouldReadPending ? [account!, orderKeys.join(",")] : null,
    refreshInterval: FREQUENT_UPDATE_INTERVAL,
    keepPreviousData: true,
    request: () => {
      const calls: Record<string, ContractCallConfig> = {};

      for (const orderKey of orderKeys) {
        for (const field of PENDING_ORDER_CHANGE_FIELDS) {
          calls[`${orderKey}:${field}`] = { methodName: "getUint", params: [pendingOrderChangeKey(orderKey, field)] };
        }
      }

      return { dataStore: { contractAddress: getContract(chainId, "DataStore"), abiId: "DataStore", calls } };
    },
    parseResponse: (res) => {
      const values = res.data.dataStore;
      const result: PendingOrderChangesData = {};

      for (const orderKey of orderKeys) {
        const read = (field: PendingOrderChangeField) => BigInt(values[`${orderKey}:${field}`]?.returnValues[0] ?? 0n);
        const change = parsePendingOrderChange(orderKey, {
          kind: read("kind"),
          effectiveTime: read("effectiveTime"),
          sizeDeltaUsd: read("sizeDeltaUsd"),
          triggerPrice: read("triggerPrice"),
        });

        if (change?.kind === PendingOrderChangeKind.Unknown) {
          reportUnknownPendingOrderChange(orderKey, read("kind"));
        }

        if (change) {
          result[orderKey] = change;
        }
      }

      return { changes: result, orderKeys };
    },
  });

  const loadingOrderKeys = useMemo(() => {
    if (!handlerAddress || !account || orderKeys.length === 0) {
      return EMPTY_ORDER_KEYS;
    }

    // until the delay is read it is not known whether an order can have a pending change
    if (!configData) {
      return new Set(orderKeys);
    }

    // a failed read doesn't lock the orders: a request for one with a pending change only reverts
    if (!shouldReadPending || pendingError) {
      return EMPTY_ORDER_KEYS;
    }

    // the previous read is kept while the order list changes, so a new order waits for its own read
    const readOrderKeys = new Set(pendingData?.orderKeys);
    const unreadOrderKeys = orderKeys.filter((orderKey) => !readOrderKeys.has(orderKey));

    return unreadOrderKeys.length > 0 ? new Set(unreadOrderKeys) : EMPTY_ORDER_KEYS;
  }, [account, configData, handlerAddress, orderKeys, pendingData?.orderKeys, pendingError, shouldReadPending]);

  const readPendingOrderChanges = useMemo(
    // the order list is the source of truth: a stored change of an executed or cancelled order is ignored
    () => (shouldReadPending && pendingData ? filterByOrderKeys(pendingData.changes, orderKeys) : undefined),
    [orderKeys, pendingData, shouldReadPending]
  );
  const completedOrderChanges = useCompletedOrderChanges(readPendingOrderChanges, delayedOrders);
  const completedOrderKeys = useMemo(
    () =>
      completedOrderChanges === EMPTY_PENDING_ORDER_CHANGES
        ? EMPTY_ORDER_KEYS
        : new Set(Object.keys(completedOrderChanges)),
    [completedOrderChanges]
  );

  const pendingOrderChanges = useMemo(() => {
    const pending =
      completedOrderChanges === EMPTY_PENDING_ORDER_CHANGES
        ? readPendingOrderChanges
        : { ...completedOrderChanges, ...readPendingOrderChanges };

    if (_debugOrderChanges) {
      return _debugOrderChanges.getPendingOrderChanges(
        pending ?? EMPTY_PENDING_ORDER_CHANGES,
        delayedOrders,
        config?.maxOraclePriceAge ?? 0n
      );
    }

    return pending ?? EMPTY_PENDING_ORDER_CHANGES;
  }, [completedOrderChanges, config?.maxOraclePriceAge, delayedOrders, readPendingOrderChanges]);

  // a request or a completion seen in the events is read at once instead of on the next poll
  const { orderStatuses } = useSyntheticsEvents();
  const orderChangeEventsKey = orderKeys
    .map((key) => `${orderStatuses[key]?.changeRequestedTxnHash ?? ""}:${orderStatuses[key]?.updatedTxnHash ?? ""}`)
    .join(",");

  useEffect(() => {
    if (shouldReadPending) {
      mutate();
    }
  }, [mutate, orderChangeEventsKey, shouldReadPending]);

  return useMemo(
    () => ({
      config,
      pendingOrderChanges,
      loadingOrderKeys,
      completedOrderKeys,
      mutatePendingOrderChanges: () => mutate(),
    }),
    [completedOrderKeys, config, loadingOrderKeys, mutate, pendingOrderChanges]
  );
}

/**
 * A change that a keeper completed stays shown until the order list shows its result: the orders are read on their
 * own interval, so the row would show the old values, or a cancelled order as active, for a few seconds
 */
export function useCompletedOrderChanges(pendingOrderChanges: PendingOrderChangesData | undefined, orders: Order[]) {
  const previousPendingRef = useRef<PendingOrderChangesData | undefined>(undefined);
  const completedRef = useRef<PendingOrderChangesData>(EMPTY_PENDING_ORDER_CHANGES);

  return useMemo(() => {
    const ordersByKey = new Map(orders.map((order) => [order.key, order]));
    const candidates = { ...completedRef.current };

    for (const [orderKey, change] of Object.entries(previousPendingRef.current ?? {})) {
      if (!pendingOrderChanges?.[orderKey]) {
        candidates[orderKey] = change;
      }
    }

    const completed: PendingOrderChangesData = {};

    for (const [orderKey, change] of Object.entries(candidates)) {
      const order = ordersByKey.get(orderKey);

      // an applied update moves updatedAtTime to at least its effectiveTime; a cancelled order leaves the list
      const isListBehind =
        order !== undefined &&
        !pendingOrderChanges?.[orderKey] &&
        (change.kind === PendingOrderChangeKind.Cancel ||
          (change.kind === PendingOrderChangeKind.Update && order.updatedAtTime < change.effectiveTime));

      if (isListBehind) {
        completed[orderKey] = change;
      }
    }

    previousPendingRef.current = pendingOrderChanges;
    completedRef.current = Object.keys(completed).length > 0 ? completed : EMPTY_PENDING_ORDER_CHANGES;

    return completedRef.current;
  }, [orders, pendingOrderChanges]);
}

const reportedUnknownChanges = new Set<string>();

// pending changes are read every few seconds: one report per order and kind
function reportUnknownPendingOrderChange(orderKey: string, kind: bigint) {
  const id = `${orderKey}:${kind}`;

  if (!reportedUnknownChanges.has(id)) {
    reportedUnknownChanges.add(id);
    metrics.pushError(new Error(`Unknown pending order change kind ${kind}`), "orderChanges", { orderKey });
  }
}

function filterByOrderKeys(pendingOrderChanges: PendingOrderChangesData, orderKeys: string[]) {
  const result: PendingOrderChangesData = {};

  for (const orderKey of orderKeys) {
    if (pendingOrderChanges[orderKey]) {
      result[orderKey] = pendingOrderChanges[orderKey];
    }
  }

  return result;
}

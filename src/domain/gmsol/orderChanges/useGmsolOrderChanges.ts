import { t } from "@lingui/macro";
import { useCallback, useEffect, useMemo } from "react";
import useSWR from "swr";

import type { OracleSettingsData } from "domain/synthetics/common/useOracleSettingsData";
import {
  EMPTY_ORDER_CHANGES_RESULT,
  type OrderChangesResult,
  useCompletedOrderChanges,
} from "domain/synthetics/orderChanges/useOrderChangesRequest";
import { helperToast } from "lib/helperToast";
import { CONFIG_UPDATE_INTERVAL, FREQUENT_UPDATE_INTERVAL } from "lib/timeConstants";
import { PendingOrderChangeKind } from "sdk/utils/orderChanges/types";
import type { PendingOrderChange, PendingOrderChangesData } from "sdk/utils/orderChanges/types";
import { isDelayedOrderType } from "sdk/utils/orderChanges/utils";
import type { OrderInfo, OrdersInfoData } from "sdk/utils/orders/types";

import { getGmsolOrderChangeConfig } from "./gmsolOrderChangeState";
import { getGmsolOrderChangesSource, getGmsolOrderChangeTxns } from "./orderChangesSource";
import type { GmsolOrderChangeSettings, GmsolOrderChangesState } from "./types";

const EMPTY_PENDING_ORDER_CHANGES: PendingOrderChangesData = {};
const EMPTY_ORDER_KEYS: ReadonlySet<string> = new Set();
const NO_ORDERS: OrderInfo[] = [];

export function useGmsolOrderChanges({
  owner,
  ordersInfoData,
}: {
  owner: string | undefined;
  ordersInfoData: OrdersInfoData | undefined;
}): {
  state: GmsolOrderChangesState;
  orderChanges: OrderChangesResult;
  oracleSettings: OracleSettingsData | undefined;
} {
  const source = getGmsolOrderChangesSource();
  const txns = getGmsolOrderChangeTxns();

  const { data: settings, error: settingsError } = useSWR<GmsolOrderChangeSettings, Error>(
    source ? ["gmsolOrderChangeSettings", source.id] : null,
    () => source!.fetchSettings(),
    {
      refreshInterval: CONFIG_UPDATE_INTERVAL,
    }
  );

  const delayedOrders = useMemo(
    () => Object.values(ordersInfoData ?? {}).filter((order) => isDelayedOrderType(order.orderType)),
    [ordersInfoData]
  );
  // the API's pending fields are part of the key, so a change the chain reports is read at once
  const orderKeys = delayedOrders
    .map((order) => `${order.key}:${order.solana?.pendingChange ?? 0}:${order.solana?.pendingEffectiveAt ?? 0n}`)
    .sort()
    .join(",");
  // the list is the source of truth: a change of an order that is no longer there is not read. With no delay the app
  // stays as before: the store lets the owner close or update an order directly, also one with a pending change
  const shouldReadPending = Boolean(
    source && owner && settings && settings.requestChangeDelay > 0n && delayedOrders.length > 0
  );

  const {
    data: pendingData,
    error: pendingError,
    mutate,
  } = useSWR(
    shouldReadPending ? ["gmsolPendingOrderChanges", source!.id, owner!, orderKeys] : null,
    async () => ({
      changes: await source!.fetchPendingChanges({ owner: owner!, orders: delayedOrders }),
      orderKeys: delayedOrders.map((order) => order.key),
    }),
    { refreshInterval: FREQUENT_UPDATE_INTERVAL, keepPreviousData: true }
  );

  useEffect(() => source?.subscribe?.(() => void mutate()), [mutate, source]);

  const loadingOrderKeys = useMemo(() => {
    if (!source || !owner || delayedOrders.length === 0) {
      return EMPTY_ORDER_KEYS;
    }

    // until the delay is read it is not known whether an order can have a pending change
    if (!settings) {
      return settingsError ? EMPTY_ORDER_KEYS : new Set(delayedOrders.map((order) => order.key));
    }

    // a failed read doesn't lock the orders: the store refuses a request for an order with a pending change
    if (!shouldReadPending || pendingError) {
      return EMPTY_ORDER_KEYS;
    }

    // the previous read is kept while the order list changes, so a new order waits for its own read
    const readOrderKeys = new Set(pendingData?.orderKeys);
    const unreadOrderKeys = delayedOrders.map((order) => order.key).filter((key) => !readOrderKeys.has(key));

    return unreadOrderKeys.length > 0 ? new Set(unreadOrderKeys) : EMPTY_ORDER_KEYS;
  }, [delayedOrders, owner, pendingData?.orderKeys, pendingError, settings, settingsError, shouldReadPending, source]);

  const readPendingOrderChanges = useMemo(() => {
    if (!shouldReadPending || !pendingData) {
      return undefined;
    }

    const result: PendingOrderChangesData = {};

    for (const order of delayedOrders) {
      const change = pendingData.changes[order.key];

      if (change) {
        result[order.key] = change;
      }
    }

    return result;
  }, [delayedOrders, pendingData, shouldReadPending]);

  // with no read (delay set to 0) nothing is kept: a change that stopped being read did not complete
  const completedOrderChanges = useCompletedOrderChanges(
    readPendingOrderChanges,
    shouldReadPending ? delayedOrders : NO_ORDERS
  );
  const completedOrderKeys = useMemo(() => {
    const keys = Object.keys(completedOrderChanges);
    return keys.length > 0 ? new Set(keys) : EMPTY_ORDER_KEYS;
  }, [completedOrderChanges]);

  const pendingOrderChanges = useMemo(() => {
    if (completedOrderKeys.size === 0) {
      return readPendingOrderChanges ?? EMPTY_PENDING_ORDER_CHANGES;
    }

    return { ...completedOrderChanges, ...readPendingOrderChanges };
  }, [completedOrderChanges, completedOrderKeys, readPendingOrderChanges]);

  const config = useMemo(() => getGmsolOrderChangeConfig(settings), [settings]);
  const mutatePendingOrderChanges = useCallback(() => mutate(), [mutate]);

  const finishOrderChanges = useCallback(
    async (changes: PendingOrderChange[]) => {
      if (!owner) return;

      for (const change of changes) {
        const isCancel = change.kind === PendingOrderChangeKind.Cancel;

        try {
          await txns.finish({ owner, change });
          helperToast.success(isCancel ? t`Cancel finished` : t`Edit finished`);
        } catch (error) {
          helperToast.error(isCancel ? t`Finish cancel failed` : t`Finish edit failed`);
          throw error;
        } finally {
          // Finish stays disabled until the re-read drops the finished change
          await mutatePendingOrderChanges();
        }
      }
    },
    [mutatePendingOrderChanges, owner, txns]
  );

  return useMemo(() => {
    if (!source) {
      return {
        state: {
          isActive: false,
          settings: undefined,
          config: undefined,
          pendingOrderChanges: EMPTY_PENDING_ORDER_CHANGES,
          txns,
          mutatePendingOrderChanges,
        },
        orderChanges: EMPTY_ORDER_CHANGES_RESULT,
        oracleSettings: undefined,
      };
    }

    const isDelayed = config !== undefined && config.delay > 0n;

    return {
      state: { isActive: true, settings, settingsError, config, pendingOrderChanges, txns, mutatePendingOrderChanges },
      // oracle_max_age is an hour by default, so the keeper wait shows when Finish becomes available
      orderChanges: {
        config,
        pendingOrderChanges,
        loadingOrderKeys,
        completedOrderKeys,
        mutatePendingOrderChanges,
        finishOrderChanges,
        showsFinishTime: true,
      },
      // market orders show "Cancellable in" until updated_at + request_expiration, only while the delay is on
      oracleSettings: isDelayed && settings ? { requestExpirationTime: settings.requestExpiration } : undefined,
    };
  }, [
    completedOrderKeys,
    config,
    finishOrderChanges,
    loadingOrderKeys,
    mutatePendingOrderChanges,
    pendingOrderChanges,
    settings,
    settingsError,
    source,
    txns,
  ]);
}

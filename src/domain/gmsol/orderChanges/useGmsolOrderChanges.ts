import { t } from "@lingui/macro";
import { useCallback, useEffect, useMemo } from "react";
import useSWR from "swr";

import type { OracleSettingsData } from "domain/synthetics/common/useOracleSettingsData";
import {
  EMPTY_ORDER_CHANGES_RESULT,
  type OrderChangesResult,
} from "domain/synthetics/orderChanges/useOrderChangesRequest";
import { helperToast } from "lib/helperToast";
import { CONFIG_UPDATE_INTERVAL, FREQUENT_UPDATE_INTERVAL } from "lib/timeConstants";
import { PendingOrderChangeKind } from "sdk/utils/orderChanges/types";
import type { PendingOrderChange, PendingOrderChangesData } from "sdk/utils/orderChanges/types";
import { isDelayedOrderType } from "sdk/utils/orderChanges/utils";
import type { OrdersInfoData } from "sdk/utils/orders/types";

import { getGmsolOrderChangeConfig } from "./gmsolOrderChangeState";
import { getGmsolOrderChangesSource, getGmsolOrderChangeTxns } from "./orderChangesSource";
import type { GmsolOrderChangeSettings, GmsolOrderChangesState } from "./types";

const EMPTY_PENDING_ORDER_CHANGES: PendingOrderChangesData = {};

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

  const { data: pendingData, mutate } = useSWR(
    shouldReadPending ? ["gmsolPendingOrderChanges", source!.id, owner!, orderKeys] : null,
    () => source!.fetchPendingChanges({ owner: owner!, orders: delayedOrders }),
    { refreshInterval: FREQUENT_UPDATE_INTERVAL, keepPreviousData: true }
  );

  useEffect(() => source?.subscribe?.(() => void mutate()), [mutate, source]);

  const pendingOrderChanges = (shouldReadPending && pendingData) || EMPTY_PENDING_ORDER_CHANGES;
  const config = useMemo(() => getGmsolOrderChangeConfig(settings), [settings]);
  const mutatePendingOrderChanges = useCallback(() => void mutate(), [mutate]);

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
          mutatePendingOrderChanges();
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
        mutatePendingOrderChanges,
        finishOrderChanges,
        showsFinishTime: true,
      },
      // market orders show "Cancellable in" until updated_at + request_expiration, only while the delay is on
      oracleSettings: isDelayed && settings ? { requestExpirationTime: settings.requestExpiration } : undefined,
    };
  }, [
    config,
    finishOrderChanges,
    mutatePendingOrderChanges,
    pendingOrderChanges,
    settings,
    settingsError,
    source,
    txns,
  ]);
}

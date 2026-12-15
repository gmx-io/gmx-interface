import { getByKey } from "lib/objects";
import { getExecutionFee } from "sdk/utils/fees/executionFee";
import type { PendingOrderChange } from "sdk/utils/orderChanges/types";
import { getIsOrderChangeEnabled, ORDER_CHANGE_APPLY_GAS_LIMIT } from "sdk/utils/orderChanges/utils";
import { isTwapOrder } from "sdk/utils/orders";

import { SyntheticsState } from "../SyntheticsStateContextProvider";
import { selectChainId, selectGasLimits, selectGasPrice, selectTokensData } from "./globalSelectors";
import { createSelector, createSelectorFactory, PER_ORDER_SELECTOR_CACHE_SIZE } from "../utils";

export const selectOrderChangeConfig = (s: SyntheticsState) => s.globals.orderChanges.config;
export const selectPendingOrderChanges = (s: SyntheticsState) => s.globals.orderChanges.pendingOrderChanges;
export const selectMutatePendingOrderChanges = (s: SyntheticsState) => s.globals.orderChanges.mutatePendingOrderChanges;
export const selectLoadingOrderKeys = (s: SyntheticsState) => s.globals.orderChanges.loadingOrderKeys;
export const selectCompletedOrderKeys = (s: SyntheticsState) => s.globals.orderChanges.completedOrderKeys;
export const selectFinishOrderChanges = (s: SyntheticsState) => s.globals.orderChanges.finishOrderChanges;
export const selectShowsOrderChangeFinishTime = (s: SyntheticsState) => s.globals.orderChanges.showsFinishTime;

export const selectIsOrderChangeEnabled = createSelector(function selectIsOrderChangeEnabled(q) {
  return getIsOrderChangeEnabled(q(selectOrderChangeConfig));
});

/** The keeper fee of applyOrderUpdate, taken from the order's execution fee */
export const selectOrderChangeApplyFee = createSelector(function selectOrderChangeApplyFee(q) {
  if (!q(selectIsOrderChangeEnabled)) return undefined;

  const gasLimits = q(selectGasLimits);
  const tokensData = q(selectTokensData);
  const gasPrice = q(selectGasPrice);
  if (!gasLimits || !tokensData || gasPrice === undefined) return undefined;

  return getExecutionFee(q(selectChainId), gasLimits, tokensData, ORDER_CHANGE_APPLY_GAS_LIMIT, gasPrice, 0n)
    ?.feeTokenAmount;
});

/** A TWAP shows the change of its latest part: cancelling it requests a cancel of every part at once */
export const makeSelectOrderPendingChange = createSelectorFactory(
  (orderKey: string) =>
    createSelector(function selectOrderPendingChange(q): PendingOrderChange | undefined {
      const order = q((s) => getByKey(s.globals.ordersInfo.ordersInfoData, orderKey));
      const pendingOrderChanges = q(selectPendingOrderChanges);

      if (!order) {
        return undefined;
      }

      if (!isTwapOrder(order)) {
        return pendingOrderChanges[order.key];
      }

      let latest: PendingOrderChange | undefined;

      for (const part of order.orders) {
        const change = pendingOrderChanges[part.key];

        if (change && (!latest || change.effectiveTime > latest.effectiveTime)) {
          latest = change;
        }
      }

      return latest;
    }),
  PER_ORDER_SELECTOR_CACHE_SIZE
);

/** A TWAP waits until every part is read */
export const makeSelectIsOrderChangeLoading = createSelectorFactory(
  (orderKey: string) =>
    createSelector(function selectIsOrderChangeLoading(q) {
      const order = q((s) => getByKey(s.globals.ordersInfo.ordersInfoData, orderKey));
      const loadingOrderKeys = q(selectLoadingOrderKeys);

      if (!order || loadingOrderKeys.size === 0) {
        return false;
      }

      const keys = isTwapOrder(order) ? order.orders.map((part) => part.key) : [order.key];

      return keys.some((key) => loadingOrderKeys.has(key));
    }),
  PER_ORDER_SELECTOR_CACHE_SIZE
);

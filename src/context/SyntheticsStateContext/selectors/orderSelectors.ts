import { getClosingPool, getIsSizeIncreasePendingOrder } from "domain/synthetics/markets/closingMarkets";
import {
  OrderErrors,
  PositionOrderInfo,
  getOrderErrors,
  getOrderPositionKey,
  isIncreaseOrderType,
  isOrderForPosition,
  isPositionOrder,
  isTriggerDecreaseOrderType,
  isTwapOrder,
  sortPositionOrders,
} from "domain/synthetics/orders";
import { isEntryOrderForPosition } from "domain/synthetics/orders/entryOrders";
import {
  getOrderDecreaseRemainingPositionMarginState,
  getOrderIncreaseNextPositionValues,
  getOrderIncreaseProjection,
  getOrderIncreaseResultingPositionMarginState,
  getTwapIncreaseOrderSequentialMarginState,
} from "domain/synthetics/orders/utils";
import { getIsPositionInfoLoaded } from "domain/synthetics/positions";
import { getByKey } from "lib/objects";
import { isTwapPositionOrder } from "sdk/utils/orders";

import { SyntheticsState } from "../SyntheticsStateContextProvider";
import { createSelector, createSelectorFactory, PER_ORDER_SELECTOR_CACHE_SIZE } from "../utils";
import {
  selectChainId,
  selectIsPositionsLoading,
  selectJitLiquidityMap,
  selectMarketsInfoData,
  makeSelectPositionConstants,
  selectProDiscountFactor,
  selectFeeDiscountFactor,
  selectPositionsInfoData,
  selectUiFeeFactor,
  selectUserReferralInfo,
} from "./globalSelectors";
import { selectIsSetAcceptablePriceImpactEnabled } from "./settingsSelectors";
import { makeSelectFindSwapPath } from "./tradeSelectors";

const selectOrdersInfoData = (s: SyntheticsState) => s.globals.ordersInfo.ordersInfoData;

export const makeSelectOrderExistingPosition = createSelectorFactory(
  (orderKey: string) =>
    createSelector(function selectOrderExistingPosition(q) {
      const order = q((s) => getByKey(selectOrdersInfoData(s), orderKey));

      if (!order) return undefined;

      const position = q((s) => getByKey(selectPositionsInfoData(s), getOrderPositionKey(order)));

      return getIsPositionInfoLoaded(position) ? position : undefined;
    }),
  PER_ORDER_SELECTOR_CACHE_SIZE
);

export const makeSelectOrderIncreaseProjection = createSelectorFactory(
  (orderKey: string, triggerPrice: bigint | undefined, sizeDeltaUsd: bigint | undefined) =>
    createSelector(function selectOrderIncreaseProjection(q) {
      if (q(selectIsPositionsLoading)) {
        return undefined;
      }

      const order = q((s) => getByKey(selectOrdersInfoData(s), orderKey));

      if (!order || !isIncreaseOrderType(order.orderType) || isTwapOrder(order) || sizeDeltaUsd === undefined) {
        return undefined;
      }

      const positionOrder = order as PositionOrderInfo;

      if (!positionOrder.marketInfo) {
        return undefined;
      }

      return getOrderIncreaseProjection({
        order: positionOrder,
        position: q(makeSelectOrderExistingPosition(orderKey)),
        triggerPrice,
        sizeDeltaUsd,
        findSwapPath: q(
          makeSelectFindSwapPath(
            order.initialCollateralTokenAddress,
            order.targetCollateralToken.address,
            undefined,
            positionOrder.swapPath
          )
        ),
        uiFeeFactor: q(selectUiFeeFactor),
        chainId: q(selectChainId),
        marketsInfoData: q(selectMarketsInfoData),
        isSetAcceptablePriceImpactEnabled: q(selectIsSetAcceptablePriceImpactEnabled),
        userReferralInfo: q(selectUserReferralInfo),
        proDiscountFactor: q(selectProDiscountFactor),
        feeDiscountFactor: q(selectFeeDiscountFactor),
      });
    }),
  PER_ORDER_SELECTOR_CACHE_SIZE
);

export const makeSelectOrderIncreaseNextPositionValues = createSelectorFactory(
  (orderKey: string, triggerPrice: bigint | undefined, sizeDeltaUsd: bigint | undefined, isPnlInLeverage: boolean) =>
    createSelector(function selectOrderIncreaseNextPositionValues(q) {
      const projection = q(makeSelectOrderIncreaseProjection(orderKey, triggerPrice, sizeDeltaUsd));
      const { minCollateralUsd } = q(makeSelectPositionConstants(projection?.order.marketAddress));

      if (!projection || minCollateralUsd === undefined) {
        return undefined;
      }

      return getOrderIncreaseNextPositionValues({
        projection,
        minCollateralUsd,
        userReferralInfo: q(selectUserReferralInfo),
        isPnlInLeverage,
        proDiscountFactor: q(selectProDiscountFactor),
        feeDiscountFactor: q(selectFeeDiscountFactor),
      });
    }),
  PER_ORDER_SELECTOR_CACHE_SIZE
);

export const makeSelectOrderIncreaseResultingPositionMarginState = createSelectorFactory(
  (orderKey: string, triggerPrice: bigint | undefined, sizeDeltaUsd: bigint | undefined) =>
    createSelector(function selectOrderIncreaseResultingPositionMarginState(q) {
      const projection = q(makeSelectOrderIncreaseProjection(orderKey, triggerPrice, sizeDeltaUsd));
      const { minCollateralUsd } = q(makeSelectPositionConstants(projection?.order.marketAddress));

      if (!projection || minCollateralUsd === undefined) {
        return undefined;
      }

      return getOrderIncreaseResultingPositionMarginState({
        projection,
        minCollateralUsd,
        userReferralInfo: q(selectUserReferralInfo),
        proDiscountFactor: q(selectProDiscountFactor),
        feeDiscountFactor: q(selectFeeDiscountFactor),
      });
    }),
  PER_ORDER_SELECTOR_CACHE_SIZE
);

export const makeSelectOrderDecreaseRemainingPositionMarginState = createSelectorFactory(
  (orderKey: string, triggerPrice: bigint | undefined, sizeDeltaUsd: bigint | undefined) =>
    createSelector(function selectOrderDecreaseRemainingPositionMarginState(q) {
      if (q(selectIsPositionsLoading)) {
        return undefined;
      }

      const order = q((s) => getByKey(selectOrdersInfoData(s), orderKey));

      if (!order || !isTriggerDecreaseOrderType(order.orderType) || isTwapOrder(order) || sizeDeltaUsd === undefined) {
        return undefined;
      }

      const { minCollateralUsd, minPositionSizeUsd } = q(makeSelectPositionConstants(order.marketAddress));

      if (minCollateralUsd === undefined || minPositionSizeUsd === undefined) {
        return undefined;
      }

      return getOrderDecreaseRemainingPositionMarginState({
        order: order as PositionOrderInfo,
        position: q(makeSelectOrderExistingPosition(orderKey)),
        triggerPrice,
        sizeDeltaUsd,
        minCollateralUsd,
        minPositionSizeUsd,
        uiFeeFactor: q(selectUiFeeFactor),
        userReferralInfo: q(selectUserReferralInfo),
        proDiscountFactor: q(selectProDiscountFactor),
        feeDiscountFactor: q(selectFeeDiscountFactor),
        isSetAcceptablePriceImpactEnabled: q(selectIsSetAcceptablePriceImpactEnabled),
      });
    }),
  PER_ORDER_SELECTOR_CACHE_SIZE
);

export const makeSelectTwapIncreaseOrderSequentialMarginState = createSelectorFactory(
  (orderKey: string) =>
    createSelector(function selectTwapIncreaseOrderSequentialMarginState(q) {
      if (q(selectIsPositionsLoading)) {
        return undefined;
      }

      const order = q((s) => getByKey(selectOrdersInfoData(s), orderKey));

      if (!order || !isTwapPositionOrder(order) || !isIncreaseOrderType(order.orderType) || !order.marketInfo) {
        return undefined;
      }

      const { minCollateralUsd } = q(makeSelectPositionConstants(order.marketAddress));

      if (minCollateralUsd === undefined) {
        return undefined;
      }

      return getTwapIncreaseOrderSequentialMarginState({
        order,
        position: q(makeSelectOrderExistingPosition(orderKey)),
        uiFeeFactor: q(selectUiFeeFactor),
        chainId: q(selectChainId),
        marketsInfoData: q(selectMarketsInfoData),
        userReferralInfo: q(selectUserReferralInfo),
        proDiscountFactor: q(selectProDiscountFactor),
        feeDiscountFactor: q(selectFeeDiscountFactor),
        minCollateralUsd,
      });
    }),
  PER_ORDER_SELECTOR_CACHE_SIZE
);

export const makeSelectOrderClosingPool = createSelectorFactory(
  (orderKey: string | undefined) =>
    createSelector(function selectOrderClosingPool(q) {
      const order = q((s) => (orderKey ? getByKey(selectOrdersInfoData(s), orderKey) : undefined));

      if (!order || !isPositionOrder(order)) {
        return undefined;
      }

      return getClosingPool(q(selectChainId), q(selectMarketsInfoData), order.marketInfo, Date.now());
    }),
  PER_ORDER_SELECTOR_CACHE_SIZE
);

export const makeSelectIsSizeOrderInClosedPool = createSelectorFactory(
  (orderKey: string) =>
    createSelector(function selectIsSizeOrderInClosedPool(q) {
      const order = q((s) => getByKey(selectOrdersInfoData(s), orderKey));

      return Boolean(
        order && q(makeSelectOrderClosingPool(orderKey))?.isClosed && getIsSizeIncreasePendingOrder(order)
      );
    }),
  PER_ORDER_SELECTOR_CACHE_SIZE
);

export const makeSelectOrderErrorByOrderKey = createSelectorFactory(
  (orderId: string | undefined) =>
    createSelector(function selectOrderErrorByOrderId(q): OrderErrors {
      const orderInfo = q((s) => (orderId ? selectOrdersInfoData(s)?.[orderId] : undefined));
      const positionsInfoData = q(selectIsPositionsLoading) ? undefined : q(selectPositionsInfoData);
      const marketsInfoData = q(selectMarketsInfoData);
      const isSetAcceptablePriceImpactEnabled = q(selectIsSetAcceptablePriceImpactEnabled);

      if (!orderInfo) return { errors: [], level: undefined };
      if (!marketsInfoData) return { errors: [], level: undefined };

      const jitLiquidityMap = q(selectJitLiquidityMap);

      const { triggerPrice, sizeDeltaUsd } = orderInfo as PositionOrderInfo;
      const isTwapIncrease = isIncreaseOrderType(orderInfo.orderType) && isTwapOrder(orderInfo);
      const isRestingIncrease = isIncreaseOrderType(orderInfo.orderType) && !isTwapIncrease && sizeDeltaUsd > 0n;
      const isRestingTriggerDecrease = isTriggerDecreaseOrderType(orderInfo.orderType) && !isTwapOrder(orderInfo);

      const nextPositionValues = isRestingIncrease
        ? q(makeSelectOrderIncreaseNextPositionValues(orderInfo.key, triggerPrice, sizeDeltaUsd, false))
        : undefined;
      const resultingPositionMarginState = isRestingIncrease
        ? q(makeSelectOrderIncreaseResultingPositionMarginState(orderInfo.key, triggerPrice, sizeDeltaUsd))
        : isTwapIncrease
          ? q(makeSelectTwapIncreaseOrderSequentialMarginState(orderInfo.key))?.marginState
          : isRestingTriggerDecrease
            ? q(makeSelectOrderDecreaseRemainingPositionMarginState(orderInfo.key, triggerPrice, sizeDeltaUsd))
            : undefined;

      const { minCollateralUsd } = q(makeSelectPositionConstants(orderInfo.marketAddress));
      const userReferralInfo = q(selectUserReferralInfo);

      // TP/SL placed with a pending increase wait for the position it opens
      const positionKey = getOrderPositionKey(orderInfo);
      const hasIncreaseOrderForPosition =
        isTriggerDecreaseOrderType(orderInfo.orderType) &&
        Object.values(q(selectOrdersInfoData) || {}).some((order) => isEntryOrderForPosition(order, positionKey));

      const { errors, level } = getOrderErrors({
        order: orderInfo,
        positionsInfoData,
        marketsInfoData,
        isSetAcceptablePriceImpactEnabled,
        jitLiquidityMap,
        nextPositionValues,
        minCollateralUsd,
        userReferralInfo,
        proDiscountFactor: q(selectProDiscountFactor),
        feeDiscountFactor: q(selectFeeDiscountFactor),
        resultingPositionMarginState,
        closingPool: q(makeSelectOrderClosingPool(orderId)),
        hasIncreaseOrderForPosition,
      });

      return { errors, level };
    }),
  PER_ORDER_SELECTOR_CACHE_SIZE
);

export const makeSelectOrdersByPositionKey = createSelectorFactory((positionKey: string | undefined) =>
  createSelector(function selectOrdersByPositionKey(q) {
    if (!positionKey) {
      q(() => null);
      return [];
    }

    const ordersInfoData = q(selectOrdersInfoData);
    const orders = Object.values(ordersInfoData || {});
    return orders.filter((order) => isOrderForPosition(order, positionKey)) as PositionOrderInfo[];
  })
);

export const makeSelectOrdersWithErrorsByPositionKey = createSelectorFactory((positionKey: string | undefined) =>
  createSelector(function selectOrdersByPositionKey(q) {
    const positionOrders = q(makeSelectOrdersByPositionKey(positionKey));

    sortPositionOrders(positionOrders);

    return positionOrders.map((order) => {
      const selector = makeSelectOrderErrorByOrderKey(order.key);
      const orderErrors = q(selector);
      return { order, orderErrors };
    });
  })
);

export const selectOrderErrorsCount = createSelector(function selectOrderErrorsCount(q) {
  const ordersInfoData = q(selectOrdersInfoData);
  const orders = Object.values(ordersInfoData || {});
  const res = {
    warnings: 0,
    errors: 0,
  };

  orders.forEach((order) => {
    const selector = makeSelectOrderErrorByOrderKey(order.key);
    const x = q(selector);
    if (!x) return false;
    if (x.level === "error") res.errors++;
    if (x.level === "warning") res.warnings++;
  });

  return res;
});

export const selectOrdersCount = createSelector(function selectOrdersCount(q) {
  const ordersInfoData = q(selectOrdersInfoData);
  return Object.keys(ordersInfoData || {}).length;
});

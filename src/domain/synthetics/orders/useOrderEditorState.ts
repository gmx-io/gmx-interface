import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { USD_DECIMALS } from "config/factors";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import { isBoundaryAcceptablePrice } from "domain/prices";
import { BN_ZERO, getBasisPoints, MaxUint256, parseValue } from "lib/numbers";
import { getByKey } from "lib/objects";
import { bigMath } from "sdk/utils/bigmath";
import { isIncreaseOrderType, isSwapOrderType } from "sdk/utils/orders";
import { applySlippageToPrice } from "sdk/utils/trade";

import { getStoredTpSlTriggerPrice } from "./triggerPriceInput";
import { EditingOrderState, OrderInfo, OrdersInfoData, PositionOrderInfo } from "./types";

export type OrderEditorState = ReturnType<typeof useOrderEditorState>;

export function useOrderEditorState(ordersInfoData: OrdersInfoData | undefined) {
  const [cancellingOrdersKeys, setCancellingOrdersKeys] = useState<string[]>([]);
  const [editingOrderState, setEditingOrderState] = useState<EditingOrderState>();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [sizeInputValue, setSizeInputValue] = useState("");
  const [triggerPriceInputValue, setTriggerPriceInputValue] = useState("");
  const [isReceiveSeparated, setIsReceiveSeparated] = useState<boolean>();

  /* eslint-disable react/hook-use-state */
  const [triggerRatioInputValue, _setTriggerRatioInputValue] = useState<string>("");
  const [selectedAllowedSwapSlippageBps, _setSelectedAllowedSwapSlippageBps] = useState<bigint>();
  /* eslint-enable react/hook-use-state */

  const [defaultAllowedSwapSlippageBps, setDefaultAllowedSwapSlippageBps] = useState<bigint>();
  const [shouldCalculateMinOutputAmount, setShouldCalculateMinOutputAmount] = useState(false);

  const setTriggerRatioInputValue = useCallback(
    (value: string) => {
      _setTriggerRatioInputValue(value);
      setShouldCalculateMinOutputAmount(true);
    },
    [_setTriggerRatioInputValue]
  );

  const setSelectedAllowedSwapSlippageBps = useCallback(
    (value: bigint, shouldCalculateMinOutputAmount = true) => {
      _setSelectedAllowedSwapSlippageBps(value);
      setShouldCalculateMinOutputAmount(shouldCalculateMinOutputAmount);
    },
    [_setSelectedAllowedSwapSlippageBps]
  );

  const editingOrderKeyRef = useRef<string | undefined>(undefined);

  const updateEditingOrderState = useCallback((nextState: EditingOrderState | undefined) => {
    // re-targeting the open order, e.g. dragging its chart line, keeps what the editor already filled in
    const isSameOpenOrder = nextState !== undefined && nextState.orderKey === editingOrderKeyRef.current;
    editingOrderKeyRef.current = nextState?.orderKey;

    if (!isSameOpenOrder) {
      setSizeInputValue("");
      setTriggerPriceInputValue("");
      _setTriggerRatioInputValue("");
      setIsReceiveSeparated(undefined);
      setShouldCalculateMinOutputAmount(false);
    }

    setEditingOrderState(nextState);
  }, []);

  const order = getByKey(ordersInfoData, editingOrderState?.orderKey);

  const triggerPrice = useMemo(() => {
    const order = getByKey(ordersInfoData, editingOrderState?.orderKey);
    const storedTriggerPrice = getStoredTpSlTriggerPrice(order, triggerPriceInputValue);

    if (storedTriggerPrice !== undefined) {
      return storedTriggerPrice;
    }

    let triggerPrice = parseValue(triggerPriceInputValue || "0", USD_DECIMALS);

    if (triggerPrice === 0n) {
      triggerPrice = undefined;
    }

    if (order && !isSwapOrderType(order.orderType)) {
      const positionOrder = order as PositionOrderInfo;
      const toToken = positionOrder?.indexToken;

      if (triggerPrice !== undefined && toToken?.visualMultiplier) {
        triggerPrice = triggerPrice / BigInt(toToken?.visualMultiplier ?? 1);
      }
    }

    return triggerPrice;
  }, [editingOrderState?.orderKey, ordersInfoData, triggerPriceInputValue]);

  const { acceptablePrice, acceptablePriceImpactBps, initialAcceptablePriceImpactBps, setAcceptablePriceImpactBps } =
    useAcceptablePrice(order, triggerPrice);

  return useMemo(() => {
    return {
      cancellingOrdersKeys,
      setCancellingOrdersKeys,
      editingOrderState,
      setEditingOrderState: updateEditingOrderState,
      isSubmitting,
      setIsSubmitting,
      sizeInputValue,
      setSizeInputValue,
      triggerPriceInputValue,
      setTriggerPriceInputValue,
      triggerRatioInputValue,
      setTriggerRatioInputValue,
      isReceiveSeparated,
      setIsReceiveSeparated,

      defaultAllowedSwapSlippageBps,
      setDefaultAllowedSwapSlippageBps,
      selectedAllowedSwapSlippageBps,
      setSelectedAllowedSwapSlippageBps,

      acceptablePrice,
      acceptablePriceImpactBps,
      initialAcceptablePriceImpactBps,
      setAcceptablePriceImpactBps,

      shouldCalculateMinOutputAmount,
      setShouldCalculateMinOutputAmount,
    };
  }, [
    acceptablePrice,
    acceptablePriceImpactBps,
    cancellingOrdersKeys,
    editingOrderState,
    updateEditingOrderState,
    initialAcceptablePriceImpactBps,
    isSubmitting,
    setAcceptablePriceImpactBps,
    sizeInputValue,
    triggerPriceInputValue,
    triggerRatioInputValue,
    isReceiveSeparated,

    defaultAllowedSwapSlippageBps,
    setDefaultAllowedSwapSlippageBps,
    selectedAllowedSwapSlippageBps,
    setSelectedAllowedSwapSlippageBps,

    shouldCalculateMinOutputAmount,
    setShouldCalculateMinOutputAmount,

    setTriggerRatioInputValue,
  ]);
}

function useAcceptablePrice(
  order: OrderInfo | undefined,
  triggerPrice: bigint | undefined
): {
  acceptablePrice: bigint;
  initialAcceptablePriceImpactBps: bigint;
  acceptablePriceImpactBps: bigint;
  setAcceptablePriceImpactBps: (bps: bigint) => void;
} {
  const { isSetAcceptablePriceImpactEnabled } = useSettings();
  const isSwapOrder = order ? isSwapOrderType(order.orderType) : false;

  let initialAcceptablePriceImpactBps = BN_ZERO;
  if (order && !isSwapOrder) {
    const positionOrder = order as PositionOrderInfo;
    const initialAcceptablePrice = positionOrder.acceptablePrice;
    const initialTriggerPrice = positionOrder.triggerPrice;
    const initialPriceDelta =
      initialAcceptablePrice === undefined ? 0n : bigMath.abs(initialAcceptablePrice - (initialTriggerPrice ?? 0n));
    initialAcceptablePriceImpactBps =
      initialTriggerPrice === 0n ? 0n : getBasisPoints(initialPriceDelta, initialTriggerPrice);
  }

  const [acceptablePriceImpactBps, setAcceptablePriceImpactBps] = useState(initialAcceptablePriceImpactBps);
  const storedAcceptablePrice = (order as PositionOrderInfo | undefined)?.acceptablePrice?.toString();
  // the stored impact is measured from the stored trigger, so a trigger changed elsewhere resets it too
  const storedTriggerPrice = (order as PositionOrderInfo | undefined)?.triggerPrice?.toString();

  useEffect(() => {
    if (!order) {
      setAcceptablePriceImpactBps(initialAcceptablePriceImpactBps);
    }

    if (initialAcceptablePriceImpactBps === acceptablePriceImpactBps) {
      return;
    }

    setAcceptablePriceImpactBps(initialAcceptablePriceImpactBps);
    // Safety: when user opens edit modal while the request is still in progress
    // we want to force set value when the request is finished
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storedAcceptablePrice, storedTriggerPrice]);

  let acceptablePrice = BN_ZERO;
  if (order && !isSwapOrder) {
    const positionOrder = order as PositionOrderInfo;
    const isIncrease = isIncreaseOrderType(order.orderType);
    // without the setting the impact input is hidden, so a value left from another order must not count as an edit
    const isImpactUntouched =
      !isSetAcceptablePriceImpactEnabled || acceptablePriceImpactBps === initialAcceptablePriceImpactBps;
    const isTriggerUntouched = triggerPrice === undefined || triggerPrice === positionOrder.triggerPrice;

    if (isImpactUntouched && isTriggerUntouched) {
      // an edit keeps the stored price: a bound set at creation, on another device or by another client
      acceptablePrice = positionOrder.acceptablePrice;
    } else if (isImpactUntouched && isBoundaryAcceptablePrice(positionOrder.acceptablePrice)) {
      // no bound stays no bound; a stored 0 on a buy (or max on a sell) never executes, so this side's value is signed
      acceptablePrice = isIncrease === order.isLong ? MaxUint256 : 0n;
    } else if (isImpactUntouched && triggerPrice !== undefined && positionOrder.triggerPrice > 0n) {
      // a moved trigger moves the stored bound by the same ratio, so the order can still execute at its new trigger
      acceptablePrice = bigMath.mulDiv(positionOrder.acceptablePrice, triggerPrice, positionOrder.triggerPrice);
    } else {
      acceptablePrice = applySlippageToPrice(
        Number(acceptablePriceImpactBps),
        triggerPrice ?? positionOrder.triggerPrice,
        isIncrease,
        order.isLong
      );
    }
  }

  return {
    acceptablePrice,
    acceptablePriceImpactBps,
    initialAcceptablePriceImpactBps,
    setAcceptablePriceImpactBps,
  };
}

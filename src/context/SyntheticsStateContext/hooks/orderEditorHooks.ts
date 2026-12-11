import type { OrderInfo } from "domain/synthetics/orders/types";

import {
  makeSelectOrderEditorOrderBatch,
  selectCancellingOrdersKeys,
  selectEditingOrderState,
  selectSetCancellingOrdersKeys,
  selectSetEditingOrderState,
  selectOrderEditorSetSizeInputValue,
  selectOrderEditorSetTriggerPriceInputValue,
  selectOrderEditorSetTriggerRatioInputValue,
  selectOrderEditorSizeInputValue,
  selectOrderEditorTriggerPriceInputValue,
  selectOrderEditorTriggerRatioInputValue,
  selectOrderEditorIsSubmitting,
  selectOrderEditorAcquireSubmission,
  selectOrderEditorIsReceiveSeparated,
  selectOrderEditorSetIsReceiveSeparated,
} from "../selectors/orderEditorSelectors";
import { useSelector } from "../utils";

export function useOrderEditorOrderBatch(
  order: OrderInfo,
  closeSizeUsd: bigint,
  isEvmNetwork: boolean,
  isWalletReady: boolean
) {
  const initial = useSelector((s) =>
    s.orderEditor.editingOrderState?.orderKey === order.key && s.globals.account === order.account
      ? s.orderEditor.openedInitial
      : undefined
  );
  return useSelector(makeSelectOrderEditorOrderBatch(closeSizeUsd, isEvmNetwork, isWalletReady, initial));
}

export const useCancellingOrdersKeysState = () => {
  const cancellingOrdersKeys = useSelector(selectCancellingOrdersKeys);
  const setCancellingOrdersKeys = useSelector(selectSetCancellingOrdersKeys);
  return [cancellingOrdersKeys, setCancellingOrdersKeys] as const;
};

export const useEditingOrderState = () => {
  const editingOrderState = useSelector(selectEditingOrderState);
  const setEditingOrderState = useSelector(selectSetEditingOrderState);
  return [editingOrderState, setEditingOrderState] as const;
};

export const useOrderEditorIsSubmittingState = () => {
  const isSubmitting = useSelector(selectOrderEditorIsSubmitting);
  const acquireSubmission = useSelector(selectOrderEditorAcquireSubmission);
  return [isSubmitting, acquireSubmission] as const;
};

export const useOrderEditorSizeInputValueState = () => {
  const sizeInputValue = useSelector(selectOrderEditorSizeInputValue);
  const setSizeInputValue = useSelector(selectOrderEditorSetSizeInputValue);
  return [sizeInputValue, setSizeInputValue] as const;
};

export const useOrderEditorTriggerPriceInputValueState = () => {
  const triggerPriceInputValue = useSelector(selectOrderEditorTriggerPriceInputValue);
  const setTriggerPriceInputValue = useSelector(selectOrderEditorSetTriggerPriceInputValue);
  return [triggerPriceInputValue, setTriggerPriceInputValue] as const;
};

export const useOrderEditorIsReceiveSeparatedState = () => {
  const isReceiveSeparated = useSelector(selectOrderEditorIsReceiveSeparated);
  const setIsReceiveSeparated = useSelector(selectOrderEditorSetIsReceiveSeparated);
  return [isReceiveSeparated, setIsReceiveSeparated] as const;
};

export const useOrderEditorTriggerRatioInputValueState = () => {
  const triggerRatioInputValue = useSelector(selectOrderEditorTriggerRatioInputValue);
  const setTriggerRatioInputValue = useSelector(selectOrderEditorSetTriggerRatioInputValue);
  return [triggerRatioInputValue, setTriggerRatioInputValue] as const;
};

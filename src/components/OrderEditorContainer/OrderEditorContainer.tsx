import { useCallback, useMemo } from "react";

import { useEditingOrderState } from "context/SyntheticsStateContext/hooks/orderEditorHooks";
import { selectAccount } from "context/SyntheticsStateContext/selectors/globalSelectors";
import {
  selectEditingOrderState,
  selectOrderEditorOrder,
} from "context/SyntheticsStateContext/selectors/orderEditorSelectors";
import { selectPositionEditorPosition } from "context/SyntheticsStateContext/selectors/positionEditorSelectors";
import { useCalcSelector, useSelector } from "context/SyntheticsStateContext/utils";

import { OrderEditor } from "components/OrderEditor/OrderEditor";

export function OrderEditorContainer() {
  const editingOrder = useSelector(selectOrderEditorOrder);
  const [editingOrderState, setEditingOrderState] = useEditingOrderState();
  const account = useSelector(selectAccount);
  const calcSelector = useCalcSelector();
  const orderKey = editingOrderState?.orderKey;

  const handleClose = useCallback(() => {
    // A check or send can finish after the wallet, edited order, or modal stacked above it has changed.
    const canClose = calcSelector(
      (s) =>
        selectAccount(s) === account &&
        selectEditingOrderState(s)?.orderKey === orderKey &&
        !selectPositionEditorPosition(s)
    );
    if (!canClose) return;
    setEditingOrderState(undefined);
  }, [account, calcSelector, orderKey, setEditingOrderState]);

  const handleBack = useMemo(
    () => () => {
      setEditingOrderState({ orderKey: undefined, source: "OrdersModal" });
    },
    [setEditingOrderState]
  );

  if (!editingOrderState || !editingOrder) {
    return null;
  }

  const shouldShowBack = editingOrderState.source === "OrdersModal";

  return (
    <OrderEditor
      key={`${account}:${editingOrder.key}`}
      order={editingOrder}
      source={editingOrderState.source}
      onClose={handleClose}
      onBack={shouldShowBack ? handleBack : undefined}
    />
  );
}

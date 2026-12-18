import { useEffect } from "react";

import {
  selectPoolsDetailsAvailableOperations,
  selectPoolsDetailsOperation,
  selectPoolsDetailsSetOperation,
} from "context/PoolsDetailsContext/selectors";
import { selectShiftAvailableMarkets } from "context/SyntheticsStateContext/selectors/shiftSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { Operation } from "domain/synthetics/markets/types";

export function useGmSwapBoxOperation() {
  const operation = useSelector(selectPoolsDetailsOperation);
  const setOperation = useSelector(selectPoolsDetailsSetOperation);
  const availableOperations = useSelector(selectPoolsDetailsAvailableOperations);
  const shiftAvailableMarkets = useSelector(selectShiftAvailableMarkets);
  // Wait for market availability before replacing a stored or deep-linked operation.
  const operationToRender =
    shiftAvailableMarkets.length > 0 && !availableOperations.includes(operation) ? Operation.Deposit : operation;
  useEffect(() => {
    if (operationToRender !== operation) setOperation(operationToRender);
  }, [operation, operationToRender, setOperation]);
  return operationToRender;
}

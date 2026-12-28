import type { OrderTxnSender } from "domain/synthetics/orders/orderTxnSender";
import { takeValidationResult, type ValidationResult } from "domain/synthetics/trade/utils/validation";

export function getTradeboxOrderError({
  batchError,
  tradeError,
  draftError,
}: {
  batchError: ReturnType<OrderTxnSender["getOrderBatchError"]>;
  tradeError: ValidationResult;
  draftError: string | undefined;
}): ValidationResult {
  // Data must settle before a preview can explain itself. A plan or fee error must not mask a field the user can fix.
  if (batchError.phase === "prerequisite") return batchError;
  return takeValidationResult(tradeError, draftError ? { buttonErrorMessage: draftError } : undefined, batchError);
}

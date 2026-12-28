import type { OrderBatchUpdateParams } from "./orderBatch";

type UpdateInitial = NonNullable<OrderBatchUpdateParams["initial"]>;

// Snapshot values, not the live OrderInfo. The full form params otherwise cannot distinguish
// an unchanged field from an instruction to put back that field after an external order update.
export function getOrderBatchUpdateInitial({
  sizeDeltaUsd,
  triggerPrice,
  acceptablePrice,
}: UpdateInitial): UpdateInitial {
  return { sizeDeltaUsd, triggerPrice, acceptablePrice };
}

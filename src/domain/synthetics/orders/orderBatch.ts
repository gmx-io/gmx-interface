import type {
  BatchOrderTxnParams,
  CancelOrderTxnParams,
  DecreasePositionOrderParams,
  IncreasePositionOrderParams,
  SwapOrderParams,
  UpdateOrderParams,
} from "sdk/utils/orderTransactions";

// Values are persisted in pending Solana submissions; older records can lack an origin or a key.
export enum OrderTxnOrigin {
  Tradebox = "tradebox",
  Close = "close",
  EditCollateral = "editCollateral",
  Triggers = "triggers",
  Update = "update",
  Cancel = "cancel",
}

export enum OrderBatchEntryList {
  Create = "create",
  Update = "update",
  Cancel = "cancel",
}

export type OrderBatchEntryRef = { list: OrderBatchEntryList; index: number };
export type OrderTxnTarget = { positionKey: string | undefined; orderKey: string | undefined };
// A neutral edit describes complete SDK fields. Preserve their original values to detect an intervening order update.
export type OrderBatchUpdateParams = UpdateOrderParams & {
  initial?: Pick<UpdateOrderParams, "sizeDeltaUsd" | "triggerPrice" | "acceptablePrice">;
};
export type OrderBatchIncreaseParams = IncreasePositionOrderParams & {
  /** Final routed collateral floor in token units, after slippage. */
  minCollateralOutput?: bigint;
};

export type OrderBatch = {
  createOrderParams: (SwapOrderParams | OrderBatchIncreaseParams | DecreasePositionOrderParams)[];
  updateOrderParams: OrderBatchUpdateParams[];
  cancelOrderParams: CancelOrderTxnParams[];
  origin: OrderTxnOrigin;
  target: OrderTxnTarget;
  evmTxnParams: BatchOrderTxnParams | undefined;
};

export function getOrderBatchEntryRefs(batch: OrderBatch): OrderBatchEntryRef[] {
  const refs: OrderBatchEntryRef[] = [];
  function append(list: OrderBatchEntryList, count: number) {
    for (let index = 0; index < count; index++) refs.push({ list, index });
  }
  append(OrderBatchEntryList.Create, batch.createOrderParams.length);
  append(OrderBatchEntryList.Update, batch.updateOrderParams.length);
  append(OrderBatchEntryList.Cancel, batch.cancelOrderParams.length);
  return refs;
}

export function getIsOrderBatchSent({
  orderBatch,
  result,
}: {
  orderBatch: OrderBatch;
  result: { sentEntries: readonly OrderBatchEntryRef[] };
}): boolean {
  const created = orderBatch.createOrderParams.length;
  const updated = orderBatch.updateOrderParams.length;
  const cancelled = orderBatch.cancelOrderParams.length;
  const count = created + updated + cancelled;
  if (!count || count !== result.sentEntries.length) return false;
  const seen = new Uint8Array(count);
  for (const { list, index } of result.sentEntries) {
    let offset: number;
    let length: number;
    switch (list) {
      case OrderBatchEntryList.Create:
        offset = 0;
        length = created;
        break;
      case OrderBatchEntryList.Update:
        offset = created;
        length = updated;
        break;
      case OrderBatchEntryList.Cancel:
        offset = created + updated;
        length = cancelled;
        break;
      default:
        return false;
    }
    if (!Number.isInteger(index) || index < 0 || index >= length || seen[offset + index]) return false;
    seen[offset + index] = 1;
  }
  return true;
}

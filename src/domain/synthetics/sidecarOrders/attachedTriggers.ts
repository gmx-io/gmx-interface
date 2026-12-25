import { OrderType } from "sdk/utils/orders/types";
import type { DecreasePositionAmounts } from "sdk/utils/trade/types";

import type { SidecarOrderEntry } from "./types";

/** An unchanged row, or a new row whose price was cleared, submits nothing. */
export function isActiveAttachedTrigger(entry: SidecarOrderEntry): boolean {
  return entry.txnType !== null && !(entry.txnType === "create" && entry.price.value === null && !entry.price.error);
}

/** An attached trigger must create a valid TP/SL; edits must never become fresh creates. */
export function getAttachedTriggerAmounts(entry: SidecarOrderEntry): DecreasePositionAmounts | "tpslEdit" | "tpsl" {
  if (entry.txnType !== "create") return "tpslEdit";
  const amounts = entry.decreaseAmounts;
  if (
    !amounts ||
    (amounts.triggerOrderType !== OrderType.LimitDecrease && amounts.triggerOrderType !== OrderType.StopLossDecrease) ||
    entry.price.error ||
    entry.sizeUsd.error ||
    entry.percentage.error
  )
    return "tpsl";
  return amounts;
}

import { FULL_POSITION_CLOSE_SIZE_DELTA_USD } from "domain/tpsl/utils";
import { appUsdToGmsolUsd, gmsolUsdToAppUsd, U128_MAX } from "sdk/utils/gmsol/units";
import { isTriggerDecreaseOrderType } from "sdk/utils/orders";
import type { OrderType } from "sdk/utils/orders/types";

import { isGmsolTriggerKind } from "../transactions/orderKinds";
import type { GmsolPositionOrderKind } from "../transactions/types";

/** TP/SL execution caps oversized requests to the position; other order kinds require finite sizes. */
export function toGmsolOrderSize(sizeDeltaUsd: bigint, kind: GmsolPositionOrderKind) {
  return isGmsolTriggerKind(kind) && sizeDeltaUsd === FULL_POSITION_CLOSE_SIZE_DELTA_USD
    ? U128_MAX
    : appUsdToGmsolUsd(sizeDeltaUsd, "floor");
}

// gmx-api already serves 30-decimal USD. Normalize only the exact protocol maximum, never a fixed-size order.
export function normalizeGmsolOrderSize(sizeDeltaUsd: bigint, orderType: OrderType) {
  return isTriggerDecreaseOrderType(orderType) && sizeDeltaUsd === gmsolUsdToAppUsd(U128_MAX)
    ? FULL_POSITION_CLOSE_SIZE_DELTA_USD
    : sizeDeltaUsd;
}

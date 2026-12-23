import { getGmsolWrappedToken } from "config/gmsol/tokenLookup";
import type { OrdersInfoData } from "domain/synthetics/orders/types";
import { convertApiOrderToOrder } from "domain/synthetics/orders/useOrders";
import type { AggregatedOrdersDataResult } from "domain/synthetics/orders/useOrdersInfo";
import { setOrderInfoTitle } from "domain/synthetics/orders/utils";
import type { MarketsInfoData } from "sdk/utils/markets/types";
import { getOrderInfo } from "sdk/utils/orders";
import type { ApiOrderInfo } from "sdk/utils/orders/types";
import type { TokensData } from "sdk/utils/tokens/types";

import { getAccountGapError, type GmsolMarketsUnavailableError } from "../markets/gmsolMarketsUnavailable";
import { resolveGmsolAccountSnapshot } from "../resolveGmsolAccountSnapshot";

function toApiOrder(apiOrder: ApiOrderInfo): ApiOrderInfo {
  const order = { ...apiOrder };
  delete order.actionState;
  delete order.orderAccount;
  delete order.positionAccount;
  delete order.rentReceiver;
  delete order.pendingChange;
  delete order.pendingEffectiveAt;
  return order;
}

type GmsolOrdersSnapshot = { data: OrdersInfoData; freshData: OrdersInfoData; uncoveredMarketAddresses: string[] };

export function composeGmsolOrdersInfo(
  apiOrders: ApiOrderInfo[],
  {
    marketsInfoData,
    tokensData,
    previousData,
  }: { marketsInfoData: MarketsInfoData; tokensData: TokensData; previousData: OrdersInfoData | undefined }
): GmsolOrdersSnapshot {
  const wrappedNativeToken = getGmsolWrappedToken();
  const ordersInfoData: OrdersInfoData = {};
  const activeOrders: ApiOrderInfo[] = [];

  for (const apiOrder of apiOrders) {
    if (apiOrder.actionState === "completed" || apiOrder.actionState === "cancelled") {
      continue;
    }
    activeOrders.push(apiOrder);

    const order = convertApiOrderToOrder(toApiOrder(apiOrder));
    const orderInfo = getOrderInfo({ marketsInfoData, tokensData, wrappedNativeToken, order });

    if (!orderInfo) {
      continue;
    }

    if (apiOrder.orderAccount && apiOrder.rentReceiver && apiOrder.actionState && apiOrder.escrowTokens) {
      orderInfo.solana = {
        orderAccount: apiOrder.orderAccount,
        rentReceiver: apiOrder.rentReceiver,
        actionState: apiOrder.actionState,
        positionAccount: apiOrder.positionAccount,
        referrer: apiOrder.referrer,
        callback: apiOrder.callback,
        escrowTokens: apiOrder.escrowTokens,
        pendingChange: apiOrder.pendingChange,
        pendingEffectiveAt: apiOrder.pendingEffectiveAt,
      };
    }

    setOrderInfoTitle(orderInfo, marketsInfoData[order.marketAddress]?.indexToken);
    ordersInfoData[orderInfo.key] = orderInfo;
  }

  return {
    ...resolveGmsolAccountSnapshot({ items: activeOrders, data: ordersInfoData, previousData }),
    // Keep the freshly enriched rows separate from the display list that can retain earlier rows.
    freshData: ordersInfoData,
  };
}

export function getGmsolOrdersInfoResult({
  composed,
  cached,
  requestError,
  isSyncing,
  marketsUnavailable,
}: {
  composed: GmsolOrdersSnapshot | undefined;
  cached: OrdersInfoData | undefined;
  requestError: Error | undefined;
  isSyncing: boolean | undefined;
  marketsUnavailable: GmsolMarketsUnavailableError | undefined;
}): AggregatedOrdersDataResult {
  const marketFailure = marketsUnavailable?.reason === "coverage" ? undefined : marketsUnavailable;
  const ordersInfoData = composed?.data ?? (marketFailure ? cached : undefined);
  const error =
    requestError ??
    (composed ? getAccountGapError(composed.uncoveredMarketAddresses, marketsUnavailable) : marketFailure);
  if (!ordersInfoData) return error ? { isLoading: false, error } : { isLoading: true };
  return {
    ordersInfoData,
    freshOrdersInfoData: requestError ? undefined : composed?.freshData,
    count: Object.keys(ordersInfoData).length,
    isSyncing,
    isLoading: false,
    error,
  };
}

import type { Address } from "viem";

import { getContract } from "config/contracts";
import { accountOrderListKey, accountPositionListKey, hashedPositionKey } from "config/dataStore";
import { MaxUint256 } from "lib/numbers";
import { getPublicClientWithRpc } from "lib/wallets/walletConfig";
import { abis } from "sdk/abis";
import type { ContractsChainId } from "sdk/configs/chains";
import { getOrderKeys, isIncreaseOrderType, isOrderForPosition, isTriggerDecreaseOrderType } from "sdk/utils/orders";
import type { OrderInfo, OrdersInfoData, PositionOrderInfo } from "sdk/utils/orders/types";
import { getPositionKey } from "sdk/utils/positions";

import { isMarginDepositOrder } from "./marginDeposit";

type OrphanedTriggerOrders = {
  account: string;
  marketAddress: string;
  collateralAddress: string;
  isLong: boolean;
  orders: PositionOrderInfo[];
  // listed orders that can still open the position: the list can still show some that are already gone on chain
  entryOrderKeys: string[];
};

// TP/SL placed with an entry order are separate orders: when a cancel removes the last order that can open their
// position, they wait for the next position in this market, direction and collateral and execute on it.
// Returns the TP/SL of each slot the cancel touches, with the other entries the list shows for that slot.
export function getTriggerOrdersOrphanedByCancel({
  cancelledOrders,
  ordersInfoData,
}: {
  cancelledOrders: OrderInfo[];
  ordersInfoData: OrdersInfoData;
}): OrphanedTriggerOrders[] {
  const cancelledKeys = new Set(cancelledOrders.map((order) => order.key));
  const remainingOrders = Object.values(ordersInfoData).filter((order) => !cancelledKeys.has(order.key));
  const orphanedByPosition = new Map<string, OrphanedTriggerOrders>();

  for (const cancelledOrder of cancelledOrders) {
    if (!canOpenPosition(cancelledOrder)) {
      continue;
    }

    const { account, marketAddress, isLong } = cancelledOrder as PositionOrderInfo;
    const collateralAddress = getEntryCollateralAddress(cancelledOrder as PositionOrderInfo);
    const positionKey = getEntryPositionKey(cancelledOrder as PositionOrderInfo);

    if (orphanedByPosition.has(positionKey)) {
      continue;
    }

    const orders = remainingOrders.filter(
      (order) => !order.isTwap && isTriggerDecreaseOrderType(order.orderType) && isOrderForPosition(order, positionKey)
    ) as PositionOrderInfo[];

    if (orders.length > 0) {
      const entryOrderKeys = remainingOrders
        .filter((order) => isEntryOrderForPosition(order, positionKey))
        .flatMap(getOrderKeys);

      orphanedByPosition.set(positionKey, {
        account,
        marketAddress,
        collateralAddress,
        isLong,
        orders,
        entryOrderKeys,
      });
    }
  }

  return [...orphanedByPosition.values()];
}

function canOpenPosition(order: OrderInfo) {
  return isIncreaseOrderType(order.orderType) && !isMarginDepositOrder(order);
}

// not isOrderForPosition: it skips the collateral of market orders
export function isEntryOrderForPosition(order: OrderInfo, positionKey: string) {
  return canOpenPosition(order) && getEntryPositionKey(order as PositionOrderInfo) === positionKey;
}

function getEntryCollateralAddress({ targetCollateralToken }: PositionOrderInfo) {
  return targetCollateralToken.isNative && targetCollateralToken.wrappedAddress
    ? targetCollateralToken.wrappedAddress
    : targetCollateralToken.address;
}

function getEntryPositionKey(order: PositionOrderInfo) {
  return getPositionKey(order.account, order.marketAddress, getEntryCollateralAddress(order), order.isLong);
}

// The orders list lags behind the chain: it leaves orders out (a new order until the next update, a market order for
// 15 s, an order in a market without prices) and still shows orders already cancelled or executed. So the TP/SL go
// only while the chain has no position for them, no other entry of theirs and no order the list does not show.
// A TP/SL already gone is left out: cancelling a missing order reverts the whole batch.
export async function fetchOrphanedTriggerOrdersToCancel({
  chainId,
  cancelledOrders,
  ordersInfoData,
}: {
  chainId: ContractsChainId;
  cancelledOrders: OrderInfo[];
  ordersInfoData: OrdersInfoData | undefined;
}): Promise<OrderInfo[]> {
  const orphanedTriggerOrders = ordersInfoData
    ? getTriggerOrdersOrphanedByCancel({ cancelledOrders, ordersInfoData })
    : [];

  if (!ordersInfoData || orphanedTriggerOrders.length === 0) {
    return [];
  }

  // the orders list holds the orders of one account
  const { account } = orphanedTriggerOrders[0];
  const dataStoreAddress = getContract(chainId, "DataStore") as Address;

  let chainOrderKeys: readonly string[];
  let chainPositionKeys: readonly string[];
  try {
    [chainOrderKeys, chainPositionKeys] = await getPublicClientWithRpc(chainId).multicall({
      allowFailure: false,
      contracts: [accountOrderListKey(account), accountPositionListKey(account)].map(
        (setKey) =>
          ({
            address: dataStoreAddress,
            abi: abis.DataStore,
            functionName: "getBytes32ValuesAt",
            args: [setKey as `0x${string}`, 0n, MaxUint256],
          }) as const
      ),
    });
  } catch {
    return [];
  }

  const listedOrderKeys = new Set(Object.values(ordersInfoData).flatMap(getOrderKeys));

  if (chainOrderKeys.some((key) => !listedOrderKeys.has(key))) {
    return [];
  }

  const openOrderKeys = new Set(chainOrderKeys);
  const openPositionKeys = new Set(chainPositionKeys);

  return orphanedTriggerOrders.flatMap(({ marketAddress, collateralAddress, isLong, orders, entryOrderKeys }) =>
    openPositionKeys.has(hashedPositionKey(account, marketAddress, collateralAddress, isLong)) ||
    entryOrderKeys.some((key) => openOrderKeys.has(key))
      ? []
      : orders.filter((order) => openOrderKeys.has(order.key))
  );
}

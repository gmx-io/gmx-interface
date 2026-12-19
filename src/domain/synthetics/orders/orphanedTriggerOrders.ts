import type { Address } from "viem";

import { getContract } from "config/contracts";
import { accountOrderListKey, accountPositionListKey, hashedPositionKey } from "config/dataStore";
import { MaxUint256 } from "lib/numbers";
import { getPublicClientWithRpc } from "lib/wallets/walletConfig";
import { abis } from "sdk/abis";
import type { ContractsChainId } from "sdk/configs/chains";
import { getOrderKeys, isOrderForPosition, isTriggerDecreaseOrderType } from "sdk/utils/orders";
import type { OrderInfo, OrdersInfoData, PositionOrderInfo } from "sdk/utils/orders/types";
import { getPositionKey } from "sdk/utils/positions";

import { canOpenPosition, getEntryCollateralAddress, isEntryOrderForPosition } from "./entryOrders";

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

  return getTriggerOrdersInSlots({
    slots: cancelledOrders.filter(canOpenPosition).map((order) => getEntryPositionSlot(order as PositionOrderInfo)),
    remainingOrders: Object.values(ordersInfoData).filter((order) => !cancelledKeys.has(order.key)),
  });
}

export type PositionSlot = Pick<OrphanedTriggerOrders, "account" | "marketAddress" | "collateralAddress" | "isLong">;

export function getEntryPositionSlot(order: PositionOrderInfo): PositionSlot {
  return {
    account: order.account,
    marketAddress: order.marketAddress,
    collateralAddress: getEntryCollateralAddress(order),
    isLong: order.isLong,
  };
}

function getTriggerOrdersInSlots({ slots, remainingOrders }: { slots: PositionSlot[]; remainingOrders: OrderInfo[] }) {
  const orphanedByPosition = new Map<string, OrphanedTriggerOrders>();

  for (const slot of slots) {
    const positionKey = getPositionKey(slot.account, slot.marketAddress, slot.collateralAddress, slot.isLong);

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

      orphanedByPosition.set(positionKey, { ...slot, orders, entryOrderKeys });
    }
  }

  return [...orphanedByPosition.values()];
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
  if (!ordersInfoData) {
    return [];
  }

  return (
    (await filterOrphanedOnChain({
      chainId,
      orphanedTriggerOrders: getTriggerOrdersOrphanedByCancel({ cancelledOrders, ordersInfoData }),
      ordersInfoData,
    })) ?? []
  );
}

// The TP/SL of these slots that the chain leaves without a position and an entry; undefined while that is not known
export async function fetchOrphanedTriggerOrdersInSlots({
  chainId,
  slots,
  ordersInfoData,
}: {
  chainId: ContractsChainId;
  slots: PositionSlot[];
  ordersInfoData: OrdersInfoData;
}): Promise<OrderInfo[] | undefined> {
  return filterOrphanedOnChain({
    chainId,
    orphanedTriggerOrders: getTriggerOrdersInSlots({ slots, remainingOrders: Object.values(ordersInfoData) }),
    ordersInfoData,
  });
}

async function filterOrphanedOnChain({
  chainId,
  orphanedTriggerOrders,
  ordersInfoData,
}: {
  chainId: ContractsChainId;
  orphanedTriggerOrders: OrphanedTriggerOrders[];
  ordersInfoData: OrdersInfoData;
}): Promise<OrderInfo[] | undefined> {
  if (orphanedTriggerOrders.length === 0) {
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
    return undefined;
  }

  const listedOrderKeys = new Set(Object.values(ordersInfoData).flatMap(getOrderKeys));

  if (chainOrderKeys.some((key) => !listedOrderKeys.has(key))) {
    return undefined;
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

import type { Address } from "viem";

import { getContract } from "config/contracts";
import { accountOrderListKey } from "config/dataStore";
import type { OrderStatus } from "context/SyntheticsEvents/types";
import { getPublicClientWithRpc } from "lib/wallets/walletConfig";
import { abis } from "sdk/abis";
import type { ContractsChainId } from "sdk/configs/chains";
import type { OrderType } from "sdk/utils/orders/types";
import { isTriggerDecreaseOrderType } from "sdk/utils/orders/utils";

// a submission creates all of its orders in one transaction, so a similar TP/SL from another transaction is not ours
export function getOutstandingSubmissionTriggerOrders({
  failedOrderStatuses,
  orderStatuses,
}: {
  failedOrderStatuses: OrderStatus[];
  orderStatuses: OrderStatus[];
}): { key: string; isTwap: false; orderType: OrderType }[] {
  const submissionTxnHashes = new Set(failedOrderStatuses.map((status) => status.createdTxnHash).filter(Boolean));

  return orderStatuses.flatMap((status) =>
    status.createdTxnHash !== undefined &&
    submissionTxnHashes.has(status.createdTxnHash) &&
    status.data !== undefined &&
    isTriggerDecreaseOrderType(status.data.orderType) &&
    !status.data.isTwap &&
    !status.executedTxnHash &&
    !status.cancelledTxnHash
      ? [{ key: status.key, isTwap: false as const, orderType: status.data.orderType }]
      : []
  );
}

export async function fetchOpenOrderKeys({
  chainId,
  account,
  orderKeys,
}: {
  chainId: ContractsChainId;
  account: string;
  orderKeys: string[];
}): Promise<string[]> {
  if (orderKeys.length === 0) {
    return [];
  }

  const dataStoreAddress = getContract(chainId, "DataStore") as Address;
  const isOpenList = await getPublicClientWithRpc(chainId).multicall({
    allowFailure: false,
    contracts: orderKeys.map(
      (orderKey) =>
        ({
          address: dataStoreAddress,
          abi: abis.DataStore,
          functionName: "containsBytes32",
          args: [accountOrderListKey(account), orderKey],
        }) as const
    ),
  });

  return orderKeys.filter((_, index) => isOpenList[index]);
}

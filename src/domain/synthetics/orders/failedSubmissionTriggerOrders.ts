import type { Address } from "viem";

import { getContract } from "config/contracts";
import { accountOrderListKey } from "config/dataStore";
import type {
  OrderStatus,
  PendingExpressTxns,
  PendingOrderData,
  RelayTaskStatus,
} from "context/SyntheticsEvents/types";
import { getPendingOrderKey } from "context/SyntheticsEvents/utils";
import { getPublicClientWithRpc } from "lib/wallets/walletConfig";
import { abis } from "sdk/abis";
import type { ContractsChainId } from "sdk/configs/chains";
import type { OrderType } from "sdk/utils/orders/types";
import { isLimitOrderType, isMarketOrderType, isTriggerDecreaseOrderType } from "sdk/utils/orders/utils";

export function getSubmissionTxnHash({
  pendingOrder,
  pendingExpressTxns,
  relayTaskStatuses,
  repricedTxnHashes,
}: {
  pendingOrder: PendingOrderData;
  pendingExpressTxns: PendingExpressTxns;
  relayTaskStatuses: { [taskId: string]: RelayTaskStatus };
  repricedTxnHashes: Record<string, string>;
}): string | undefined {
  if (pendingOrder.transactionHash) {
    let transactionHash = pendingOrder.transactionHash;
    const seen = new Set<string>();

    // a sped-up wallet transaction creates the same orders under a new hash, possibly more than once
    while (repricedTxnHashes[transactionHash] && !seen.has(transactionHash)) {
      seen.add(transactionHash);
      transactionHash = repricedTxnHashes[transactionHash];
    }

    return transactionHash;
  }

  const pendingOrderKey = getPendingOrderKey(pendingOrder);
  // createdAt is stamped once per submission, so it tells two identical trades apart
  const expressTxn = Object.values(pendingExpressTxns).find(
    (txn) => txn.createdAt === pendingOrder.createdAt && txn.pendingOrdersKeys?.includes(pendingOrderKey)
  );

  return expressTxn?.taskId ? relayTaskStatuses[expressTxn.taskId]?.transactionHash : undefined;
}

// a submission creates all of its orders in one transaction, so orders from another transaction are not ours
export function getFailedSubmissionTriggerOrders({
  submissionTxnHash,
  orderStatuses,
}: {
  submissionTxnHash: string | undefined;
  orderStatuses: OrderStatus[];
}): { account: string; orders: { key: string; isTwap: false; orderType: OrderType }[] } | undefined {
  if (!submissionTxnHash) {
    return undefined;
  }

  const submissionOrders = orderStatuses.flatMap((status) =>
    status.createdTxnHash === submissionTxnHash && status.data ? [{ status, data: status.data }] : []
  );
  const failedOrder = submissionOrders.find(
    ({ status, data }) =>
      status.cancelledTxnHash !== undefined && (isMarketOrderType(data.orderType) || isLimitOrderType(data.orderType))
  );

  if (!failedOrder) {
    return undefined;
  }

  return {
    account: failedOrder.data.account,
    orders: submissionOrders.flatMap(({ status, data }) =>
      isTriggerDecreaseOrderType(data.orderType) && !data.isTwap && !status.executedTxnHash && !status.cancelledTxnHash
        ? [{ key: status.key, isTwap: false as const, orderType: data.orderType }]
        : []
    ),
  };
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

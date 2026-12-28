import partition from "lodash/partition";
import { Abi, encodeFunctionData } from "viem";

import { abis } from "abis";
import type { GmxSdk } from "clients/v1";
import { getContract } from "configs/contracts";

import { getDelayedOrderKeys } from "./orderChangeRouting";

export type CancelOrderParams = {
  orderKeys: string[];
};

/** Cancels of delayed orders go in a second transaction to OrderChangeRouter; returns the hash of the last one */
export async function cancelOrdersTxn(sdk: GmxSdk, p: CancelOrderParams) {
  const delayedOrderKeys = await getDelayedOrderKeys(sdk, p.orderKeys);
  const [requestedKeys, otherKeys] = partition(p.orderKeys, (orderKey) => delayedOrderKeys.has(orderKey));
  // OrderChangeRouter takes cancelOrder and multicall with the ExchangeRouter selectors
  const sendCancels = (contractName: "ExchangeRouter" | "OrderChangeRouter", orderKeys: string[]) =>
    sdk.callContract(getContract(sdk.chainId, contractName), abis.ExchangeRouter as Abi, "multicall", [
      createCancelEncodedPayload(orderKeys),
    ]);

  if (requestedKeys.length === 0) {
    return sendCancels("ExchangeRouter", otherKeys);
  }

  if (otherKeys.length > 0) {
    await sendCancels("ExchangeRouter", otherKeys);
  }

  return sendCancels("OrderChangeRouter", requestedKeys);
}

export function createCancelEncodedPayload(orderKeys: (string | null)[] = []) {
  return orderKeys.filter(Boolean).map((orderKey) =>
    encodeFunctionData({
      abi: abis.ExchangeRouter as Abi,
      functionName: "cancelOrder",
      args: [orderKey],
    })
  );
}

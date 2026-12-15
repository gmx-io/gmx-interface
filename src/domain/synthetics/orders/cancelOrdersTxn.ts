import { plural, t } from "@lingui/macro";
import { Signer, ethers } from "ethers";
import partition from "lodash/partition";
import { ReactNode } from "react";
import { encodeFunctionData } from "viem";

import { getContract, tryGetContract } from "config/contracts";
import { callContract } from "lib/contracts";
import { abis } from "sdk/abis";
import type { ContractsChainId } from "sdk/configs/chains";
import { ORDER_CHANGE_DELAY_KEY } from "sdk/configs/dataStore";
import { isDelayedOrderType } from "sdk/utils/orderChanges/utils";
import { isTwapOrder } from "sdk/utils/orders";

import { OrderParams } from "./types";

export type CancelOrderParams = {
  orders: OrderParams[];
  setPendingTxns: (txns: any) => void;
  detailsMsg?: ReactNode;
};

export async function cancelOrdersTxn(chainId: ContractsChainId, signer: Signer, p: CancelOrderParams) {
  const parts = p.orders.flatMap((o) => (isTwapOrder(o) ? o.orders : o)).filter((o) => Boolean(o.key));

  if (parts.length === 0) {
    return undefined;
  }

  // this runs from a toast outside the trade state, so the delay is read here
  const orderChangeDelay = await getOrderChangeDelay(chainId, signer);
  const [delayedParts, otherParts] =
    orderChangeDelay > 0n ? partition(parts, (o) => isDelayedOrderType(o.orderType)) : [[], parts];

  // the order change router takes only delayed order types, so a mix goes out as two transactions
  const groups = [
    { contractName: "ExchangeRouter" as const, keys: otherParts.map((o) => o.key) },
    { contractName: "OrderChangeRouter" as const, keys: delayedParts.map((o) => o.key) },
  ].filter((group) => group.keys.length > 0);

  const ordersText = getOrdersText(p.orders.length);
  let result: Awaited<ReturnType<typeof callContract>> | undefined;

  for (const group of groups) {
    const router = new ethers.Contract(getContract(chainId, group.contractName), abis.ExchangeRouter, signer);
    const multicall = group.keys.map((orderKey) =>
      encodeFunctionData({
        abi: abis.ExchangeRouter,
        functionName: "cancelOrder",
        args: [orderKey],
      })
    );
    const isDelayed = group.contractName === "OrderChangeRouter";

    result = await callContract(chainId, router, "multicall", [multicall], {
      sentMsg: isDelayed ? t`Requesting cancel...` : t`Canceling ${ordersText}...`,
      successMsg: isDelayed ? t`Cancel request sent` : t`${ordersText} canceled`,
      setPendingTxns: p.setPendingTxns,
      detailsMsg: p.detailsMsg,
      // the caller decides how a failure is shown
      hideErrorMsg: true,
    });
  }

  return result;
}

async function getOrderChangeDelay(chainId: ContractsChainId, signer: Signer): Promise<bigint> {
  if (!tryGetContract(chainId, "OrderChangeHandler")) {
    return 0n;
  }

  const dataStore = new ethers.Contract(getContract(chainId, "DataStore"), abis.DataStore, signer);

  return BigInt(await dataStore.getUint(ORDER_CHANGE_DELAY_KEY));
}

export function getCancelOrdersFailMsg(count: number) {
  const ordersText = getOrdersText(count);

  return t`${ordersText} cancellation failed`;
}

function getOrdersText(count: number) {
  return plural(count, {
    one: "Order",
    other: "# Orders",
  });
}

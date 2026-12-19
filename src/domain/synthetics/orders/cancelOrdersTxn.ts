import { plural, t } from "@lingui/macro";
import { Signer, ethers } from "ethers";
import partition from "lodash/partition";
import { ReactNode } from "react";
import { encodeFunctionData } from "viem";

import { getContract, tryGetContract } from "config/contracts";
import {
  getIsOrderChangeRequestConfirmed,
  getOrderChangeRequestToastOptions,
} from "domain/synthetics/orderChanges/orderChangeRequestToasts";
import { getOrderChangePendingMessage } from "domain/synthetics/orderChanges/orderChangeTexts";
import { callContract, showCallContractToast } from "lib/contracts";
import { helperToast } from "lib/helperToast";
import { abis } from "sdk/abis";
import type { ContractsChainId } from "sdk/configs/chains";
import { ORDER_CHANGE_DELAY_KEY, pendingOrderChangeKey } from "sdk/configs/dataStore";
import { getIsDelayedOrderChange } from "sdk/utils/orderChanges/utils";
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

  // this runs from a toast outside the trade state, so the delay and pending changes are read here
  const dataStore = tryGetContract(chainId, "OrderChangeHandler")
    ? new ethers.Contract(getContract(chainId, "DataStore"), abis.DataStore, signer)
    : undefined;
  const orderChangeDelay: bigint = dataStore ? BigInt(await dataStore.getUint(ORDER_CHANGE_DELAY_KEY)) : 0n;
  const [requestedParts, otherParts] = partition(parts, (o) =>
    getIsDelayedOrderChange({ isOrderChangeEnabled: orderChangeDelay > 0n, orderType: o.orderType })
  );
  const delayedParts = dataStore ? await filterNotPendingParts(dataStore, requestedParts) : requestedParts;

  if (delayedParts.length === 0 && otherParts.length === 0) {
    // nothing was sent, so the order notification this cancel can come from stays open
    helperToast.error(getOrderChangePendingMessage(), { keepOtherToasts: true });
    return undefined;
  }

  // the order change router takes only delayed order types, so a mix goes out as two transactions
  const groups = [
    { contractName: "ExchangeRouter" as const, keys: otherParts.map((o) => o.key) },
    { contractName: "OrderChangeRouter" as const, keys: delayedParts.map((o) => o.key) },
  ].filter((group) => group.keys.length > 0);

  const ordersText = getOrdersText(p.orders.length);
  let result: Awaited<ReturnType<typeof callContract>> | undefined;

  for (const [index, group] of groups.entries()) {
    const router = new ethers.Contract(getContract(chainId, group.contractName), abis.ExchangeRouter, signer);
    const multicall = group.keys.map((orderKey) =>
      encodeFunctionData({
        abi: abis.ExchangeRouter,
        functionName: "cancelOrder",
        args: [orderKey],
      })
    );
    const isDelayed = group.contractName === "OrderChangeRouter";
    // the toasts of the second transaction keep the ones of the first
    const keepOtherToasts = index > 0;

    result = await callContract(chainId, router, "multicall", [multicall], {
      sentMsg: t`Canceling ${ordersText}...`,
      successMsg: t`${ordersText} canceled`,
      // a request is confirmed by its event toast with the effective time, which these toasts must not replace
      hideSentMsg: isDelayed,
      hideSuccessMsg: isDelayed,
      setPendingTxns: p.setPendingTxns,
      detailsMsg: p.detailsMsg,
      // the caller decides how a failure is shown
      hideErrorMsg: true,
      keepOtherToasts,
    });

    if (isDelayed && !getIsOrderChangeRequestConfirmed(result.hash)) {
      showCallContractToast({
        chainId,
        sentMsg: t`Requesting cancel...`,
        detailsMsg: p.detailsMsg,
        hash: result.hash,
        ...getOrderChangeRequestToastOptions(group.keys[0]),
        keepOtherToasts,
      });
    }
  }

  return result;
}

// a second request for an order with a pending change reverts
async function filterNotPendingParts(dataStore: ethers.Contract, parts: OrderParams[]) {
  const kinds = await Promise.all(parts.map((o) => dataStore.getUint(pendingOrderChangeKey(o.key, "kind"))));

  return parts.filter((_, index) => BigInt(kinds[index]) === 0n);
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

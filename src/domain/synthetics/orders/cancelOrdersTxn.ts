import { plural, t } from "@lingui/macro";
import { Signer, ethers } from "ethers";
import { ReactNode } from "react";
import { encodeFunctionData } from "viem";

import { getContract } from "config/contracts";
import { callContract } from "lib/contracts";
import { parseError } from "lib/errors";
import { helperToast } from "lib/helperToast";
import { abis } from "sdk/abis";
import type { ContractsChainId } from "sdk/configs/chains";
import { isTwapOrder } from "sdk/utils/orders";

import { getErrorMessage } from "components/Errors/errorToasts";

import { OrderParams } from "./types";

export type CancelOrderParams = {
  orders: OrderParams[];
  setPendingTxns: (txns: any) => void;
  detailsMsg?: ReactNode;
};

export async function cancelOrdersTxn(chainId: ContractsChainId, signer: Signer, p: CancelOrderParams) {
  const router = new ethers.Contract(getContract(chainId, "ExchangeRouter"), abis.ExchangeRouter, signer);

  const orderKeys = p.orders.flatMap((o) => (isTwapOrder(o) ? o.orders.map((o) => o.key as string) : o.key));

  const multicall = orderKeys.filter(Boolean).map((orderKey) =>
    encodeFunctionData({
      abi: abis.ExchangeRouter,
      functionName: "cancelOrder",
      args: [orderKey],
    })
  );

  if (multicall.length === 0) {
    return undefined;
  }

  const count = p.orders.length;

  const ordersText = plural(count, {
    one: "Order",
    other: "# Orders",
  });

  const failMsg = t`${ordersText} cancellation failed`;

  return callContract(chainId, router, "multicall", [multicall], {
    sentMsg: t`Canceling ${ordersText}...`,
    successMsg: t`${ordersText} canceled`,
    failMsg,
    setPendingTxns: p.setPendingTxns,
    detailsMsg: p.detailsMsg,
    hideErrorMsg: true,
  }).catch((error) => {
    // an error toast replaces every other toast, including the notification a rejected request is retried from
    if (!parseError(error)?.isUserRejectedError) {
      const { failMsg: errorMsg, autoCloseToast } = getErrorMessage(chainId, error, failMsg);
      helperToast.error(errorMsg, { autoClose: autoCloseToast });
    }

    throw error;
  });
}

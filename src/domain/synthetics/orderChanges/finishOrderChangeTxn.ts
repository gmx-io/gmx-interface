import { t } from "@lingui/macro";
import { ethers, type Signer } from "ethers";

import { getContract } from "config/contracts";
import type { SetPendingTransactions } from "context/PendingTxnsContext/PendingTxnsContext";
import { callContract } from "lib/contracts";
import type { ContractsChainId } from "sdk/configs/chains";
import { PendingOrderChangeKind } from "sdk/utils/orderChanges/types";
import type { PendingOrderChange } from "sdk/utils/orderChanges/types";

// only these two calls, the full handler ABI is too large for the `abis` registry type
const ORDER_CHANGE_HANDLER_FINISH_ABI = [
  "function completeCancelOrder(bytes32 key)",
  "function applyOrderUpdate(bytes32 key)",
];

/**
 * Anyone can finish a change from effectiveTime + MAX_ORACLE_PRICE_AGE. It is a direct call with the wallet's own
 * signature and gas for every account type: the routers have no relay call for it
 */
export function finishOrderChangeTxn(
  chainId: ContractsChainId,
  signer: Signer,
  { change, setPendingTxns }: { change: PendingOrderChange; setPendingTxns: SetPendingTransactions }
) {
  const handler = new ethers.Contract(
    getContract(chainId, "OrderChangeHandler"),
    ORDER_CHANGE_HANDLER_FINISH_ABI,
    signer
  );
  const isCancel = change.kind === PendingOrderChangeKind.Cancel;

  return callContract(chainId, handler, isCancel ? "completeCancelOrder" : "applyOrderUpdate", [change.orderKey], {
    sentMsg: isCancel ? t`Finishing cancel...` : t`Finishing edit...`,
    successMsg: isCancel ? t`Cancel finished` : t`Edit finished`,
    failMsg: isCancel ? t`Finish cancel failed` : t`Finish edit failed`,
    setPendingTxns,
  });
}

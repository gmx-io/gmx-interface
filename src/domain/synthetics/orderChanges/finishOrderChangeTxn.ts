import { t } from "@lingui/macro";
import { encodeFunctionData, type Hex } from "viem";

import { getContract } from "config/contracts";
import type { SetPendingTransactions } from "context/PendingTxnsContext/PendingTxnsContext";
import { showCallContractToast } from "lib/contracts/callContract";
import { helperToast } from "lib/helperToast";
import { sendWalletTransaction } from "lib/transactions/sendWalletTransaction";
import type { WalletSigner } from "lib/wallets";
import OrderChangeHandlerAbi from "sdk/abis/OrderChangeHandler";
import type { ContractsChainId } from "sdk/configs/chains";
import { PendingOrderChangeKind } from "sdk/utils/orderChanges/types";
import type { PendingOrderChange } from "sdk/utils/orderChanges/types";

import { getErrorMessage } from "components/Errors/errorToasts";

/**
 * Anyone can finish a change from effectiveTime + MAX_ORACLE_PRICE_AGE. It is a direct call with the wallet's own
 * signature and gas for every account type: the routers have no relay call for it
 */
export async function finishOrderChangeTxn(
  chainId: ContractsChainId,
  signer: WalletSigner,
  { change, setPendingTxns }: { change: PendingOrderChange; setPendingTxns: SetPendingTransactions }
) {
  const isCancel = change.kind === PendingOrderChangeKind.Cancel;

  try {
    const result = await sendWalletTransaction({
      chainId,
      signer,
      to: getContract(chainId, "OrderChangeHandler"),
      callData: encodeFunctionData({
        abi: OrderChangeHandlerAbi,
        functionName: isCancel ? "completeCancelOrder" : "applyOrderUpdate",
        args: [change.orderKey as Hex],
      }),
    });
    const hash = result.transactionHash;

    if (hash) {
      showCallContractToast({ chainId, sentMsg: isCancel ? t`Finishing cancel...` : t`Finishing edit...`, hash });
      setPendingTxns((pendingTxns) => [
        ...pendingTxns,
        { hash, chainId, message: isCancel ? t`Cancel finished` : t`Edit finished` },
      ]);
    }

    return result;
  } catch (error) {
    const { failMsg, autoCloseToast } = getErrorMessage(
      chainId,
      error,
      isCancel ? t`Finish cancel failed` : t`Finish edit failed`
    );
    helperToast.error(failMsg, { autoClose: autoCloseToast });

    throw error;
  }
}

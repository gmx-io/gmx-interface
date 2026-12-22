import { t } from "@lingui/macro";
import { toast } from "react-toastify";
import { TransactionReceiptNotFoundError, withRetry, type Address, type Hash } from "viem";

import { NOTICE_TOAST_CONTAINER_ID } from "lib/helperToast";
import { metrics } from "lib/metrics";
import { sleep } from "lib/sleep";
import { AccountType, getAccountType } from "lib/wallets/useAccountType";
import { getPublicClientWithRpc } from "lib/wallets/walletConfig";

const RECEIPT_TIMEOUT_MS = 60_000;
const CHECK_INTERVAL_MS = 2_000;

const sentCounts: Record<string, number> = {};

export async function watchWalletTransaction({
  chainId,
  account,
  hash,
}: {
  chainId: number;
  account: Address;
  hash: Hash;
}) {
  const client = getPublicClientWithRpc(chainId, { skipSolanaGate: true });
  const read = <T>(request: () => Promise<T>) => withRetry(request, { delay: CHECK_INTERVAL_MS, retryCount: Infinity });
  const getNonce = () => read(() => client.getTransactionCount({ address: account }));
  const getIsMined = () =>
    read(() =>
      client.getTransactionReceipt({ hash }).then(
        () => true,
        (error) => {
          if (error instanceof TransactionReceiptNotFoundError) {
            return false;
          }

          throw error;
        }
      )
    );

  const accountKey = `${chainId}:${account}`;
  const previouslySentCount = sentCounts[accountKey] ?? 0;
  sentCounts[accountKey] = previouslySentCount + 1;

  const [sentNonce] = await Promise.all([getNonce(), sleep(RECEIPT_TIMEOUT_MS)]);
  const getIsReplaced = async () => (await getNonce()) - sentNonce >= sentCounts[accountKey] - previouslySentCount;
  const getIsMinedOrReplaced = async () => (await getIsMined()) || (await getIsReplaced());

  if (await getIsMinedOrReplaced()) {
    return;
  }

  const isSmartAccount = (await read(() => getAccountType(account, client))) === AccountType.SmartAccount;

  if (isSmartAccount) {
    return;
  }

  metrics.pushError(new Error("Transaction not found"), "walletTransaction.notFound", { chainId });
  toast.dismiss({ containerId: NOTICE_TOAST_CONTAINER_ID });
  const toastId = toast.error(t`Transaction not found. Check your wallet.`, {
    containerId: NOTICE_TOAST_CONTAINER_ID,
    autoClose: false,
  });

  do {
    await sleep(CHECK_INTERVAL_MS);

    if (await getIsMinedOrReplaced()) {
      toast.dismiss({ id: toastId, containerId: NOTICE_TOAST_CONTAINER_ID });
    }
  } while (toast.isActive(toastId, NOTICE_TOAST_CONTAINER_ID));
}

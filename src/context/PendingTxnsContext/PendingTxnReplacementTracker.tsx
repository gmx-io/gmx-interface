import { useEffect } from "react";
import useSWR from "swr";
import { TransactionNotFoundError, type ReplacementReturnType } from "viem";

import { getPublicClientWithRpc } from "lib/wallets/walletConfig";

import type { PendingTransaction } from "./PendingTxnsContext";

const NOT_FOUND_TIMEOUT_MS = 60_000;
const NOT_FOUND_CHECK_INTERVAL_MS = 10_000;

export function PendingTxnReplacementTracker({
  transaction,
  chainId,
  onReplaced,
  onNotFound,
}: {
  transaction: PendingTransaction;
  chainId: number;
  onReplaced: (transaction: PendingTransaction, replacement: ReplacementReturnType) => void;
  onNotFound: (transaction: PendingTransaction) => void;
}) {
  useSWR(
    ["pendingTxnReplacement", chainId, transaction.hash],
    () =>
      getPublicClientWithRpc(chainId, { skipSolanaGate: true }).waitForTransactionReceipt({
        hash: transaction.hash,
        timeout: 0,
        onReplaced: (replacement) => onReplaced(transaction, replacement),
      }),
    { refreshInterval: 0, revalidateOnFocus: false }
  );

  useEffect(() => {
    let isActive = true;
    let timer = setTimeout(checkIsFound, NOT_FOUND_TIMEOUT_MS);

    async function checkIsFound() {
      const isNotFound = await getPublicClientWithRpc(chainId, { skipSolanaGate: true })
        .getTransaction({ hash: transaction.hash })
        .then(
          () => false,
          (error) => error instanceof TransactionNotFoundError
        );

      if (!isActive) return;

      if (isNotFound) {
        onNotFound(transaction);
      } else {
        timer = setTimeout(checkIsFound, NOT_FOUND_CHECK_INTERVAL_MS);
      }
    }

    return () => {
      isActive = false;
      clearTimeout(timer);
    };
  }, [transaction, chainId, onNotFound]);

  return null;
}

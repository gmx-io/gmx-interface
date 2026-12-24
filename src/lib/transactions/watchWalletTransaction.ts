import { t } from "@lingui/macro";
import { toast } from "react-toastify";
import {
  isAddressEqual,
  TransactionNotFoundError,
  withRetry,
  type Address,
  type Hash,
  type Hex,
  type PublicClient,
  type Transaction,
} from "viem";

import { WALLET_TRANSACTION_TOAST_CONTAINER_ID } from "lib/helperToast";
import { metrics } from "lib/metrics";
import { sleep } from "lib/sleep";
import { AccountType, getAccountType } from "lib/wallets/useAccountType";
import { getPublicClientWithRpc } from "lib/wallets/walletConfig";

import { getLatestTransactionId, setLatestTransactionId } from "./latestTransaction";

const CONFIRMATION_TIMEOUT_MS = 60_000;
const CHECK_INTERVAL_MS = 2_000;

type WalletTransaction = {
  chainId: number;
  account: Address;
  hash: Hash;
  to: Address;
  data: Hex;
  value: bigint;
};

const knownHashes = new Set<Hash>();
const watchedHashes = new Set<Hash>();

export async function watchWalletTransaction(transaction: WalletTransaction) {
  const { hash } = transaction;
  knownHashes.add(hash);
  setLatestTransactionId(hash);

  if (!watchedHashes.has(hash)) {
    watchedHashes.add(hash);
    await showErrorWhileMissing(transaction);
    watchedHashes.delete(hash);
  }
}

async function showErrorWhileMissing({ chainId, account, hash, to, data, value }: WalletTransaction) {
  const client = getPublicClientWithRpc(chainId, { skipSolanaGate: true });
  const read = <T>(request: () => Promise<T>) => withRetry(request, { delay: CHECK_INTERVAL_MS, retryCount: Infinity });

  let [checkedBlock] = await Promise.all([read(() => client.getBlockNumber()), sleep(CONFIRMATION_TIMEOUT_MS)]);
  let isBroadcast = false;

  const getIsReplaced = async () => {
    const latestBlock = await client.getBlockNumber();
    const minedTransactions = await getMinedTransactions({
      client,
      account,
      fromBlock: checkedBlock,
      toBlock: latestBlock,
    });
    const replacement = minedTransactions.find((mined) => {
      const isCancel = mined.to === mined.from && mined.value === 0n && mined.input === "0x";
      const isSameCall =
        mined.to !== null && isAddressEqual(mined.to, to) && mined.input === data && mined.value === value;

      return !knownHashes.has(mined.hash) && (isCancel || isSameCall);
    });

    checkedBlock = latestBlock;

    if (replacement) {
      knownHashes.add(replacement.hash);
    }

    return replacement !== undefined;
  };

  const getIsMinedOrReplaced = async () => {
    const transaction = await read(() =>
      client.getTransaction({ hash }).catch((error) => {
        if (error instanceof TransactionNotFoundError) {
          return undefined;
        }

        throw error;
      })
    );

    if (transaction) {
      isBroadcast = true;

      return transaction.blockNumber !== null;
    }

    return getIsReplaced().catch(() => false);
  };

  if (await getIsMinedOrReplaced()) {
    return;
  }

  const isSmartAccount = (await read(() => getAccountType(account, client))) === AccountType.SmartAccount;

  if (isSmartAccount) {
    return;
  }

  if (!isBroadcast) {
    metrics.pushError(new Error("Transaction not found"), "walletTransaction.notFound", { chainId });
  }

  const getMessage = () => {
    if (isBroadcast) {
      return t`Your wallet hasn't confirmed the transaction yet. Check its status in your wallet before trying again, so it isn't sent twice.`;
    }

    return hash === getLatestTransactionId()
      ? t`Transaction not found. Check your wallet.`
      : t`Previous transaction not found. Check your wallet.`;
  };

  const containerId = WALLET_TRANSACTION_TOAST_CONTAINER_ID;
  let isClosed = false;
  const onClose = () => {
    isClosed = true;
  };

  while (!isClosed) {
    if (toast.isActive(hash, containerId)) {
      toast.update(hash, { containerId, render: getMessage(), delay: undefined });
    } else {
      toast.error(getMessage(), { toastId: hash, containerId, autoClose: false, onClose });
    }

    await sleep(CHECK_INTERVAL_MS);

    if (await getIsMinedOrReplaced()) {
      toast.dismiss({ id: hash, containerId });
      return;
    }
  }
}

async function getMinedTransactions({
  client,
  account,
  fromBlock,
  toBlock,
}: {
  client: PublicClient;
  account: Address;
  fromBlock: bigint;
  toBlock: bigint;
}): Promise<Transaction[]> {
  const [countBefore, countAfter] = await Promise.all(
    [fromBlock, toBlock].map((blockNumber) => client.getTransactionCount({ address: account, blockNumber }))
  );

  if (countAfter <= countBefore) {
    return [];
  }

  if (toBlock - fromBlock === 1n) {
    const { transactions } = await client.getBlock({ blockNumber: toBlock, includeTransactions: true });

    return transactions.filter(({ from }) => isAddressEqual(from, account));
  }

  const middleBlock = (fromBlock + toBlock) / 2n;
  const halves = await Promise.all([
    getMinedTransactions({ client, account, fromBlock, toBlock: middleBlock }),
    getMinedTransactions({ client, account, fromBlock: middleBlock, toBlock }),
  ]);

  return halves.flat();
}

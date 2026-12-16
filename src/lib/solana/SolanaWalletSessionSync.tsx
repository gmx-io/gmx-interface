import {
  useSignTransaction,
  useStandardWallets,
  useWallets,
  type ConnectedStandardSolanaWallet,
} from "@privy-io/react-auth/solana";
import { useEffect, useRef } from "react";

import { getUnsupportedSolanaSignerMessage, type SolanaWalletList } from "lib/wallets/solanaWalletSession";

const chain = "solana:mainnet";
const signFeature = "solana:signTransaction";

function getSignV0Feature(wallet: ConnectedStandardSolanaWallet) {
  const standard = wallet.standardWallet;
  const feature = standard.features[signFeature];
  if (typeof feature?.signTransaction !== "function" || !feature.supportedTransactionVersions?.includes(0))
    return undefined;
  // Privy wraps each account separately, including its embedded wallet. Wallet-wide support is not sufficient.
  const account = standard.accounts.find((account) => account.address === wallet.address);
  if (!account?.features.includes(signFeature) || !account.chains.includes(chain)) return undefined;
  return { feature, account };
}

function canSignV0(wallet: ConnectedStandardSolanaWallet) {
  return Boolean(getSignV0Feature(wallet));
}

export default function SolanaWalletSessionSync({
  walletId,
  onChange,
}: {
  walletId: string | undefined;
  onChange: (update: SolanaWalletList) => void;
}) {
  const { wallets, ready } = useWallets();
  const { signTransaction } = useSignTransaction();
  // Privy returns a new signing function on every render. Keep it out of the session publication effect.
  const signTransactionRef = useRef(signTransaction);
  signTransactionRef.current = signTransaction;
  const { wallets: standardWallets, ready: standardReady } = useStandardWallets();
  const silentConnectAttempted = useRef<string>();

  useEffect(() => {
    onChange({
      ready: ready && standardReady,
      wallets: wallets.map((wallet) => ({
        address: wallet.address,
        walletId: wallet.standardWallet.name,
        signTransaction: canSignV0(wallet)
          ? async (transaction) => {
              // Account permissions can change while preparing the transaction.
              if (!canSignV0(wallet)) throw new Error(getUnsupportedSolanaSignerMessage());
              const result = await signTransactionRef.current({ transaction, wallet, chain });
              return result.signedTransaction;
            }
          : undefined,
        signAllTransactions: canSignV0(wallet)
          ? async (transactions) => {
              if (!transactions.length) return [];
              if (transactions.length === 1) {
                if (!canSignV0(wallet)) throw new Error(getUnsupportedSolanaSignerMessage());
                const result = await signTransactionRef.current({ transaction: transactions[0], wallet, chain });
                return [result.signedTransaction];
              }
              const signable = getSignV0Feature(wallet);
              if (!signable) throw new Error(getUnsupportedSolanaSignerMessage());
              const results = await signable.feature.signTransaction(
                ...transactions.map((transaction) => ({
                  account: signable.account,
                  transaction,
                  chain: chain as `${string}:${string}`,
                }))
              );
              if (results.length !== transactions.length) {
                throw new Error(getUnsupportedSolanaSignerMessage());
              }
              return results.map((item) => item.signedTransaction);
            }
          : undefined,
        // TokenPocket's Solana provider has no standard:disconnect; calling disconnect() throws and
        // leaves the wallet connected in Privy.
        disconnect: wallet.standardWallet.features["standard:disconnect"]
          ? () => wallet.disconnect()
          : () => Promise.resolve(),
      })),
    });
  }, [onChange, ready, standardReady, wallets]);

  useEffect(() => () => onChange({ ready: false, wallets: [] }), [onChange]);

  useEffect(() => {
    if (!standardReady || !walletId || wallets.some((wallet) => wallet.standardWallet.name === walletId)) {
      return;
    }

    // Privy only auto-connects Phantom when privy:connections has a Phantom EVM entry, so a
    // Solana-only Phantom never restores. Ask the wallet itself for accounts it already authorized.
    const connect = standardWallets.find((wallet) => wallet.name === walletId)?.features["standard:connect"]?.connect;
    if (!connect || silentConnectAttempted.current === walletId) {
      return;
    }

    silentConnectAttempted.current = walletId;
    // A wallet that never authorized this site rejects silent connect. The session timeout ends the placeholder.
    void connect({ silent: true }).catch(() => undefined);
  }, [standardReady, standardWallets, walletId, wallets]);

  return null;
}

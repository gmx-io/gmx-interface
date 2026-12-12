import { usePrivy } from "@privy-io/react-auth";
import { useCreateWallet } from "@privy-io/react-auth/solana";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { SOLANA_WALLET_LOCAL_STORAGE_KEY } from "config/localStorage";
import SolanaWalletSessionSync from "lib/solana/SolanaWalletSessionSync";
import { Storage } from "lib/storage/Storage";
import { solanaActiveSession } from "lib/wallets/activeSolanaSession";
import { logoutPrivyIfNoEmbeddedWallets } from "lib/wallets/privyWalletLogout";
import type {
  SolanaWalletList,
  SolanaWalletSessionContextValue,
  SolanaWalletSelection,
} from "lib/wallets/solanaWalletSession";

// Wallets that never restore (no prior authorization), or a Privy that never reports ready, must not leave
// the header on the placeholder. If Privy reports ready before the timer ends, the wallet gets a full timeout from then.
const RESTORE_TIMEOUT_MS = 4_000;

export default function SolanaWalletSessionState({
  onChange,
}: {
  onChange: (session: SolanaWalletSessionContextValue) => void;
}) {
  const storage = useMemo(
    () =>
      new Storage<{ walletId: string | undefined; selection: SolanaWalletSelection | undefined }>(
        SOLANA_WALLET_LOCAL_STORAGE_KEY
      ),
    []
  );
  const [legacyWalletId, setLegacyWalletId] = useState(() => storage.get("walletId"));
  const [selection, setSelection] = useState(() => storage.get("selection"));
  const [listed, setListed] = useState<SolanaWalletList>({ ready: false, wallets: [] });
  const [restoreTimedOut, setRestoreTimedOut] = useState(false);
  const { authenticated, user, logout } = usePrivy();
  const hasPrivySession = authenticated || Boolean(user);
  const { createWallet } = useCreateWallet();
  const createWalletRef = useRef(createWallet);
  createWalletRef.current = createWallet;
  const createEmbeddedWallet = useCallback(async () => (await createWalletRef.current()).wallet.address, []);

  const rememberConnectedWallet = useCallback(
    (next: SolanaWalletSelection | undefined) => {
      solanaActiveSession.publishWallet(undefined);
      storage.set("walletId", undefined);
      storage.set("selection", next);
      setLegacyWalletId(undefined);
      setSelection(next);
    },
    [storage]
  );

  const handleWallets = useCallback((update: SolanaWalletList) => {
    setListed(update);
  }, []);

  const wallet =
    selection && (selection.kind === "external" || (authenticated && user && user.id === selection.userId))
      ? listed.wallets.find(
          ({ kind, walletId, address }) =>
            kind === selection.kind && walletId === selection.walletId && address === selection.address
        )
      : undefined;

  useEffect(() => {
    if (!legacyWalletId) return;
    const matches = listed.wallets.filter(({ kind, walletId }) => kind === "external" && walletId === legacyWalletId);
    if (matches.length === 1) {
      const { kind, walletId, address } = matches[0];
      rememberConnectedWallet({ kind, walletId, address });
    }
  }, [legacyWalletId, listed.wallets, rememberConnectedWallet]);

  const remembered = selection?.walletId ?? legacyWalletId;
  useEffect(() => {
    if (!remembered || wallet) {
      setRestoreTimedOut(false);
      return;
    }

    const timeoutId = window.setTimeout(() => setRestoreTimedOut(true), RESTORE_TIMEOUT_MS);
    return () => window.clearTimeout(timeoutId);
  }, [listed.ready, wallet, remembered]);

  const disconnect = useMemo(
    () =>
      wallet
        ? async () => {
            rememberConnectedWallet(undefined);
            if (hasPrivySession) await logoutPrivyIfNoEmbeddedWallets(logout);
          }
        : undefined,
    [hasPrivySession, logout, rememberConnectedWallet, wallet]
  );

  const session = useMemo<SolanaWalletSessionContextValue>(
    () => ({
      address: wallet?.address,
      walletId: wallet?.walletId,
      selection: wallet ? selection : undefined,
      disconnect,
      isRestoring: Boolean(remembered) && !wallet && !restoreTimedOut,
      signTransaction: wallet?.signTransaction,
      signAllTransactions: wallet?.signAllTransactions,
      wallets: listed.wallets,
      ready: listed.ready,
      createEmbeddedWallet,
      rememberConnectedWallet,
    }),
    [createEmbeddedWallet, disconnect, listed, rememberConnectedWallet, remembered, restoreTimedOut, selection, wallet]
  );

  useEffect(() => {
    solanaActiveSession.publishWallet(session);
    onChange(session);
  }, [onChange, session]);

  useEffect(() => () => solanaActiveSession.publishWallet(undefined), []);

  return (
    <SolanaWalletSessionSync
      externalWalletId={selection?.kind === "external" ? selection.walletId : legacyWalletId}
      onChange={handleWallets}
    />
  );
}

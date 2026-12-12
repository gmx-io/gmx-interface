import { t } from "@lingui/macro";
import { Component, Suspense, createContext, lazy, useContext, useState, type ReactNode } from "react";

import { SOLANA_WALLET_LOCAL_STORAGE_KEY } from "config/localStorage";
import { Storage } from "lib/storage/Storage";

export type SolanaConnectedWallet = {
  address: string;
  walletId: string;
  kind: "external" | "embedded";
  // Only present for accounts that can sign mainnet v0 transactions without broadcasting.
  signTransaction: ((transaction: Uint8Array) => Promise<Uint8Array>) | undefined;
  signAllTransactions?: ((transactions: Uint8Array[]) => Promise<Uint8Array[]>) | undefined;
};

export function getUnsupportedSolanaSignerMessage() {
  return t`Switch to a wallet that can sign Solana v0 transactions without sending them`;
}

export type SolanaWalletSelection = Pick<SolanaConnectedWallet, "kind" | "address" | "walletId"> & { userId?: string };

export function getRememberedSolanaWallet() {
  return new Storage<{ walletId: string; selection: SolanaWalletSelection }>(
    SOLANA_WALLET_LOCAL_STORAGE_KEY
  ).getState();
}

export function getRememberedSolanaWalletId() {
  const { selection, walletId } = getRememberedSolanaWallet();
  return selection?.walletId ?? walletId;
}

export type SolanaWalletList = {
  ready: boolean;
  wallets: SolanaConnectedWallet[];
};

export type SolanaWalletSession = {
  walletId?: string;
  address: string | undefined;
  /** Name of the connected wallet (e.g. Phantom). */
  walletId: string | undefined;
  disconnect: (() => Promise<void>) | undefined;
  isRestoring: boolean;
  selection?: SolanaWalletSelection;
  signTransaction?: SolanaConnectedWallet["signTransaction"];
  signAllTransactions?: SolanaConnectedWallet["signAllTransactions"];
};

export type SolanaWalletSessionContextValue = SolanaWalletSession & {
  wallets: SolanaConnectedWallet[];
  ready: boolean;
  createEmbeddedWallet?: () => Promise<string>;
  rememberConnectedWallet: (selection: SolanaWalletSelection) => void;
};

const defaultSession: SolanaWalletSessionContextValue = {
  address: undefined,
  walletId: undefined,
  disconnect: undefined,
  isRestoring: false,
  signTransaction: undefined,
  signAllTransactions: undefined,
  wallets: [],
  ready: false,
  rememberConnectedWallet: () => undefined,
};

// Until the session chunk reports, a remembered wallet must not render a clickable Connect wallet.
const restoringSession: SolanaWalletSessionContextValue = {
  ...defaultSession,
  isRestoring: true,
};

export const SolanaWalletSessionContext = createContext<SolanaWalletSessionContextValue>(defaultSession);

const SolanaWalletSessionState = lazy(() => import("lib/solana/SolanaWalletSessionState"));

class SolanaSessionErrorBoundary extends Component<
  { children: ReactNode; onError: () => void },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch() {
    this.props.onError();
  }

  render() {
    return this.state.hasError ? null : this.props.children;
  }
}

export function SolanaWalletSessionProvider({
  enabled,
  rememberedWalletId,
  children,
}: {
  enabled: boolean;
  rememberedWalletId?: string;
  children: ReactNode;
}) {
  const [failed, setFailed] = useState(false);
  const [session, setSession] = useState(rememberedWalletId ? restoringSession : defaultSession);

  if (!enabled) {
    return <SolanaWalletSessionContext.Provider value={defaultSession}>{children}</SolanaWalletSessionContext.Provider>;
  }

  return (
    <SolanaWalletSessionContext.Provider value={failed ? defaultSession : session}>
      {failed ? null : (
        <SolanaSessionErrorBoundary onError={() => setFailed(true)}>
          <Suspense fallback={null}>
            <SolanaWalletSessionState onChange={setSession} />
          </Suspense>
        </SolanaSessionErrorBoundary>
      )}
      {children}
    </SolanaWalletSessionContext.Provider>
  );
}

export function useSolanaWalletSession() {
  return useContext(SolanaWalletSessionContext);
}

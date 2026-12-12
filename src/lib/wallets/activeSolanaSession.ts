import { getIsSolanaNetworkSelected } from "config/solanaNetwork";
import type { SolanaWalletSession } from "lib/wallets/solanaWalletSession";

type PublishedWallet = Pick<
  SolanaWalletSession,
  "address" | "walletId" | "signTransaction" | "signAllTransactions" | "selection"
>;

export type ActiveSolanaSession = { readonly owner: string };

// Lives outside lib/solana so EVM wallet code (Privy logout) can read the selection without loading Solana chunks.
class SolanaActiveSession {
  private wallet: PublishedWallet | undefined;
  private isSolanaSelected = false;
  private session: ActiveSolanaSession | undefined;
  private readonly listeners = new Set<() => void>();
  private stopWatchingNetwork: (() => void) | undefined;

  publishWallet(next: PublishedWallet | undefined) {
    const isWalletChanged =
      next?.address !== this.wallet?.address ||
      next?.walletId !== this.wallet?.walletId ||
      next?.selection !== this.wallet?.selection;
    // The listener only runs while a wallet is published, so importing this module has no side effects.
    if (next?.address && !this.stopWatchingNetwork) {
      this.stopWatchingNetwork = this.watchNetworkChange();
    } else if (!next?.address && this.stopWatchingNetwork) {
      this.stopWatchingNetwork();
      this.stopWatchingNetwork = undefined;
    }
    this.wallet = next;
    if (isWalletChanged) this.renewSession();
  }

  // A new object on every owner or network change makes a switch away and back observable to an ongoing flow.
  renewSession() {
    this.isSolanaSelected = getIsSolanaNetworkSelected();
    this.session = this.wallet?.address && this.isSolanaSelected ? { owner: this.wallet.address } : undefined;
    this.notify();
  }

  getSession() {
    return getIsSolanaNetworkSelected() ? this.session : undefined;
  }

  getSigner() {
    return this.wallet?.signTransaction;
  }

  getBatchSigner() {
    return this.wallet?.signAllTransactions;
  }

  getConnectedSelection() {
    return this.wallet?.selection;
  }

  getIsCurrent(session: ActiveSolanaSession | undefined) {
    return session !== undefined && this.getSession() === session;
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  notify() {
    this.listeners.forEach((listener) => listener());
  }

  watchNetworkChange() {
    const onNetworkChange = () => {
      if (getIsSolanaNetworkSelected() !== this.isSolanaSelected) this.renewSession();
    };
    document.addEventListener("networkChange", onNetworkChange);
    return () => document.removeEventListener("networkChange", onNetworkChange);
  }
}

export const solanaActiveSession = new SolanaActiveSession();

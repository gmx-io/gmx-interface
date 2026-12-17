import { getIsSolanaNetworkSelected } from "config/solanaNetwork";
import type { SolanaWalletSession } from "lib/wallets/solanaWalletSession";

type PublishedWallet = Pick<SolanaWalletSession, "address" | "walletId" | "signTransaction" | "signAllTransactions">;

export type ActiveSolanaSession = { readonly owner: string };

class SolanaActiveSession {
  private wallet: PublishedWallet | undefined;
  private isSolanaSelected = false;
  private session: ActiveSolanaSession | undefined;
  private readonly listeners = new Set<() => void>();

  publishWallet(next: PublishedWallet | undefined) {
    const isOwnerChanged = next?.address !== this.wallet?.address || next?.walletId !== this.wallet?.walletId;
    this.wallet = next;
    if (isOwnerChanged) this.renewSession();
  }

  // A new object on every owner, connector or network change makes a switch away and back observable to an ongoing flow.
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

  getIsCurrent(session: ActiveSolanaSession) {
    return this.getSession() === session;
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
solanaActiveSession.watchNetworkChange();

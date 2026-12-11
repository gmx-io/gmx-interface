import type { LinkedAccountWithMetadata, User } from "@privy-io/react-auth";

import { Storage } from "lib/storage/Storage";

export type EmbeddedWalletChain = "ethereum" | "solana";

const STORAGE_KEY = "PRIVY_WALLET_LOGIN";
const LOGIN_TIMEOUT_MS = 10 * 60_000;

type LoginIntent = { chain: EmbeddedWalletChain; expiresAt: number };

export function storePrivyWalletLogin(chain: EmbeddedWalletChain | undefined) {
  try {
    new Storage<{ intent: LoginIntent | undefined }>(STORAGE_KEY, window.sessionStorage).set(
      "intent",
      chain ? { chain, expiresAt: Date.now() + LOGIN_TIMEOUT_MS } : undefined
    );
  } catch {
    return;
  }
}

export function getPrivyWalletLoginOnRedirect(): EmbeddedWalletChain | undefined {
  const params = new URLSearchParams(window.location.search);
  if (!params.has("privy_oauth_code") && !params.has("privy_oauth_error")) return undefined;

  try {
    const intent = new Storage<{ intent: LoginIntent }>(STORAGE_KEY, window.sessionStorage).get("intent");
    if (intent && intent.expiresAt > Date.now() && (intent.chain === "ethereum" || intent.chain === "solana")) {
      return intent.chain;
    }
  } catch {
    return undefined;
  }
}

export function getPrivyEmbeddedWalletAddress(user: User | null, chain: EmbeddedWalletChain) {
  const wallets = user?.linkedAccounts.filter(
    (account): account is Extract<LinkedAccountWithMetadata, { type: "wallet" }> =>
      account.type === "wallet" && account.chainType === chain && account.walletClientType === "privy"
  );

  return (
    wallets?.find((wallet) => wallet.walletIndex === 0)?.address ??
    (wallets?.length === 1 ? wallets[0].address : undefined)
  );
}

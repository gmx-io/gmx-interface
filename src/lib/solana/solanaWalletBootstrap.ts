import { defaultSolanaRpcsPlugin } from "@privy-io/react-auth/solana";

import { solanaWalletConnectors } from "lib/solana/privySolanaConnectors";
import { getSolanaRpc } from "lib/solana/rpc";
import { getRememberedSolanaWalletId } from "lib/wallets/solanaWalletSession";
import { PRIVY_APP_ID, PRIVY_SOLANA_WALLET_LIST } from "lib/wallets/walletConfig";

// Runs before the app renders, so a missing mainnet entry falls back to Privy's defaults instead of blanking the app.
function getSolanaWalletRpcs() {
  const defaultRpcs = defaultSolanaRpcsPlugin().getDefaultRpcs({ appId: PRIVY_APP_ID });
  const mainnet = defaultRpcs["solana:mainnet"];
  if (!mainnet) {
    // eslint-disable-next-line no-console
    console.warn("Privy has no Solana mainnet RPC configuration; using its defaults");
    return defaultRpcs;
  }

  return { ...defaultRpcs, "solana:mainnet": { ...mainnet, rpc: getSolanaRpc() } };
}

export function startSolanaWallet() {
  return {
    connectors: solanaWalletConnectors,
    rememberedWalletId: getRememberedSolanaWalletId(),
    walletList: PRIVY_SOLANA_WALLET_LIST,
    rpcs: getSolanaWalletRpcs(),
  };
}

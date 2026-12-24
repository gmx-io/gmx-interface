import { toSolanaWalletConnectors } from "@privy-io/react-auth/solana";

import { SOLANA_EXTERNAL_WALLET_IDS } from "lib/wallets/walletConfig";

type SolanaConnectors = ReturnType<typeof toSolanaWalletConnectors>;
type ConnectorList = ReturnType<SolanaConnectors["get"]>;
type OnConnectorsUpdated = (connectors: ConnectorList) => void;

const detectedConnectors = toSolanaWalletConnectors() as SolanaConnectors & {
  _setOnConnectorsUpdated?: (callback: OnConnectorsUpdated) => void;
};
const supportedWallets = new Set<string>(SOLANA_EXTERNAL_WALLET_IDS);

function filterConnectors(connectors: ConnectorList) {
  return connectors.filter(
    (connector) =>
      supportedWallets.has(connector.walletClientType) || connector.walletBranding.id === "walletconnect_solana"
  );
}

export const solanaWalletConnectors = {
  ...detectedConnectors,
  get: () => filterConnectors(detectedConnectors.get()),
  _setOnConnectorsUpdated: (callback: OnConnectorsUpdated) =>
    detectedConnectors._setOnConnectorsUpdated?.((connectors) => callback(filterConnectors(connectors))),
};

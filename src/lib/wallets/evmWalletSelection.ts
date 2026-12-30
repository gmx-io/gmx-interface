import type { ConnectedWallet, User } from "@privy-io/react-auth";
import type { Config, State } from "wagmi";

import { SOLANA_LINKED_EVM_CONNECTORS_LOCAL_STORAGE_KEY } from "config/localStorage";
import { Storage } from "lib/storage/Storage";
import { getPrivyWagmiConnectorId } from "lib/wallets/privyWagmi";
import { getWagmiConfig, getWagmiInitialState } from "lib/wallets/walletConfig";

type EvmWalletSelection = {
  connectorId: string;
  address: string;
  userId?: string;
};

type SavedSelection = EvmWalletSelection | false;
const STORAGE_KEY = "EVM_WALLET_SELECTION";
const listeners = new Set<() => void>();
let selection: SavedSelection | undefined;
let initialized = false;

function getLegacyEvmWalletSelection(state: State | undefined): EvmWalletSelection | undefined {
  const connection =
    state?.current && state.connections instanceof Map ? state.connections.get(state.current) : undefined;
  const address = connection?.accounts[0];
  if (!connection || typeof address !== "string") return undefined;
  const linked = new Storage<{ connectorIds: string[] }>(SOLANA_LINKED_EVM_CONNECTORS_LOCAL_STORAGE_KEY).get(
    "connectorIds"
  );
  if (Array.isArray(linked) && linked.includes(connection.connector.id)) return undefined;

  return { connectorId: connection.connector.id, address };
}

export function getEvmWalletSelection() {
  if (!initialized) {
    const storage = new Storage<{ selection: SavedSelection }>(STORAGE_KEY);
    const stored = storage.get("selection");
    selection = stored ?? getLegacyEvmWalletSelection(getWagmiInitialState());
    if (stored === undefined && selection) storage.set("selection", selection);
    initialized = true;
  }
  return selection;
}

export function subscribeEvmWalletSelection(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function selectEvmWallet(
  wallet: Pick<ConnectedWallet, "address" | "meta" | "walletClientType">,
  userId?: string
) {
  saveEvmWalletSelection({ connectorId: getPrivyWagmiConnectorId(wallet), address: wallet.address, userId });
}

export function saveEvmWalletSelection(next: SavedSelection, config: Config = getWagmiConfig()) {
  selection = next;
  initialized = true;
  new Storage<{ selection: SavedSelection }>(STORAGE_KEY).set("selection", next);
  if (!next) {
    config._internal.connectors.setState([]);
    config.setState((state) => ({ ...state, current: null, connections: new Map(), status: "disconnected" }));
    void config.storage?.removeItem("recentConnectorId");
  }
  listeners.forEach((listener) => listener());
}

export function findSelectedEvmWallet({
  selection,
  wallets,
  user,
}: {
  selection: SavedSelection | undefined;
  wallets: ConnectedWallet[];
  user: User | null;
}) {
  if (!selection || typeof selection.address !== "string" || (selection.userId && selection.userId !== user?.id)) {
    return undefined;
  }

  return wallets.find(
    (wallet) =>
      getPrivyWagmiConnectorId(wallet) === selection.connectorId &&
      wallet.address.toLowerCase() === selection.address.toLowerCase() &&
      (wallet.walletClientType !== "privy" || !!user)
  );
}

export function watchEvmWalletSelection(config: Config) {
  return config.subscribe(
    (state) => state,
    (state, previous) => {
      const connection = state.current ? state.connections.get(state.current) : undefined;
      if (!connection) return;

      const selected = getEvmWalletSelection();
      const { id, uid } = connection.connector;
      const address = connection.accounts[0];
      const selectedAddress =
        selected && typeof selected.address === "string" ? selected.address.toLowerCase() : undefined;
      if (selected && selectedAddress && selected.connectorId === id && selectedAddress === address?.toLowerCase())
        return;

      const prior = previous.current ? previous.connections.get(previous.current) : undefined;
      if (
        selected &&
        !selected.userId &&
        !id.startsWith("io.privy.wallet.") &&
        address &&
        previous.status === "connected" &&
        prior?.connector.uid === uid &&
        prior.accounts[0]?.toLowerCase() === selectedAddress &&
        selected.connectorId === id
      ) {
        saveEvmWalletSelection({ ...selected, address }, config);
        return;
      }

      if (
        selected &&
        prior?.connector.id === selected.connectorId &&
        prior.accounts[0]?.toLowerCase() === selectedAddress
      ) {
        config.setState(previous);
      } else {
        config.setState({ ...state, current: null, connections: new Map(), status: "disconnected" });
      }
    }
  );
}

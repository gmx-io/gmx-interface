import type { WalletListEntry } from "@privy-io/react-auth";
import { createConfig } from "@privy-io/wagmi";
import { deserialize } from "@wagmi/core";
import once from "lodash/once";
import {
  Chain,
  createPublicClient,
  fallback,
  http,
  PublicClient,
  Transport,
  webSocket,
  WebSocketTransport,
} from "viem";
import type { State } from "wagmi";

import { DEFAULT_SETTLEMENT_CHAIN_ID, getViemChain, isTestnetChain } from "config/chains";
import { isDevelopment } from "config/env";
import { PRIVY_APP_ID } from "config/privy";
import { getRpcProviders, RpcConfig } from "config/rpc";
import { RpcPurpose } from "config/rpc";
import { SECONDS_IN_DAY } from "lib/dates";
import { metrics, ViemWsClientConnected, ViemWsClientDisconnected, ViemWsClientError } from "lib/metrics";
import { getWsUrl } from "lib/rpc";
import { fetchEvmRpc } from "lib/rpc/fetchRpc";
import { AnyChainId, VIEM_CHAIN_BY_CHAIN_ID } from "sdk/configs/chains";
import { LRUCache } from "sdk/utils/LruCache";

export { PRIVY_APP_ID };

export const PRIVY_WALLET_LIST = [
  "detected_ethereum_wallets",
  "metamask",
  "rabby_wallet",
  "wallet_connect_qr",
  "coinbase_wallet",
  "safe",
  "binance",
  "base_account",
  "okx_wallet",
  "phantom",
  "wallet_connect",
] as const;

export const SOLANA_EXTERNAL_WALLET_IDS = ["phantom", "solflare", "okx_wallet", "tokenpocket"] as const;

export const PRIVY_SOLANA_WALLET_LIST = [...SOLANA_EXTERNAL_WALLET_IDS, "detected_solana_wallets"] as WalletListEntry[];

export const PRIVY_LOGIN_METHODS = ["wallet", "email", "google", "twitter", "discord", "passkey"] as const;

const PRIVY_WALLET_REQUEST_TIMEOUT_MS = SECONDS_IN_DAY * 1000;

// Privy looks this up by walletClientType and has no wildcard/default timeout setting.
export const PRIVY_SIGNATURE_REQUEST_TIMEOUTS = new Proxy({} as Record<string, number>, {
  get: (_target, walletClientType) =>
    typeof walletClientType === "string" ? PRIVY_WALLET_REQUEST_TIMEOUT_MS : undefined,
});

export function getSupportedChains(): [Chain, ...Chain[]] {
  const defaultChain = getViemChain(DEFAULT_SETTLEMENT_CHAIN_ID);
  const chains = Object.values(VIEM_CHAIN_BY_CHAIN_ID).filter((chain) => isDevelopment() || !isTestnetChain(chain.id));

  return [defaultChain, ...chains.filter((chain) => chain.id !== defaultChain.id)] as [Chain, ...Chain[]];
}

const WAGMI_STORE_KEY = "wagmi.store";

let persistedWagmiState: State | undefined;

export const getWagmiConfig = once(() => {
  const chains = getSupportedChains();

  const transports = chains.reduce(
    (acc, chain) => {
      const transport = getRpcTransport(chain.id as AnyChainId, "default");
      acc[chain.id] = transport;
      return acc;
    },
    {} as Record<number, Transport>
  );

  persistedWagmiState = readPersistedWagmiState();

  return createConfig({
    chains,
    transports,
  });
});

export function getWagmiInitialState(): State | undefined {
  getWagmiConfig();

  return persistedWagmiState;
}

function readPersistedWagmiState(): State | undefined {
  if (typeof localStorage === "undefined") {
    return undefined;
  }

  const persisted = localStorage.getItem(WAGMI_STORE_KEY);

  if (persisted === null) {
    return undefined;
  }

  try {
    return (deserialize(persisted) as { state?: State }).state;
  } catch {
    return undefined;
  }
}

const TRANSPORTS_CACHE = new LRUCache<Transport>(100);
const PUBLIC_CLIENTS_CACHE = new LRUCache<PublicClient>(100);

const HTTP_TRANSPORT_OPTIONS = {
  fetchFn: fetchEvmRpc,
  ...(import.meta.env.MODE === "test"
    ? {
        fetchOptions: {
          headers: {
            Origin: "http://localhost:3010",
          },
        },
      }
    : {}),
};

export function getRpcTransport(
  chainId: AnyChainId,
  purpose: RpcPurpose,
  options?: { skipSolanaGate?: boolean }
): Transport {
  const key = `chainId:${chainId}:purpose:${purpose}:gate:${options?.skipSolanaGate ? 0 : 1}`;
  if (TRANSPORTS_CACHE.has(key)) {
    return TRANSPORTS_CACHE.get(key)!;
  }

  const providers =
    purpose === "express"
      ? [...getRpcProviders(chainId, "express"), ...getRpcProviders(chainId, "default")]
      : getRpcProviders(chainId, purpose);

  const transport = fallback(
    providers.map((provider: RpcConfig) =>
      http(
        provider.url,
        options?.skipSolanaGate ? { ...HTTP_TRANSPORT_OPTIONS, fetchFn: fetch } : HTTP_TRANSPORT_OPTIONS
      )
    )
  );
  TRANSPORTS_CACHE.set(key, transport);
  return transport;
}

export function getPublicClientWithRpc(
  chainId: number,
  options: { withWs?: boolean; withExpress?: boolean; skipSolanaGate?: boolean } = {
    withWs: false,
    withExpress: false,
  }
): PublicClient {
  const normalizedOptions = options.withWs ? { withWs: true, withExpress: false } : options;
  const key = `chainId:${chainId}:ws:${normalizedOptions.withWs ? 1 : 0}:express:${normalizedOptions.withExpress ? 1 : 0}:gate:${options.skipSolanaGate ? 0 : 1}`;
  if (PUBLIC_CLIENTS_CACHE.has(key)) {
    return PUBLIC_CLIENTS_CACHE.get(key)!;
  }

  let transport: Transport;
  let isWsTransport = false;
  if (normalizedOptions.withWs) {
    const wsUrl = getWsUrl(chainId as AnyChainId);
    if (!wsUrl) {
      // eslint-disable-next-line no-console
      console.warn(`No WebSocket URL found for chain id: ${chainId}. Using HTTP instead.`);
      transport = getRpcTransport(chainId as AnyChainId, "default", { skipSolanaGate: options.skipSolanaGate });
    } else {
      // watchContractEventWithReconnect owns reconnects
      transport = webSocket(wsUrl, { reconnect: false });

      isWsTransport = true;
    }
  } else if (normalizedOptions.withExpress) {
    transport = getRpcTransport(chainId as AnyChainId, "express", { skipSolanaGate: options.skipSolanaGate });
  } else {
    transport = getRpcTransport(chainId as AnyChainId, "default", { skipSolanaGate: options.skipSolanaGate });
  }

  const publicClient = createPublicClient({
    transport,
    chain: getViemChain(chainId),
  });

  PUBLIC_CLIENTS_CACHE.set(key, publicClient);

  if (isWsTransport) {
    setupWebSocketClientMetrics(publicClient, chainId);
  }

  return publicClient;
}

export function setupWebSocketClientMetrics(publicClient: PublicClient, chainId: number) {
  return (
    publicClient.transport as unknown as ReturnType<WebSocketTransport>["config"] &
      ReturnType<WebSocketTransport>["value"]
  )
    .getRpcClient()
    .then((client) => {
      const rpcUrl = client.url;
      const pushConnectedEvent = () => {
        metrics.pushEvent<ViemWsClientConnected>({
          event: "viemWsClient.connected",
          isError: false,
          data: {
            chainId,
            rpcUrl,
          },
        });
      };

      const pushDisconnectedEvent = () => {
        metrics.pushEvent<ViemWsClientDisconnected>({
          event: "viemWsClient.disconnected",
          isError: false,
          data: {
            chainId,
            rpcUrl,
          },
        });
      };

      const pushErrorEvent = () => {
        metrics.pushEvent<ViemWsClientError>({
          event: "viemWsClient.error",
          isError: true,
          data: {
            chainId,
            rpcUrl,
          },
        });
      };

      if (client.socket.readyState === client.socket.OPEN) {
        pushConnectedEvent();
      } else {
        client.socket.addEventListener("open", pushConnectedEvent, { once: true });
      }

      if (client.socket.readyState === client.socket.CLOSED) {
        pushDisconnectedEvent();
      } else {
        client.socket.addEventListener("close", pushDisconnectedEvent, { once: true });
      }

      client.socket.addEventListener("error", pushErrorEvent);
    })
    .catch(() => {
      metrics.pushEvent<ViemWsClientError>({
        event: "viemWsClient.error",
        isError: true,
        data: { chainId, rpcUrl: getWsUrl(chainId as AnyChainId) ?? "" },
      });
    });
}

import { ARBITRUM, ARBITRUM_SEPOLIA, AVALANCHE, AVALANCHE_FUJI, MEGAETH, type ContractsChainId } from "./chains";
import { isDevelopment } from "./env";
import { getIndexerUrlKey } from "./localStorage";
import { getIsSolanaNetworkSelected } from "./solanaNetwork";

export type IndexerKey = "subsquid" | "envio";
type IndexerUrlMap = Partial<Record<IndexerKey, string>>;

// one Envio deployment serves the mainnets and one the testnets: rows keep the subgraph/squid ids and are told apart by their chainId column
const ENVIO_URL = "https://gmx-io-628c7d7.dedicated.hyperindex.xyz/v1/graphql";
const ENVIO_TESTNET_URL = "https://indexer.hyperindex.xyz/70b6f8d/v1/graphql";

// GT prices come from the Solana Envio indexer, a separate project; the squid mirrored them into its Arbitrum database
export const ENVIO_GT_PRICES_URL = "https://indexer.hyperindex.xyz/25e26d4/v1/graphql";

const INDEXER_URLS: Partial<Record<ContractsChainId, IndexerUrlMap>> = {
  [ARBITRUM]: {
    subsquid: "https://gmx.squids.live/gmx-synthetics-arbitrum:prod/api/graphql",
    envio: ENVIO_URL,
  },

  [AVALANCHE]: {
    subsquid: "https://gmx.squids.live/gmx-synthetics-avalanche:prod/api/graphql",
    envio: ENVIO_URL,
  },

  [AVALANCHE_FUJI]: {
    subsquid: "https://gmx.squids.live/gmx-synthetics-fuji:prod/api/graphql",
    envio: ENVIO_TESTNET_URL,
  },

  [ARBITRUM_SEPOLIA]: {
    subsquid: "https://gmx.squids.live/gmx-synthetics-arb-sepolia:prod/api/graphql",
    envio: ENVIO_TESTNET_URL,
  },

  [MEGAETH]: {
    subsquid: "https://gmx.squids.live/gmx-synthetics-megaeth:prod/api/graphql",
    envio: ENVIO_URL,
  },
};

// Clients are constructed once from this. The Solana gate lives in getIndexerUrl, not here.
export function getConfiguredIndexerUrl(chainId: number, indexer: IndexerKey): string | undefined {
  if (isDevelopment()) {
    const localStorageKey = getIndexerUrlKey(chainId, indexer);
    const url = localStorage.getItem(localStorageKey);
    if (url) {
      // eslint-disable-next-line no-console
      console.warn("%s indexer on chain %s url is overriden: %s", indexer, chainId, url);
      return url;
    }
  }

  return INDEXER_URLS[chainId as ContractsChainId]?.[indexer];
}

export function getIndexerUrl(chainId: number, indexer: IndexerKey): string | undefined {
  // chainId is still Arbitrum while Solana is selected, so this is the gate for live subsquid fetches.
  if (indexer === "subsquid" && getIsSolanaNetworkSelected()) {
    return undefined;
  }

  return getConfiguredIndexerUrl(chainId, indexer);
}

// The Envio URL for what the squid used to serve, behind the same Solana gate.
export function getEvmEnvioUrl(chainId: number): string | undefined {
  if (getIsSolanaNetworkSelected()) {
    return undefined;
  }

  return getConfiguredIndexerUrl(chainId, "envio");
}

export const GMSOL_GRAPHQL_URL = "https://gmx-solana-sqd.squids.live/gmx-solana-base:prod/api/graphql";

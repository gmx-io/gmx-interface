import { ARBITRUM, ARBITRUM_SEPOLIA, AVALANCHE, AVALANCHE_FUJI, MEGAETH, type ContractsChainId } from "./chains";
import { isDevelopment } from "./env";
import { getIndexerUrlKey } from "./localStorage";
import { getIsSolanaNetworkSelected } from "./solanaNetwork";

export type IndexerKey = "referrals" | "syntheticsStats" | "subsquid" | "envio";
type IndexerUrlMap = Partial<Record<IndexerKey, string>>;

// one Envio deployment serves the mainnets and one the testnets: rows keep the subgraph/squid ids and are told apart by their chainId column
const ENVIO_URL = "https://gmx-io-628c7d7.dedicated.hyperindex.xyz/v1/graphql";
const ENVIO_TESTNET_URL = "https://indexer.hyperindex.xyz/70b6f8d/v1/graphql";

const INDEXER_URLS: Partial<Record<ContractsChainId, IndexerUrlMap>> = {
  [ARBITRUM]: {
    referrals:
      "https://api.goldsky.com/api/public/project_cmgptuc4qhclc01rh9s4q554a/subgraphs/gmx-arbitrum-referrals/master-240506225935-51167d5/gn",
    syntheticsStats:
      "https://api.goldsky.com/api/public/project_cmgptuc4qhclc01rh9s4q554a/subgraphs/synthetics-arbitrum-stats/master-260605170830-1049f5c/gn",
    subsquid: "https://gmx.squids.live/gmx-synthetics-arbitrum:prod/api/graphql",
    envio: ENVIO_URL,
  },

  [AVALANCHE]: {
    referrals:
      "https://api.goldsky.com/api/public/project_cmgptuc4qhclc01rh9s4q554a/subgraphs/gmx-avalanche-referrals/master-240415215829-f6877d6/gn",
    syntheticsStats:
      "https://api.goldsky.com/api/public/project_cmgptuc4qhclc01rh9s4q554a/subgraphs/synthetics-avalanche-stats/master-260605222642-1049f5c/gn",
    subsquid: "https://gmx.squids.live/gmx-synthetics-avalanche:prod/api/graphql",
    envio: ENVIO_URL,
  },

  [AVALANCHE_FUJI]: {
    referrals:
      "https://api.goldsky.com/api/public/project_cmgptuc4qhclc01rh9s4q554a/subgraphs/gmx-fuji-referrals/synts-stats-230726124533-065cd0d/gn",
    syntheticsStats:
      "https://api.goldsky.com/api/public/project_cmgptuc4qhclc01rh9s4q554a/subgraphs/synthetics-fuji-stats/master-250708141244-939c871/gn",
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
    syntheticsStats:
      "https://api.goldsky.com/api/public/project_cmgptuc4qhclc01rh9s4q554a/subgraphs/synthetics-megaeth-stats/master-260120151613-540f334/gn",
    referrals:
      "https://api.goldsky.com/api/public/project_cmgptuc4qhclc01rh9s4q554a/subgraphs/gmx-megaeth-referrals/master-260209144108-a841c81/gn",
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

export const GMSOL_GRAPHQL_URL = "https://gmx-solana-sqd.squids.live/gmx-solana-base:prod/api/graphql";

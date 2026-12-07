import { ARBITRUM, ARBITRUM_SEPOLIA, AVALANCHE, AVALANCHE_FUJI, MEGAETH, type ContractsChainId } from "./chains";
import { isDevelopment } from "./env";
import { getIndexerUrlKey } from "./localStorage";
import { getIsSolanaNetworkSelected } from "./solanaNetwork";

// one Envio deployment serves the mainnets and one the testnets: rows keep the subgraph/squid ids and are told apart by their chainId column
const ENVIO_URL = "https://gmx-io-628c7d7.dedicated.hyperindex.xyz/v1/graphql";
const ENVIO_TESTNET_URL = "https://gmx-io-70b6f8d.dedicated.hyperindex.xyz/v1/graphql";

// GT prices come from the Solana Envio indexer, a separate project; the squid mirrored them into its Arbitrum database
export const ENVIO_GT_PRICES_URL = "https://indexer.hyperindex.xyz/25e26d4/v1/graphql";

const INDEXER_URLS: Partial<Record<ContractsChainId, string>> = {
  [ARBITRUM]: ENVIO_URL,
  [AVALANCHE]: ENVIO_URL,
  [AVALANCHE_FUJI]: ENVIO_TESTNET_URL,
  [ARBITRUM_SEPOLIA]: ENVIO_TESTNET_URL,
  [MEGAETH]: ENVIO_URL,
};

/**
 * The indexer URL of a chain whatever network is selected: for EVM data that Solana has no counterpart of (stats
 * totals, referrals across chains). Data of the selected network goes through getEvmEnvioUrl. The Envio clients are
 * built from this once at startup, so it cannot hold the Solana check itself.
 */
export function getIndexerUrl(chainId: number): string | undefined {
  if (isDevelopment()) {
    const url = localStorage.getItem(getIndexerUrlKey(chainId, "envio"));
    if (url) {
      // eslint-disable-next-line no-console
      console.warn("indexer on chain %s url is overriden: %s", chainId, url);
      return url;
    }
  }

  return INDEXER_URLS[chainId as ContractsChainId];
}

/**
 * The indexer URL for data of the selected network (trading, positions, account stats). Undefined while Solana is
 * selected: chainId then stays Arbitrum, and this data comes from Solana's own sources.
 */
export function getEvmEnvioUrl(chainId: number): string | undefined {
  if (getIsSolanaNetworkSelected()) {
    return undefined;
  }

  return getIndexerUrl(chainId);
}

export const GMSOL_GRAPHQL_URL = "https://gmx-solana-sqd.squids.live/gmx-solana-base:prod/api/graphql";

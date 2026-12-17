import { ARBITRUM, ARBITRUM_SEPOLIA, AVALANCHE, AVALANCHE_FUJI, MEGAETH } from "config/chains";
import { isDevelopment } from "config/env";
import { getIsSolanaNetworkSelected } from "config/solanaNetwork";

import { createClient } from "./utils";

const arbitrumEnvioClient = createClient(ARBITRUM);
const avalancheEnvioClient = createClient(AVALANCHE);
const avalancheFujiEnvioClient = createClient(AVALANCHE_FUJI);
const arbitrumSepoliaEnvioClient = createClient(ARBITRUM_SEPOLIA);
const megaethEnvioClient = createClient(MEGAETH);
export const REFERRAL_SUPPORTED_CHAIN_IDS = isDevelopment()
  ? [ARBITRUM, AVALANCHE, MEGAETH, AVALANCHE_FUJI]
  : [ARBITRUM, AVALANCHE, MEGAETH];

/**
 * The Envio client for data of the selected network (trading, positions, account stats). Null while Solana is
 * selected: chainId then stays Arbitrum, and this data comes from Solana's own sources.
 */
export function getEvmEnvioGraphClient(chainId: number) {
  if (getIsSolanaNetworkSelected()) {
    return null;
  }

  return getEnvioGraphClient(chainId);
}

/**
 * The Envio client of a chain whatever network is selected: for EVM data that Solana has no counterpart of (stats
 * totals, referrals across chains). Data of the selected network goes through getEvmEnvioGraphClient.
 */
export function getEnvioGraphClient(chainId: number) {
  if (chainId === ARBITRUM) {
    return arbitrumEnvioClient;
  }

  if (chainId === AVALANCHE) {
    return avalancheEnvioClient;
  }

  if (chainId === AVALANCHE_FUJI) {
    return avalancheFujiEnvioClient;
  }

  if (chainId === ARBITRUM_SEPOLIA) {
    return arbitrumSepoliaEnvioClient;
  }

  if (chainId === MEGAETH) {
    return megaethEnvioClient;
  }

  return null;
}

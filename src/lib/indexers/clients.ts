import { ARBITRUM, ARBITRUM_SEPOLIA, AVALANCHE, AVALANCHE_FUJI, MEGAETH } from "config/chains";
import { isDevelopment } from "config/env";
import { getIsSolanaNetworkSelected } from "config/solanaNetwork";

import { createClient } from "./utils";

const arbitrumSubsquidClient = createClient(ARBITRUM, "subsquid");
const avalancheSubsquidClient = createClient(AVALANCHE, "subsquid");
const avalancheFujiSubsquidClient = createClient(AVALANCHE_FUJI, "subsquid");
const arbitrumSepoliaSubsquidClient = createClient(ARBITRUM_SEPOLIA, "subsquid");
const megaethSubsquidClient = createClient(MEGAETH, "subsquid");
const arbitrumEnvioClient = createClient(ARBITRUM, "envio");
const avalancheEnvioClient = createClient(AVALANCHE, "envio");
const avalancheFujiEnvioClient = createClient(AVALANCHE_FUJI, "envio");
const arbitrumSepoliaEnvioClient = createClient(ARBITRUM_SEPOLIA, "envio");
const megaethEnvioClient = createClient(MEGAETH, "envio");
export const REFERRAL_SUPPORTED_CHAIN_IDS = isDevelopment()
  ? [ARBITRUM, AVALANCHE, MEGAETH, AVALANCHE_FUJI]
  : [ARBITRUM, AVALANCHE, MEGAETH];

export function getSubsquidGraphClient(chainId: number) {
  // The client was built with the real URL. chainId stays Arbitrum on Solana, so refuse it here.
  if (getIsSolanaNetworkSelected()) {
    return null;
  }

  if (chainId === ARBITRUM) {
    return arbitrumSubsquidClient;
  }

  if (chainId === AVALANCHE) {
    return avalancheSubsquidClient;
  }

  if (chainId === AVALANCHE_FUJI) {
    return avalancheFujiSubsquidClient;
  }

  if (chainId === ARBITRUM_SEPOLIA) {
    return arbitrumSepoliaSubsquidClient;
  }

  if (chainId === MEGAETH) {
    return megaethSubsquidClient;
  }

  return null;
}

/**
 * The Envio client for what the squid used to serve: trade history, positions, account stats, markets.
 * chainId stays Arbitrum while Solana is selected, so refuse it then, as getSubsquidGraphClient does.
 */
export function getEvmEnvioGraphClient(chainId: number) {
  if (getIsSolanaNetworkSelected()) {
    return null;
  }

  return getEnvioGraphClient(chainId);
}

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

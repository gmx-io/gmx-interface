import { ARBITRUM, ARBITRUM_SEPOLIA, AVALANCHE, isSolanaNetwork, MEGAETH } from "./chains";

export function getIsV1Supported(chainId: number) {
  return [AVALANCHE, ARBITRUM].includes(chainId);
}

export function getIsExpressSupported(chainId: number) {
  return [AVALANCHE, ARBITRUM, ARBITRUM_SEPOLIA, MEGAETH].includes(chainId);
}

// a wallet batch is simulated with eth_simulateV1, which the Avalanche and default MegaETH RPCs reject
export function getIsWalletBatchingSupported(chainId: number) {
  return [ARBITRUM, ARBITRUM_SEPOLIA].includes(chainId);
}

export type NetworkFeature =
  | "gmxAccount"
  | "express"
  | "oneClickTrading"
  | "twap"
  | "stopMarket"
  | "tokenApprovals"
  | "tpSlWithLimitIncrease"
  | "executionPriceRow"
  | "networkFeeEstimate"
  | "collateralDeposit"
  | "collateralWithdrawal"
  // Deposit margin "At price": a size-zero limit increase that needs auto-cancel slots, which Solana does not offer.
  | "collateralDepositAtPrice"
  | "evmOnlyPages"
  // Positive funding waits for a claim in Claims; gmsol pays it out with the position's next order.
  | "fundingClaims"
  // Open price impact is stored on the position until close; gmsol applies it when the position opens.
  | "pendingPriceImpact"
  // Lifetime fees of an open position come from the EVM Envio indexer, which has no Solana data.
  | "positionFeeHistory"
  // EVM-only order options in Trading settings; Solana trading does not offer them.
  | "autoCancelTpsl"
  | "externalSwaps"
  | "acceptablePriceImpactSetting";

const SOLANA_FEATURES: Record<NetworkFeature, boolean> = {
  gmxAccount: false,
  express: false,
  oneClickTrading: false,
  twap: false,
  stopMarket: false,
  tokenApprovals: false,
  tpSlWithLimitIncrease: false,
  executionPriceRow: true,
  networkFeeEstimate: false,
  collateralDeposit: true,
  collateralWithdrawal: true,
  collateralDepositAtPrice: false,
  evmOnlyPages: false,
  fundingClaims: false,
  pendingPriceImpact: false,
  positionFeeHistory: false,
  autoCancelTpsl: false,
  externalSwaps: false,
  acceptablePriceImpactSetting: false,
};

/** Express and One-Click on EVM follow `getIsExpressSupported`, not the user's saved trading mode. */
export function getNetworkFeatures(networkId: number): Record<NetworkFeature, boolean> {
  if (isSolanaNetwork(networkId)) {
    return SOLANA_FEATURES;
  }

  const express = getIsExpressSupported(networkId);

  return {
    gmxAccount: true,
    express,
    oneClickTrading: express,
    twap: true,
    stopMarket: true,
    tokenApprovals: true,
    tpSlWithLimitIncrease: true,
    executionPriceRow: false,
    networkFeeEstimate: true,
    collateralDeposit: true,
    collateralWithdrawal: true,
    collateralDepositAtPrice: true,
    evmOnlyPages: true,
    fundingClaims: true,
    pendingPriceImpact: true,
    positionFeeHistory: true,
    autoCancelTpsl: true,
    externalSwaps: true,
    acceptablePriceImpactSetting: true,
  };
}

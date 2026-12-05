import { bigMath } from "utils/bigmath";
import { BASIS_POINTS_DIVISOR_BIGINT } from "utils/numbers";
import { periodToSeconds } from "utils/time";
import { Token } from "utils/tokens/types";

import { ARBITRUM, ARBITRUM_SEPOLIA, AVALANCHE, AVALANCHE_FUJI, MEGAETH, ContractsChainId } from "./chains";
import { getTokenBySymbol, getWrappedToken } from "./tokens";

export const SUBACCOUNT_DOCS_URL = "https://docs.gmx.io/docs/trading/overview/#express-trading-and-one-click-trading";

export const DEFAULT_SUBACCOUNT_EXPIRY_DURATION = periodToSeconds(7, "1d"); // 1 week
export const DEFAULT_SUBACCOUNT_MAX_ALLOWED_COUNT = 90;

export const DEFAULT_PERMIT_DEADLINE_DURATION = periodToSeconds(1, "1h");
export const DEFAULT_EXPRESS_ORDER_DEADLINE_DURATION = periodToSeconds(1, "1h");

export const EXPRESS_EXTRA_EXECUTION_FEE_BUFFER_BPS = 1000;

// the execution fee is fixed at signing, and in fee spikes the gas price jumped several times before the relayer
// sent the order; the extra gas price is capped so that at an already high gas price the prepaid fee stays close to usual
const EXPRESS_GAS_SPIKE_BUFFER: Partial<Record<number, { bps: bigint; maxGasPrice: bigint }>> = {
  [ARBITRUM]: { bps: 20000n, maxGasPrice: 200_000_000n },
};

export function getExpressExtraExecutionFeeBufferBps(chainId: number, gasPrice: bigint): bigint {
  const minBps = BigInt(EXPRESS_EXTRA_EXECUTION_FEE_BUFFER_BPS);
  const spikeBuffer = EXPRESS_GAS_SPIKE_BUFFER[chainId];

  if (!spikeBuffer || gasPrice === 0n) {
    return minBps;
  }

  const cappedBps = bigMath.mulDiv(spikeBuffer.maxGasPrice, BASIS_POINTS_DIVISOR_BIGINT, gasPrice);

  return bigMath.clamp(cappedBps, minBps, spikeBuffer.bps);
}

const GAS_PAYMENT_TOKENS: Record<ContractsChainId, string[]> = {
  [ARBITRUM]: [
    getTokenBySymbol(ARBITRUM, "USDC").address,
    getTokenBySymbol(ARBITRUM, "WETH").address,
    getTokenBySymbol(ARBITRUM, "USDT").address,
    getTokenBySymbol(ARBITRUM, "USDG").address,
  ],
  [AVALANCHE]: [
    getTokenBySymbol(AVALANCHE, "USDC").address,
    getTokenBySymbol(AVALANCHE, "WAVAX").address,
    getTokenBySymbol(AVALANCHE, "USDT").address,
  ],
  [AVALANCHE_FUJI]: [
    getTokenBySymbol(AVALANCHE_FUJI, "USDC").address,
    getTokenBySymbol(AVALANCHE_FUJI, "WAVAX").address,
  ],
  [ARBITRUM_SEPOLIA]: [
    getTokenBySymbol(ARBITRUM_SEPOLIA, "USDC.SG").address,
    getTokenBySymbol(ARBITRUM_SEPOLIA, "WETH").address,
  ],
  [MEGAETH]: [getTokenBySymbol(MEGAETH, "USDM").address, getTokenBySymbol(MEGAETH, "WETH").address],
};

export function getGasPaymentTokens(chainId: number): string[] {
  return GAS_PAYMENT_TOKENS[chainId];
}

export function getDefaultGasPaymentToken(chainId: number): string {
  return GAS_PAYMENT_TOKENS[chainId][0];
}

export function getRelayerFeeToken(chainId: number): Token {
  return getWrappedToken(chainId);
}

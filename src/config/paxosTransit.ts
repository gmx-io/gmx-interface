import { USD_DECIMALS } from "config/factors";
import { expandDecimals } from "lib/numbers";
import { getTokenBySymbol } from "sdk/configs/tokens";

import { ARBITRUM, ContractsChainId } from "./chains";

type PaxosTransitConfig = {
  usdcAddress: string;
  usdgAddress: string;
  stationAddress: string;
  swapMarketAddress: string;
  thresholdUsd: bigint;
  autoMinSavingUsd: bigint;
};

const PAXOS_TRANSIT_CONFIGS: Partial<Record<ContractsChainId, PaxosTransitConfig>> = {
  [ARBITRUM]: {
    usdcAddress: getTokenBySymbol(ARBITRUM, "USDC").address,
    usdgAddress: getTokenBySymbol(ARBITRUM, "USDG").address,
    stationAddress: "0x49AAA987b1a7e9E4AE091dcD8332c39F322D7d28",
    // SWAP-ONLY [USDC-USDG]
    swapMarketAddress: "0x408E8e83d4b8Ac4BDefFDF896B49268A5FE5Ef44",
    thresholdUsd: expandDecimals(250_000, USD_DECIMALS),
    autoMinSavingUsd: expandDecimals(25, USD_DECIMALS),
  },
};

export function getPaxosTransitConfig(chainId: ContractsChainId): PaxosTransitConfig | undefined {
  return PAXOS_TRANSIT_CONFIGS[chainId];
}

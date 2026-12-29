import { ARBITRUM } from "config/chains";
import { isClosingMarket } from "config/static/markets";
import { TBTC_MARKET_ADDRESS } from "config/tbtc";
import { basisPointsToFloat } from "lib/numbers";

const MIN_POOL_SWITCH_SAVING = basisPointsToFloat(5n);

export function getPoolSwitchMarketAddress({
  chainId,
  selectedMarketAddress,
  openFeeFactors,
  isOutOfLiquidity,
}: {
  chainId: number;
  selectedMarketAddress: string;
  openFeeFactors: Record<string, bigint>;
  isOutOfLiquidity: boolean;
}): string | undefined {
  let best: string | undefined;
  for (const address of Object.keys(openFeeFactors)) {
    if (
      address === selectedMarketAddress ||
      (chainId === ARBITRUM && address === TBTC_MARKET_ADDRESS) ||
      isClosingMarket(chainId, address)
    ) {
      continue;
    }

    if (!best || openFeeFactors[address] < openFeeFactors[best]) {
      best = address;
    }
  }

  if (!best || isOutOfLiquidity) return best;

  const selectedFee = openFeeFactors[selectedMarketAddress];
  return selectedFee !== undefined && selectedFee - openFeeFactors[best] >= MIN_POOL_SWITCH_SAVING ? best : undefined;
}

import { getChainName, SOLANA_NETWORK_ID } from "config/chains";
import { USD_DECIMALS } from "config/factors";
import { formatAmountForMetrics } from "lib/metrics";

import { getTraderTier } from "./getTraderTier";

export type SolanaSupportChatAttributes = {
  "Active Network": string;
  "Total Volume": number | null;
  "Last 30d Volume": number | null;
  "Wallet Portfolio USD": number | null;
  Tier: string | null;
  // EVM-only attributes: the Intercom contact is shared across networks and keeps them otherwise.
  "GMX Account Portfolio USD": null;
  "Wallet Type": null;
  "Trading Mode": null;
};

function toAttribute(usd: bigint | undefined): number | null {
  return usd === undefined ? null : formatAmountForMetrics(usd, USD_DECIMALS, "toSecondOrderInt")!;
}

/**
 * Every attribute is sent on each update: Intercom keeps a custom attribute until it is overwritten, and null
 * clears it. Unavailable data is null, never zero, so no other wallet's or network's value outlives the update.
 */
export function getSolanaSupportChatAttributes({
  totalVolume,
  last30DaysVolume,
  walletPortfolioUsd,
}: {
  totalVolume: bigint | undefined;
  last30DaysVolume: bigint | undefined;
  walletPortfolioUsd: bigint | undefined;
}): SolanaSupportChatAttributes {
  // The tier rules count a missing input as zero, so a tier is only sent when every Solana input is known.
  const tier =
    totalVolume !== undefined && last30DaysVolume !== undefined && walletPortfolioUsd !== undefined
      ? getTraderTier({ volume30d: last30DaysVolume, volumeLifetime: totalVolume, walletPortfolio: walletPortfolioUsd })
      : null;

  return {
    "Active Network": getChainName(SOLANA_NETWORK_ID),
    "Total Volume": toAttribute(totalVolume),
    "Last 30d Volume": toAttribute(last30DaysVolume),
    "Wallet Portfolio USD": toAttribute(walletPortfolioUsd),
    Tier: tier,
    "GMX Account Portfolio USD": null,
    "Wallet Type": null,
    "Trading Mode": null,
  };
}

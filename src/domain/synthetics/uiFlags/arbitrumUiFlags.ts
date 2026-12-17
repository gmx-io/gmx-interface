import { ARBITRUM } from "config/chains";
import { withFallback } from "lib/FallbackTracker/withFallback";
import { getOracleKeeperFallbackUrls, getOracleKeeperUrl } from "sdk/configs/oracleKeeper";

import { confirmRelayControlFlags, persistApiFlags, type UiFlags } from "./uiFlags";

// Solana has no oracle keeper of its own: its UI flags (solanaTrading, the Solana banners) live on the Arbitrum keeper.
// Read directly, so no EVM oracle keeper fetcher or endpoint probe starts while another network is selected.
export async function fetchArbitrumUiFlags(keeperUrl = getOracleKeeperUrl(ARBITRUM)): Promise<UiFlags> {
  const response = await fetch(`${keeperUrl}/ui-flags/v2`, {
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    throw new Error(`Failed to fetch Arbitrum UI flags: HTTP ${response.status}`);
  }

  return (await response.json()) as UiFlags;
}

export async function requestArbitrumUiFlags(): Promise<UiFlags> {
  const flags = await withFallback({
    endpoints: [getOracleKeeperUrl(ARBITRUM), ...getOracleKeeperFallbackUrls(ARBITRUM)],
    fn: fetchArbitrumUiFlags,
  });
  const uiFlags = await confirmRelayControlFlags(ARBITRUM, flags);
  persistApiFlags(ARBITRUM, uiFlags);
  return uiFlags;
}

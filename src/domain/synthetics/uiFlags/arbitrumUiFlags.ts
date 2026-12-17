import { ARBITRUM } from "config/chains";
import { getOracleKeeperUrl } from "sdk/configs/oracleKeeper";

import { persistApiFlags, type UiFlags } from "./uiFlags";

// Solana has no oracle keeper of its own: its UI flags (solanaTrading, the Solana banners) live on the Arbitrum keeper.
// Read directly, so no EVM oracle keeper fetcher or endpoint probe starts while another network is selected.
export async function fetchArbitrumUiFlags(): Promise<UiFlags> {
  const response = await fetch(`${getOracleKeeperUrl(ARBITRUM)}/ui-flags/v2`, {
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });

  if (!response.ok) {
    throw new Error(`Failed to fetch Arbitrum UI flags: HTTP ${response.status}`);
  }

  return (await response.json()) as UiFlags;
}

export function getArbitrumUiFlagsKey() {
  return ["arbitrumUiFlags", ARBITRUM] as const;
}

export async function requestArbitrumUiFlags(): Promise<UiFlags> {
  const uiFlags = await fetchArbitrumUiFlags();
  persistApiFlags(ARBITRUM, uiFlags);
  return uiFlags;
}

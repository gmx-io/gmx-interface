import { fetchArbitrumUiFlags } from "domain/synthetics/uiFlags/arbitrumUiFlags";

export async function fetchSolanaTradingEnabled(): Promise<boolean> {
  const flags = await fetchArbitrumUiFlags();

  return flags.solanaTrading?.enabled === true;
}

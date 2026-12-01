import { useMemo } from "react";

import { SOLANA_NETWORK_ID } from "config/chains";
import { getSolanaRpcUrl } from "config/rpc";
import { selectTokensData } from "context/SyntheticsStateContext/selectors/globalSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { FREQUENT_UPDATE_INTERVAL } from "lib/timeConstants";
import { API_STALE_MS, useSWRWithFreshness } from "lib/useSWRWithFreshness";

import { fetchGmsolVirtualInventories, getGmsolSwapInventoryAddresses } from "./fetchVirtualInventories";
import { useGmsolPools } from "./GmsolPoolsContext";
import { simulateGmsolLiquidity, type GmsolLiquidityInput } from "./simulateLiquidity";

export function useGmsolLiquidityQuote(input: GmsolLiquidityInput | undefined) {
  const pools = useGmsolPools();
  const tokensData = useSelector(selectTokensData);
  const accounts = pools.poolAccounts;
  const inventories = useMemo(() => {
    if (!accounts) return {};
    try {
      return { addresses: getGmsolSwapInventoryAddresses(accounts.marketAccounts) };
    } catch (error) {
      return { error: error instanceof Error ? error : new Error(String(error)) };
    }
  }, [accounts]);
  const inventoryAccounts = useSWRWithFreshness(
    inventories.addresses
      ? ["gmsolPoolInventories", SOLANA_NETWORK_ID, getSolanaRpcUrl(), inventories.addresses.join(",")]
      : null,
    () => fetchGmsolVirtualInventories(inventories.addresses!),
    { refreshInterval: FREQUENT_UPDATE_INTERVAL, maxAgeMs: FREQUENT_UPDATE_INTERVAL + API_STALE_MS }
  );
  const virtualInventories = !inventoryAccounts.freshness.isStale ? inventoryAccounts.data : undefined;
  const sdk = pools.sdk;
  const glvs = pools.glvAccounts;
  const quote = useMemo(() => {
    if (!input || !sdk || !accounts || !tokensData || !virtualInventories || (input.glvAddress && !glvs)) return {};
    try {
      return { data: simulateGmsolLiquidity({ sdk, pools: accounts, tokensData, glvs, virtualInventories }, input) };
    } catch (error) {
      return { error: error instanceof Error ? error : new Error(String(error)) };
    }
  }, [input, sdk, accounts, tokensData, virtualInventories, glvs]);
  const error =
    quote.error ??
    pools.marketError ??
    (input?.glvAddress ? pools.glvError : undefined) ??
    inventories.error ??
    inventoryAccounts.error ??
    (inventoryAccounts.freshness.isStale ? new Error("Solana virtual inventory data is stale") : undefined);
  return { quote: quote.data, error, isLoading: Boolean(input) && !quote.data && !error };
}

import { useMemo, useSyncExternalStore } from "react";

import { SOLANA_NETWORK_ID } from "config/chains";
import { getSolanaRpcUrl } from "config/rpc";
import { selectMarketsInfoError, selectTokensData } from "context/SyntheticsStateContext/selectors/globalSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { SolanaAccountSnapshotTracker } from "lib/solana/accountSnapshot";
import { FREQUENT_UPDATE_INTERVAL } from "lib/timeConstants";
import { API_STALE_MS, useSWRWithFreshness } from "lib/useSWRWithFreshness";
import { useSolanaWalletSession } from "lib/wallets/solanaWalletSession";

import { fetchGmsolVirtualInventories, getGmsolSwapInventoryAddresses } from "./fetchVirtualInventories";
import { useGmsolPools } from "./GmsolPoolsContext";
import { poolHoldingsSlotTracker } from "./PoolHoldingsSlotTracker";
import { simulateGmsolLiquidity, type GmsolLiquidityInput } from "./simulateLiquidity";
import { GmsolMarketsUnavailableError } from "../markets/gmsolMarketsUnavailable";

const snapshots = new SolanaAccountSnapshotTracker();

export function useGmsolLiquidityQuote(input: GmsolLiquidityInput | undefined) {
  const pools = useGmsolPools();
  const tokensData = useSelector(selectTokensData);
  const marketsError = useSelector(selectMarketsInfoError);
  const { address: owner } = useSolanaWalletSession();
  const rpcUrl = getSolanaRpcUrl();
  useSyncExternalStore(poolHoldingsSlotTracker.subscribe, poolHoldingsSlotTracker.getVersion);
  const getMinimumSlot = () => (owner ? poolHoldingsSlotTracker.getRequiredSlot(owner, rpcUrl) : 0n);
  const accounts = pools.poolAccounts;
  const marketAddress = input?.marketAddress;
  const glvAddress = input?.glvAddress;
  const toMarketAddress = input?.operation === "shift" ? input.toMarketAddress : undefined;
  const inventories = useMemo(() => {
    if (!accounts || !marketAddress) return {};
    try {
      const glv = glvAddress ? pools.glvAccounts?.find((entry) => entry.address === glvAddress) : undefined;
      const required = new Set([
        marketAddress,
        ...(toMarketAddress ? [toMarketAddress] : []),
        ...(glv?.markets.map((market) => market.address) ?? []),
      ]);
      return {
        addresses: getGmsolSwapInventoryAddresses(
          Object.fromEntries(Object.entries(accounts.marketAccounts).filter(([address]) => required.has(address)))
        ),
      };
    } catch (error) {
      return { error: error instanceof Error ? error : new Error(String(error)) };
    }
  }, [accounts, marketAddress, glvAddress, toMarketAddress, pools.glvAccounts]);
  const requiredMarkets = input
    ? [
        marketAddress,
        ...(toMarketAddress ? [toMarketAddress] : []),
        ...(input.glvAddress
          ? pools.glvAccounts
              ?.find((entry) => entry.address === input.glvAddress)
              ?.markets.map((entry) => entry.address) ?? []
          : []),
      ]
    : [];
  const priceError =
    marketsError &&
    (!(marketsError instanceof GmsolMarketsUnavailableError) ||
      marketsError.reason !== "coverage" ||
      marketsError.marketAddresses.some((address) => requiredMarkets.includes(address)))
      ? marketsError
      : undefined;
  const inventoryKey = ["gmsolPoolInventories", SOLANA_NETWORK_ID, rpcUrl, owner, inventories.addresses?.join(",")];
  const snapshotScope = JSON.stringify(inventoryKey);
  const inventoryAccounts = useSWRWithFreshness(
    inventories.addresses ? inventoryKey : null,
    () =>
      snapshots.read({
        key: snapshotScope,
        getMinimumSlot,
        read: (options) => fetchGmsolVirtualInventories(inventories.addresses!, options),
      }),
    { refreshInterval: FREQUENT_UPDATE_INTERVAL, maxAgeMs: FREQUENT_UPDATE_INTERVAL + API_STALE_MS }
  );
  let inventoryBehindSlot = false;
  let slotError: Error | undefined;
  try {
    inventoryBehindSlot = Boolean(
      inventoryAccounts.data && !snapshots.isCurrent(snapshotScope, inventoryAccounts.data, getMinimumSlot())
    );
  } catch (error) {
    slotError = error instanceof Error ? error : new Error(String(error));
  }
  const virtualInventories =
    !slotError && !inventoryBehindSlot && !inventoryAccounts.error && !inventoryAccounts.freshness.isStale
      ? inventoryAccounts.data?.data
      : undefined;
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
    priceError ??
    slotError ??
    (inventoryBehindSlot ? new Error("Solana virtual inventory accounts are synchronizing") : undefined) ??
    quote.error ??
    pools.marketError ??
    inventories.error ??
    inventoryAccounts.error ??
    (inventoryAccounts.freshness.isStale ? new Error("Solana virtual inventory data is stale") : undefined);
  return { quote: quote.data, error, isLoading: Boolean(input) && !quote.data && !error };
}

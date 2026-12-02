import { useCallback, useMemo, useSyncExternalStore } from "react";
import useSWR from "swr";

import { SOLANA_NETWORK_ID } from "config/chains";
import { SOLANA_TOKEN_2022_PROGRAM_ID } from "config/gmsol/program";
import { getSolanaRpcUrl } from "config/rpc";
import { FREQUENT_UPDATE_INTERVAL } from "lib/timeConstants";
import { API_STALE_MS, mutateSWRWithFreshness, useSWRWithFreshness } from "lib/useSWRWithFreshness";
import type { RawMarketsInfoData } from "sdk/utils/markets/types";
import { TokenBalanceType, type ProgressiveTokensData, type TokensData } from "sdk/utils/tokens/types";

import { loadGmsolSdk } from "../loadGmsolSdk";
import { composeGmsolGlvs } from "./composeGlvs";
import { composeGmsolMarketTokens, getGmsolPoolBalanceTokens } from "./composeMarketTokens";
import { fetchGmsolGlvAccounts } from "./fetchGlvAccounts";
import { fetchGmsolPoolAccounts } from "./fetchPoolAccounts";
import { fetchGmsolPoolHoldings } from "./fetchPoolHoldings";
import { poolHoldingsSlotTracker } from "./PoolHoldingsSlotTracker";
import { getGmsolListedMarketAddresses } from "../markets/composeGmsolMarkets";

// One holdings snapshot feeds GM and GLV consumers. Neither list rows nor transaction
// forms own another staking query, and unknown balances never become spendable zeros.
export function useGmsolPoolData({
  enabled,
  owner,
  rawMarketsInfoData,
  tokensData,
}: {
  enabled: boolean;
  owner: string | undefined;
  rawMarketsInfoData: RawMarketsInfoData | undefined;
  tokensData: TokensData | undefined;
}) {
  const addressList = rawMarketsInfoData ? getGmsolListedMarketAddresses(rawMarketsInfoData).join(",") : undefined;
  const addresses = useMemo(() => addressList?.split(","), [addressList]);
  const rpcUrl = getSolanaRpcUrl();
  useSyncExternalStore(poolHoldingsSlotTracker.subscribe, poolHoldingsSlotTracker.getVersion);
  const scope = useMemo(() => [SOLANA_NETWORK_ID, rpcUrl, addressList], [rpcUrl, addressList]);
  const config = { refreshInterval: FREQUENT_UPDATE_INTERVAL, maxAgeMs: FREQUENT_UPDATE_INTERVAL + API_STALE_MS };
  const sdk = useSWR(enabled ? ["gmsolPoolSdk", SOLANA_NETWORK_ID] : null, loadGmsolSdk);
  const accounts = useSWRWithFreshness(
    enabled && addresses ? ["gmsolPoolAccounts", ...scope] : null,
    () => fetchPoolData(addresses!),
    config
  );
  const current = enabled && !accounts.freshness.isStale && !accounts.error ? accounts.data : undefined;
  const holdings = useSWRWithFreshness(
    current && owner ? ["gmsolPoolHoldings", ...scope, owner] : null,
    () =>
      poolHoldingsSlotTracker.read(owner!, rpcUrl, (minContextSlot) =>
        fetchGmsolPoolHoldings({
          owner: owner!,
          minContextSlot,
          tokens: [
            ...getGmsolPoolBalanceTokens(addresses!),
            ...current!.glvs.map(
              (glv) => ({ address: glv.address, tokenProgram: SOLANA_TOKEN_2022_PROGRAM_ID }) as const
            ),
          ],
        })
      ),
    { ...config, keepPreviousData: false }
  );
  const isBehindSlot = Boolean(
    owner && holdings.data && !poolHoldingsSlotTracker.isCurrent(owner, rpcUrl, holdings.data)
  );
  const balances =
    owner && current && !holdings.error && !holdings.freshness.isStale && !isBehindSlot
      ? holdings.data?.tokens
      : undefined;
  const composed = useMemo(() => {
    if (!enabled || !current || !sdk.data || !rawMarketsInfoData || !tokensData) return {};
    try {
      const marketTokens = composeGmsolMarketTokens({
        rawMarketsInfoData,
        tokensData,
        ...current.pools,
        balances,
        decodeMarket: (data) => sdk.data!.Market.decode_from_base64(data),
      });
      let glvError = current.glvsError;
      const glvData: ReturnType<typeof composeGmsolGlvs> = {};
      for (const glv of current.glvs) {
        try {
          Object.assign(
            glvData,
            composeGmsolGlvs({ sdk: sdk.data, glvs: [glv], pools: current.pools, tokensData, balances })
          );
        } catch (error) {
          glvError = glvError ?? asError(error);
        }
      }
      const progressiveGlvTokens: ProgressiveTokensData = Object.fromEntries(
        current.glvs.map((glv) => [
          glv.address,
          {
            name: glv.name,
            symbol: "GLV",
            address: glv.address,
            decimals: glv.decimals,
            totalSupply: glv.supply,
            balance: balances?.[glv.address]?.walletBalance,
            walletBalance: balances?.[glv.address]?.walletBalance,
            stakedBalance: balances?.[glv.address]?.stakedBalance,
            balanceType: TokenBalanceType.Wallet,
          },
        ])
      );
      const glvTokens = Object.fromEntries(Object.values(glvData).map((glv) => [glv.glvTokenAddress, glv.glvToken]));
      return {
        glvError,
        marketErrors: marketTokens.errors,
        data: {
          deposit: { ...marketTokens.deposit, ...glvTokens },
          withdrawal: { ...marketTokens.withdrawal, ...glvTokens },
          glvData,
          progressive: { ...marketTokens.progressive, ...progressiveGlvTokens, ...glvTokens },
        },
      };
    } catch (error) {
      return { error: error instanceof Error ? error : new Error(String(error)) };
    }
  }, [enabled, current, sdk.data, rawMarketsInfoData, tokensData, balances]);
  const error =
    composed.error ??
    accounts.error ??
    sdk.error ??
    (accounts.freshness.isStale ? new Error("Solana pool data is stale") : undefined);
  const refetch = useCallback(async () => {
    if (!enabled || !addresses) return;
    // Bind refreshes to this owner/key, even if a pending request finishes after a wallet switch or unmount.
    const next = await fetchPoolData(addresses);
    await mutateSWRWithFreshness(["gmsolPoolAccounts", ...scope], Promise.resolve(next));
    if (owner)
      await mutateSWRWithFreshness(
        ["gmsolPoolHoldings", ...scope, owner],
        poolHoldingsSlotTracker.read(owner, rpcUrl, (minContextSlot) =>
          fetchGmsolPoolHoldings({
            owner,
            minContextSlot,
            tokens: [
              ...getGmsolPoolBalanceTokens(addresses),
              ...next.glvs.map(
                (glv) =>
                  ({
                    address: glv.address,
                    tokenProgram: SOLANA_TOKEN_2022_PROGRAM_ID,
                  }) as const
              ),
            ],
          })
        )
      );
  }, [enabled, addresses, scope, owner, rpcUrl]);
  return {
    sdk: enabled ? sdk.data : undefined,
    poolAccounts: current?.pools,
    glvAccounts: current?.glvs,
    progressiveDepositMarketTokensData: composed.data?.progressive,
    marketErrors: composed.marketErrors,
    depositMarketTokensData: composed.data?.deposit,
    withdrawalMarketTokensData: composed.data?.withdrawal,
    glvInfo: {
      glvs: current?.glvs.map((glv) => ({
        glv: { glvToken: glv.address, longToken: glv.longTokenAddress, shortToken: glv.shortTokenAddress },
        markets: glv.markets.map((market) => market.address),
      })),
      glvData: composed.data?.glvData,
      isLoading: enabled && !composed.data && !error,
    },
    error: error ?? Object.values(composed.marketErrors ?? {})[0] ?? composed.glvError ?? current?.glvsError,
    marketError: error,
    glvError: composed.glvError ?? current?.glvsError,
    balancesError:
      holdings.error ??
      (owner ? poolHoldingsSlotTracker.getError(owner, rpcUrl) : undefined) ??
      (holdings.freshness.isStale ? new Error("Solana pool holdings are stale") : undefined),
    isBalancesLoading: enabled && Boolean(owner) && !balances && !holdings.error,
    isStale: accounts.freshness.isStale || (Boolean(owner) && holdings.freshness.isStale) || isBehindSlot,
    refetch,
  };
}

function asError(error: unknown) {
  return error instanceof Error ? error : new Error(String(error));
}

async function fetchPoolData(addresses: string[]) {
  const [pools, glvs] = await Promise.allSettled([fetchGmsolPoolAccounts(addresses), fetchGmsolGlvAccounts()]);
  if (pools.status === "rejected") throw pools.reason;
  return {
    pools: pools.value,
    glvs: glvs.status === "fulfilled" ? glvs.value : [],
    glvsError: glvs.status === "rejected" ? asError(glvs.reason) : undefined,
  };
}

import { useMemo } from "react";
import useSWR from "swr";

import { SOLANA_NETWORK_ID } from "config/chains";
import { SOLANA_TOKEN_2022_PROGRAM_ID } from "config/gmsol/program";
import { getSolanaRpcUrl } from "config/rpc";
import { FREQUENT_UPDATE_INTERVAL } from "lib/timeConstants";
import { API_STALE_MS, useSWRWithFreshness } from "lib/useSWRWithFreshness";
import type { RawMarketsInfoData } from "sdk/utils/markets/types";
import type { TokensData } from "sdk/utils/tokens/types";

import { loadGmsolSdk } from "../loadGmsolSdk";
import { getGmsolListedMarketAddresses } from "../markets/composeGmsolMarkets";
import { composeGmsolGlvs } from "./composeGlvs";
import { composeGmsolMarketTokens, getGmsolPoolBalanceTokens } from "./composeMarketTokens";
import { fetchGmsolGlvAccounts } from "./fetchGlvAccounts";
import { fetchGmsolPoolAccounts } from "./fetchPoolAccounts";
import { fetchGmsolPoolHoldings } from "./fetchPoolHoldings";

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
  const addresses = rawMarketsInfoData ? getGmsolListedMarketAddresses(rawMarketsInfoData) : undefined;
  const scope = [SOLANA_NETWORK_ID, getSolanaRpcUrl(), addresses?.join(",")];
  const config = { refreshInterval: FREQUENT_UPDATE_INTERVAL, maxAgeMs: FREQUENT_UPDATE_INTERVAL + API_STALE_MS };
  const sdk = useSWR(enabled ? ["gmsolPoolSdk", SOLANA_NETWORK_ID] : null, loadGmsolSdk);
  const accounts = useSWRWithFreshness(
    enabled && addresses ? ["gmsolPoolAccounts", ...scope] : null,
    async () => {
      const [pools, glvs] = await Promise.all([fetchGmsolPoolAccounts(addresses!), fetchGmsolGlvAccounts()]);
      return { pools, glvs };
    },
    config
  );
  const current = enabled && !accounts.freshness.isStale && !accounts.error ? accounts.data : undefined;
  const holdings = useSWRWithFreshness(
    current && owner ? ["gmsolPoolHoldings", ...scope, owner] : null,
    () =>
      fetchGmsolPoolHoldings({
        owner: owner!,
        tokens: [
          ...getGmsolPoolBalanceTokens(addresses!),
          ...current!.glvs.map(
            (glv) => ({ address: glv.address, tokenProgram: SOLANA_TOKEN_2022_PROGRAM_ID }) as const
          ),
        ],
      }),
    { ...config, keepPreviousData: false }
  );
  const balances =
    owner && current && !holdings.error && !holdings.freshness.isStale ? holdings.data?.tokens : undefined;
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
      const glvData = composeGmsolGlvs({
        sdk: sdk.data,
        glvs: current.glvs,
        pools: current.pools,
        tokensData,
        balances,
      });
      const glvTokens = Object.fromEntries(Object.values(glvData).map((glv) => [glv.glvTokenAddress, glv.glvToken]));
      return {
        data: {
          deposit: { ...marketTokens.deposit, ...glvTokens },
          withdrawal: { ...marketTokens.withdrawal, ...glvTokens },
          glvData,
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
  return {
    sdk: enabled ? sdk.data : undefined,
    poolAccounts: current?.pools,
    glvAccounts: current?.glvs,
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
    error,
    balancesError:
      holdings.error ?? (holdings.freshness.isStale ? new Error("Solana pool holdings are stale") : undefined),
    isBalancesLoading: enabled && Boolean(owner) && !balances && !holdings.error,
    isStale: accounts.freshness.isStale || (Boolean(owner) && holdings.freshness.isStale),
    refetch: async () => Promise.all([accounts.refetch(), holdings.refetch()]),
  };
}

import mapValues from "lodash/mapValues";
import { useCallback, useMemo, useRef, useSyncExternalStore } from "react";
import useSWR from "swr";

import { SOLANA_NETWORK_ID } from "config/chains";
import { GMSOL_GLVS } from "config/gmsol/glvs";
import { GMSOL_MARKETS } from "config/gmsol/markets";
import { SOLANA_TOKEN_2022_PROGRAM_ID } from "config/gmsol/program";
import { getSolanaRpcUrl } from "config/rpc";
import { SolanaAccountSnapshotTracker } from "lib/solana/accountSnapshot";
import type { SolanaAccountReadOptions } from "lib/solana/rpc";
import { FREQUENT_UPDATE_INTERVAL } from "lib/timeConstants";
import { API_STALE_MS, mutateSWRWithFreshness, useSWRWithFreshness } from "lib/useSWRWithFreshness";
import type { RawMarketsInfoData } from "sdk/utils/markets/types";
import {
  TokenBalanceType,
  type ProgressiveTokenData,
  type ProgressiveTokensData,
  type TokensData,
} from "sdk/utils/tokens/types";

import { loadGmsolSdk } from "../loadGmsolSdk";
import { composeGmsolGlvs } from "./composeGlvs";
import { composeGmsolMarketTokens, getGmsolPoolBalanceTokens } from "./composeMarketTokens";
import { fetchGmsolGlvAccounts } from "./fetchGlvAccounts";
import { fetchGmsolPoolAccounts } from "./fetchPoolAccounts";
import { fetchGmsolPoolHoldings } from "./fetchPoolHoldings";
import { poolHoldingsSlotTracker } from "./PoolHoldingsSlotTracker";
import { getGmsolListedMarketAddresses } from "../markets/composeGmsolMarkets";

const snapshots = new SolanaAccountSnapshotTracker();
// Holdings discovery must survive API valuation gaps, including on the first load.
const balanceTokens = [
  ...getGmsolPoolBalanceTokens(GMSOL_MARKETS.map((market) => market.marketTokenAddress)),
  ...GMSOL_GLVS.map((glv) => ({ address: glv.address, tokenProgram: SOLANA_TOKEN_2022_PROGRAM_ID }) as const),
];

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
  const addresses = useMemo(() => (addressList ? addressList.split(",") : undefined), [addressList]);
  const rpcUrl = getSolanaRpcUrl();
  useSyncExternalStore(poolHoldingsSlotTracker.subscribe, poolHoldingsSlotTracker.getVersion);
  const scope = useMemo(() => [SOLANA_NETWORK_ID, rpcUrl, addressList], [rpcUrl, addressList]);
  let requiredSlot = 0n;
  let slotError: Error | undefined;
  try {
    requiredSlot = owner ? poolHoldingsSlotTracker.getRequiredSlot(owner, rpcUrl) : 0n;
  } catch (error) {
    slotError = asError(error);
  }
  const getMinimumSlot = useCallback(
    () => (owner ? poolHoldingsSlotTracker.getRequiredSlot(owner, rpcUrl) : 0n),
    [owner, rpcUrl]
  );
  const accountKey = useMemo(() => ["gmsolPoolAccounts", ...scope, owner], [scope, owner]);
  const snapshotScope = JSON.stringify(accountKey);
  const readAccounts = useCallback(async () => {
    try {
      return {
        snapshot: await snapshots.read({
          key: snapshotScope,
          getMinimumSlot,
          read: (options) => fetchPoolData(addresses!, options),
        }),
      };
    } catch (error) {
      return { error: asError(error) };
    }
  }, [snapshotScope, getMinimumSlot, addresses]);
  const config = { refreshInterval: FREQUENT_UPDATE_INTERVAL, maxAgeMs: FREQUENT_UPDATE_INTERVAL + API_STALE_MS };
  const sdk = useSWR(enabled ? ["gmsolPoolSdk", SOLANA_NETWORK_ID] : null, loadGmsolSdk);
  const accounts = useSWRWithFreshness(enabled && addresses ? accountKey : null, readAccounts, config);
  const accountError = accounts.error ?? accounts.data?.error;
  const accountsBehindSlot = Boolean(
    accounts.data?.snapshot && !snapshots.isCurrent(snapshotScope, accounts.data.snapshot, requiredSlot)
  );
  const accountData =
    enabled && !slotError && !accounts.freshness.isStale && !accountError ? accounts.data?.snapshot?.data : undefined;
  const current = accountsBehindSlot ? undefined : accountData;
  const holdingsKey = useMemo(() => ["gmsolPoolHoldings", SOLANA_NETWORK_ID, rpcUrl, owner], [rpcUrl, owner]);
  const readHoldings = useCallback(
    () =>
      poolHoldingsSlotTracker.read(owner!, rpcUrl, (minContextSlot) =>
        fetchGmsolPoolHoldings({ owner: owner!, minContextSlot, tokens: balanceTokens })
      ),
    [owner, rpcUrl]
  );
  const holdings = useSWRWithFreshness(enabled && owner ? holdingsKey : null, readHoldings, {
    ...config,
    keepPreviousData: false,
  });
  const isBehindSlot = Boolean(
    owner && holdings.data && !poolHoldingsSlotTracker.isCurrent(owner, rpcUrl, holdings.data)
  );
  const balances =
    owner && !slotError && !holdings.error && !holdings.freshness.isStale && !isBehindSlot
      ? holdings.data?.tokens
      : undefined;
  const knownHoldings = useRef({ scope: "", addresses: new Set<string>() });
  const ownerScope = JSON.stringify([owner, rpcUrl]);
  if (knownHoldings.current.scope !== ownerScope) knownHoldings.current = { scope: ownerScope, addresses: new Set() };
  for (const [mint, balance] of Object.entries(balances ?? {})) {
    if (balance.walletBalance > 0n || balance.stakedBalance > 0n) knownHoldings.current.addresses.add(mint);
    else knownHoldings.current.addresses.delete(mint);
  }
  const composedSnapshot = useMemo(() => {
    if (!enabled || !accountData || !sdk.data || !rawMarketsInfoData || !tokensData) return {};
    try {
      const marketTokens = composeGmsolMarketTokens({
        rawMarketsInfoData,
        tokensData,
        ...accountData.pools,
        decodeMarket: (data) => sdk.data!.Market.decode_from_base64(data),
      });
      let glvError = accountData.glvsError;
      const glvData: ReturnType<typeof composeGmsolGlvs> = {};
      for (const glv of accountData.glvs) {
        try {
          Object.assign(
            glvData,
            composeGmsolGlvs({ sdk: sdk.data, glvs: [glv], pools: accountData.pools, tokensData })
          );
        } catch (error) {
          glvError = glvError ?? asError(error);
        }
      }
      const glvTokens = Object.fromEntries(Object.values(glvData).map((glv) => [glv.glvTokenAddress, glv.glvToken]));
      return {
        glvError,
        marketErrors: marketTokens.errors,
        data: {
          deposit: { ...marketTokens.deposit, ...glvTokens },
          withdrawal: { ...marketTokens.withdrawal, ...glvTokens },
          glvData,
          progressive: { ...marketTokens.progressive, ...glvTokens },
        },
      };
    } catch (error) {
      return { error: error instanceof Error ? error : new Error(String(error)) };
    }
  }, [enabled, accountData, sdk.data, rawMarketsInfoData, tokensData]);
  // Keep the previous public valuation available to the details page while the slot floor catches up.
  const syncingPoolAddresses = useMemo(
    () =>
      accountsBehindSlot && composedSnapshot.data ? new Set(Object.keys(composedSnapshot.data.deposit)) : undefined,
    [accountsBehindSlot, composedSnapshot.data]
  );
  const composed = current ? composedSnapshot : {};
  const data = useMemo(() => {
    const withBalance = <T extends ProgressiveTokenData>(token: T) => ({
      ...token,
      balance: balances?.[token.address]?.walletBalance,
      walletBalance: balances?.[token.address]?.walletBalance,
      stakedBalance: balances?.[token.address]?.stakedBalance,
    });
    const progressiveIdentities: ProgressiveTokensData = Object.fromEntries(
      balanceTokens.map(({ address }) => [
        address,
        {
          address,
          name: GMSOL_GLVS.find((glv) => glv.address === address)?.name ?? rawMarketsInfoData?.[address]?.name ?? "GM",
          symbol: GMSOL_GLVS.some((glv) => glv.address === address) ? "GLV" : "GM",
          decimals: 9,
          totalSupply: current?.glvs.find((glv) => glv.address === address)?.supply,
          balanceType: TokenBalanceType.Wallet,
        },
      ])
    );
    const progressive = mapValues({ ...progressiveIdentities, ...composed.data?.progressive }, (token) =>
      withBalance(token)
    );
    if (!composed.data) return { progressive };
    const deposit = mapValues(composed.data.deposit, (token) => withBalance(token));
    return {
      progressive,
      deposit,
      withdrawal: mapValues(composed.data.withdrawal, (token) => withBalance(token)),
      glvData: mapValues(composed.data.glvData, (glv) => ({ ...glv, glvToken: withBalance(glv.glvToken) })),
    };
  }, [composed.data, balances, current?.glvs, rawMarketsInfoData]);
  const error =
    slotError ??
    composedSnapshot.error ??
    accountError ??
    sdk.error ??
    (accounts.freshness.isStale ? new Error("Solana pool data is stale") : undefined);
  const refetch = useCallback(async () => {
    if (!enabled) return;
    // Bind refreshes to this owner/key, even if a pending request finishes after a wallet switch or unmount.
    const nextAccounts = addresses ? readAccounts() : undefined;
    const results = await Promise.allSettled([
      ...(nextAccounts ? [mutateSWRWithFreshness(accountKey, nextAccounts)] : []),
      ...(owner ? [mutateSWRWithFreshness(holdingsKey, readHoldings())] : []),
    ]);
    const failed = results.find((result) => result.status === "rejected");
    if (failed?.status === "rejected") throw failed.reason;
    const accountResult = await nextAccounts;
    if (accountResult?.error) throw accountResult.error;
  }, [enabled, addresses, accountKey, readAccounts, owner, holdingsKey, readHoldings]);

  return {
    sdk: enabled ? sdk.data : undefined,
    poolAccounts: current?.pools,
    syncingPoolAddresses,
    detailsDisplaySnapshot:
      syncingPoolAddresses && composedSnapshot.data
        ? { deposit: composedSnapshot.data.deposit, glvData: composedSnapshot.data.glvData }
        : undefined,
    glvAccounts: current?.glvs,
    progressiveDepositMarketTokensData: enabled ? data.progressive : undefined,
    knownHoldingAddresses: [...knownHoldings.current.addresses],
    marketErrors: composed.marketErrors,
    depositMarketTokensData: data.deposit,
    withdrawalMarketTokensData: data.withdrawal,
    glvInfo: {
      glvs: current?.glvs.map((glv) => ({
        glv: { glvToken: glv.address, longToken: glv.longTokenAddress, shortToken: glv.shortTokenAddress },
        marketAddresses: glv.markets.map((market) => market.address),
        markets: glv.markets.map((market) => market.address),
      })),
      glvData: data.glvData,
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
    isStale:
      Boolean(slotError) ||
      accountsBehindSlot ||
      Boolean(accountError) ||
      accounts.freshness.isStale ||
      (Boolean(owner) && holdings.freshness.isStale) ||
      isBehindSlot,
    refetch,
  };
}

function asError(error: unknown) {
  return error instanceof Error ? error : new Error(String(error));
}

async function fetchPoolData(addresses: string[], options: SolanaAccountReadOptions) {
  const readSource = async <T>(read: (sourceOptions: SolanaAccountReadOptions) => Promise<T>) => {
    const contexts: { minSlot: bigint; maxSlot: bigint }[] = [];
    const data = await read({ ...options, onContext: (range) => contexts.push(range) });
    // A failed GLV source must not invalidate healthy GM snapshots.
    contexts.forEach((range) => options.onContext?.(range));
    return data;
  };
  const [pools, glvs] = await Promise.allSettled([
    readSource((options) => fetchGmsolPoolAccounts(addresses, options)),
    readSource(fetchGmsolGlvAccounts),
  ]);
  if (pools.status === "rejected") throw pools.reason;
  return {
    pools: pools.value,
    glvs: glvs.status === "fulfilled" ? glvs.value : [],
    glvsError: glvs.status === "rejected" ? asError(glvs.reason) : undefined,
  };
}

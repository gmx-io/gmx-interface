import { useMemo, type ReactNode } from "react";

import { PoolsDataProvider, type PoolsData } from "context/PoolsDetailsContext/PoolsDataContext";
import { selectPoolsDetailsGlvOrMarketAddress } from "context/PoolsDetailsContext/selectors";
import {
  selectMarketsInfoData,
  selectMarketsInfoError,
  selectTokensData,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { usePoolsTimeRange } from "domain/synthetics/markets/usePoolsTimeRange";
import { useSolanaWalletSession } from "lib/wallets/solanaWalletSession";

import { getGmsolGlvMintable } from "./getGlvMintable";
import { getGmsolPoolSellable } from "./getPoolSellable";
import { useGmsolPools } from "./GmsolPoolsContext";

// Deferred metrics belong to TRD-269. They are unknown, never EVM values or zeros.
const deferred = {
  apy: { isLoading: false },
  performance: { performance: {}, error: undefined, isLoading: false },
  snapshots: { performanceSnapshots: {}, error: undefined, isLoading: false },
  earnings: {
    userEarnings: null,
    isLoading: false,
    isUnavailable: true,
    isEstimated365dFeesLoading: false,
    isEstimated365dFeesUnavailable: true,
  },
};

export function GmsolPoolsDataProvider({ children }: { children: ReactNode }) {
  const pools = useGmsolPools();
  const { timeRange, setTimeRange } = usePoolsTimeRange();
  const markets = useSelector(selectMarketsInfoData);
  const marketsError = useSelector(selectMarketsInfoError);
  const tokensData = useSelector(selectTokensData);
  const poolAddress = useSelector(selectPoolsDetailsGlvOrMarketAddress);
  const { address } = useSolanaWalletSession();
  const value = useMemo((): PoolsData => {
    const base = {
      ...deferred,
      timeRange,
      setTimeRange,
      // GLV's constituent GM liquidity is already included in TVL.
      tvl:
        markets && pools.depositMarketTokensData && !Object.keys(pools.marketErrors ?? {}).length
          ? Object.values(markets)
              .filter((market) => !market.isDisabled)
              .reduce((total, market) => total + market.poolValueMax, 0n)
          : undefined,
      unavailableHoldings: Object.values(pools.progressiveDepositMarketTokensData ?? {}).filter(
        (token) =>
          (!token.prices || markets?.[token.address]?.isDisabled) &&
          ((token.walletBalance ?? 0n) > 0n ||
            (token.stakedBalance ?? 0n) > 0n ||
            pools.knownHoldingAddresses?.includes(token.address))
      ),
      isWalletConnected: Boolean(address),
      error: marketsError ?? pools.error ?? pools.balancesError,
    };
    const { sdk, poolAccounts, glvAccounts, depositMarketTokensData } = pools;
    if (!poolAddress || !sdk || !poolAccounts || !glvAccounts || !tokensData || !depositMarketTokensData) return base;
    try {
      const glv = glvAccounts.find((entry) => entry.address === poolAddress);
      const token = depositMarketTokensData[poolAddress];
      return {
        ...base,
        sellable: {
          [poolAddress]: getGmsolPoolSellable({ sdk, pools: poolAccounts, tokensData, glvs: glvAccounts }, poolAddress),
        },
        mintable:
          glv && token ? { [poolAddress]: getGmsolGlvMintable(glv, token, depositMarketTokensData) } : undefined,
      };
    } catch (error) {
      return { ...base, error: error instanceof Error ? error : new Error(String(error)) };
    }
  }, [pools, markets, marketsError, tokensData, poolAddress, address, timeRange, setTimeRange]);
  return <PoolsDataProvider value={value}>{children}</PoolsDataProvider>;
}

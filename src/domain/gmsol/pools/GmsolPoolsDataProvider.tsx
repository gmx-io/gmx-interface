import { useMemo, type ReactNode } from "react";

import { PoolsDataProvider, type PoolsData } from "context/PoolsDetailsContext/PoolsDataContext";
import { selectPoolsDetailsGlvOrMarketAddress } from "context/PoolsDetailsContext/selectors";
import {
  selectMarketsInfoData,
  selectMarketsInfoError,
  selectTokensData,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { POOLS_TIME_RANGE_OPTIONS, type PoolsTimeRange } from "domain/synthetics/markets/usePoolsTimeRange";
import { useLocalStorageSerializeKey } from "lib/localStorage";
import { useSolanaWalletSession } from "lib/wallets/solanaWalletSession";

import { estimateGmsolPoolFees } from "./estimatePoolFees";
import { getGmsolGlvMintable } from "./getGlvMintable";
import { getGmsolPoolSellable } from "./getPoolSellable";
import { useGmsolPools } from "./GmsolPoolsContext";
import { useGmsolPoolFeeMetrics, useGmsolPoolPeriodFeeMetrics } from "./useGmsolPoolFeeMetrics";

const TIME_RANGES = ["7d", ...POOLS_TIME_RANGE_OPTIONS] as const;

// Owner earnings and the all-pools Performance list still need data support.
const deferred = {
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
  const [storedTimeRange, setTimeRange] = useLocalStorageSerializeKey<PoolsTimeRange>("solana-pools-time-range", "7d");
  const timeRange = storedTimeRange && TIME_RANGES.some((range) => range === storedTimeRange) ? storedTimeRange : "7d";
  const fees = useGmsolPoolFeeMetrics();
  const periodFees = useGmsolPoolPeriodFeeMetrics(timeRange);
  const estimatedFees = useMemo(
    () => estimateGmsolPoolFees(pools.progressiveDepositMarketTokensData, fees.marketsTokensApyData),
    [pools.progressiveDepositMarketTokensData, fees.marketsTokensApyData]
  );
  const markets = useSelector(selectMarketsInfoData);
  const marketsError = useSelector(selectMarketsInfoError);
  const tokensData = useSelector(selectTokensData);
  const poolAddress = useSelector(selectPoolsDetailsGlvOrMarketAddress);
  const { address } = useSolanaWalletSession();
  const { sdk, poolAccounts, glvAccounts, depositMarketTokensData } = pools;
  const hasCapacitySources = Boolean(sdk && poolAccounts && glvAccounts && tokensData && depositMarketTokensData);
  const sellable = useMemo(() => {
    if (!hasCapacitySources || !poolAddress || !sdk || !poolAccounts || !glvAccounts || !tokensData) return {};
    try {
      return {
        value: {
          [poolAddress]: getGmsolPoolSellable({ sdk, pools: poolAccounts, tokensData, glvs: glvAccounts }, poolAddress),
        },
      };
    } catch (error) {
      return { error: error instanceof Error ? error : new Error(String(error)) };
    }
  }, [hasCapacitySources, poolAddress, sdk, poolAccounts, glvAccounts, tokensData]);
  const mintable = useMemo(() => {
    const glv = glvAccounts?.find((entry) => entry.address === poolAddress);
    const token = poolAddress ? depositMarketTokensData?.[poolAddress] : undefined;
    if (!hasCapacitySources || !poolAddress || !glv || !token || !depositMarketTokensData) return {};
    try {
      return { value: { [poolAddress]: getGmsolGlvMintable(glv, token, depositMarketTokensData) } };
    } catch (error) {
      return { error: error instanceof Error ? error : new Error(String(error)) };
    }
  }, [hasCapacitySources, poolAddress, glvAccounts, depositMarketTokensData]);
  const value = useMemo((): PoolsData => {
    const base = {
      ...deferred,
      apy: timeRange === "7d" ? fees : periodFees,
      earnings: {
        ...deferred.earnings,
        isEstimated365dFeesLoading: fees.isLoading || pools.isBalancesLoading,
        isEstimated365dFeesUnavailable: estimatedFees.total === undefined,
      },
      estimatedFees: address ? estimatedFees : undefined,
      timeRangeOptions: TIME_RANGES,
      timeRange,
      syncingPoolAddresses: pools.syncingPoolAddresses,
      detailsDisplaySnapshot: pools.detailsDisplaySnapshot,
      setTimeRange,
      // GLV's constituent GM liquidity is already included in TVL.
      tvl:
        markets && !marketsError && pools.depositMarketTokensData && !Object.keys(pools.marketErrors ?? {}).length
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
    return {
      ...base,
      sellable: sellable.value,
      mintable: mintable.value,
      error: base.error ?? sellable.error ?? mintable.error,
    };
  }, [
    pools,
    markets,
    marketsError,
    address,
    timeRange,
    setTimeRange,
    sellable,
    mintable,
    fees,
    periodFees,
    estimatedFees,
  ]);
  return <PoolsDataProvider value={value}>{children}</PoolsDataProvider>;
}

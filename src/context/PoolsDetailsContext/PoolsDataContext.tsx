import { createContext, ReactNode, useContext } from "react";

import type { GlvInfoData } from "domain/synthetics/markets/types";
import type { useGmMarketsApy } from "domain/synthetics/markets/useGmMarketsApy";
import type { usePerformanceAnnualized } from "domain/synthetics/markets/usePerformanceAnnualized";
import type { usePerformanceSnapshots } from "domain/synthetics/markets/usePerformanceSnapshots";
import type { usePoolsTimeRange } from "domain/synthetics/markets/usePoolsTimeRange";
import type { useUserEarnings } from "domain/synthetics/markets/useUserEarnings";
import type { ProgressiveTokenData, TokensData } from "sdk/utils/tokens/types";

export type PoolsData = ReturnType<typeof usePoolsTimeRange> & {
  apy: Partial<ReturnType<typeof useGmMarketsApy>> & { isLoading: boolean };
  performance: ReturnType<typeof usePerformanceAnnualized>;
  snapshots: ReturnType<typeof usePerformanceSnapshots>;
  earnings: ReturnType<typeof useUserEarnings>;
  timeRangeOptions?: readonly ReturnType<typeof usePoolsTimeRange>["timeRange"][];
  estimatedFees?: { byMarketAddress: Record<string, bigint>; total: bigint | undefined };
  tvl: bigint | undefined;
  error?: Error;
  unavailableHoldings?: ProgressiveTokenData[];
  syncingPoolAddresses?: ReadonlySet<string>;
  detailsDisplaySnapshot?: { deposit: TokensData; glvData: GlvInfoData };
  isWalletConnected: boolean;
  // Network adapters may supply protocol-specific capacity calculations.
  sellable?: Record<string, { totalAmount: bigint; totalUsd: bigint }>;
  mintable?: Record<string, { mintableAmount: bigint; mintableUsd: bigint }>;
};

const PoolsDataContext = createContext<PoolsData | undefined>(undefined);

export function PoolsDataProvider({ value, children }: { value: PoolsData; children: ReactNode }) {
  return <PoolsDataContext.Provider value={value}>{children}</PoolsDataContext.Provider>;
}

export function usePoolsData() {
  const value = useContext(PoolsDataContext);
  if (!value) throw new Error("Pools data provider is missing");
  return value;
}

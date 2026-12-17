import { useMemo } from "react";
import useSWR from "swr";

import { getUiApiCacheKey } from "config/api";
import { useGmxSdk } from "context/GmxSdkContext/GmxSdkContext";
import { defined } from "lib/guards";
import { parseValue, PRECISION_DECIMALS } from "lib/numbers";
import { getRequestState } from "lib/requestState";
import type { ContractsChainId } from "sdk/configs/chains";
import type { PerformanceSnapshots } from "sdk/utils/performance/types";
import type { ApiParameterPeriod } from "sdk/utils/rates/types";

export type PerformanceSnapshot = {
  performance: bigint;
  snapshotTimestamp: number;
};

export type PerformanceSnapshotsData = {
  [address: string]: PerformanceSnapshot[];
};

export function usePerformanceSnapshots({
  chainId,
  period,
  address,
}: {
  chainId: number;
  period: ApiParameterPeriod;
  address?: string;
}) {
  const sdk = useGmxSdk(chainId as ContractsChainId);

  const { data, error, isLoading } = useSWR<PerformanceSnapshots[]>(
    sdk ? ["usePerformanceSnapshots", getUiApiCacheKey(chainId as ContractsChainId), period, address] : null,
    () => sdk!.fetchPerformanceSnapshots({ period, address })
  );

  const performanceSnapshots = useMemo(() => {
    if (!data) return {};

    return data.reduce((acc, item) => {
      acc[item.address] = item.snapshots
        .map((snapshot) => {
          const performance = parseValue(snapshot.uniswapV2Performance, PRECISION_DECIMALS);
          if (typeof performance === "undefined") return null;
          return {
            snapshotTimestamp: parseInt(snapshot.snapshotTimestamp),
            performance,
          };
        })
        .filter(defined)
        .sort((a, b) => a.snapshotTimestamp - b.snapshotTimestamp);
      return acc;
    }, {} as PerformanceSnapshotsData);
  }, [data]);

  return {
    performanceSnapshots,
    ...getRequestState({ data, isLoading, error }),
  };
}

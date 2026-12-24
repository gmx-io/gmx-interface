import { useMemo } from "react";
import useSWR, { unstable_serialize, useSWRConfig } from "swr";

import { getUiApiCacheKey } from "config/api";
import { useGmxSdk } from "context/GmxSdkContext/GmxSdkContext";
import { parseValue, PRECISION_DECIMALS } from "lib/numbers";
import type { ContractsChainId } from "sdk/configs/chains";
import type { PerformanceAnnualized } from "sdk/utils/performance/types";
import type { ApiParameterPeriod } from "sdk/utils/rates/types";

export type PerformanceData = {
  [address: string]: bigint;
};

export function usePerformanceAnnualized({
  chainId,
  period,
  address,
}: {
  chainId: number;
  period: ApiParameterPeriod;
  address?: string;
}) {
  const sdk = useGmxSdk(chainId as ContractsChainId);
  const { cache } = useSWRConfig();
  const key = sdk ? ["usePerformanceAnnualized", getUiApiCacheKey(chainId as ContractsChainId), period, address] : null;

  const { data, error, isLoading } = useSWR<PerformanceAnnualized[]>(key, async () => {
    const nextPerformance = await sdk!.fetchPerformanceAnnualized({ period, address });
    if (nextPerformance.length > 0) return nextPerformance;

    const lastPerformance: PerformanceAnnualized[] | undefined = cache.get(unstable_serialize(key))?.data;
    return lastPerformance ?? nextPerformance;
  });

  const performance = useMemo(() => {
    if (!data) return {};

    return data.reduce((acc, item) => {
      const performance = parseValue(item.uniswapV2Performance, PRECISION_DECIMALS);
      if (typeof performance === "undefined") return acc;
      acc[item.address] = performance;
      return acc;
    }, {} as PerformanceData);
  }, [data]);

  const isWholeListEmpty = !address && data?.length === 0;

  return {
    performance,
    error,
    isLoading: (isLoading || isWholeListEmpty) && !error,
  };
}

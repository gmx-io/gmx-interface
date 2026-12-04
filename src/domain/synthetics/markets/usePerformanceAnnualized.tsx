import { useMemo } from "react";
import useSWR from "swr";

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

  const { data, error, isLoading } = useSWR<PerformanceAnnualized[]>(
    sdk ? ["usePerformanceAnnualized", getUiApiCacheKey(chainId as ContractsChainId), period, address] : null,
    () => sdk!.fetchPerformanceAnnualized({ period, address })
  );

  const performance = useMemo(() => {
    if (!data) return {};

    return data.reduce((acc, item) => {
      const performance = parseValue(item.uniswapV2Performance, PRECISION_DECIMALS);
      if (typeof performance === "undefined") return acc;
      acc[item.address] = performance;
      return acc;
    }, {} as PerformanceData);
  }, [data]);

  return {
    performance,
    error,
    isLoading: isLoading && !error,
  };
}

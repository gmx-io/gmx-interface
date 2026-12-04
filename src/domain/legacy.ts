import { useCallback, useMemo } from "react";
import useSWR from "swr";

import { ARBITRUM, AVALANCHE } from "config/chains";
import { getContract } from "config/contracts";
import { useTokenRecentPricesRequest } from "domain/synthetics/tokens/useTokenRecentPricesData";
import { contractFetcher } from "lib/contracts";
import { getMidPrice } from "sdk/utils/tokens";

export * from "./prices";

// always the Arbitrum keeper, so every chain shows the price of the GMX/USD trade page
export function useGmxPrice() {
  const { pricesData } = useTokenRecentPricesRequest(ARBITRUM);
  const gmxPrices = pricesData?.[getContract(ARBITRUM, "GMX")];

  return { gmxPrice: gmxPrices ? getMidPrice(gmxPrices) : undefined };
}

export function useTotalStakedGmxAndEsGmx() {
  const stakedGmxTrackerAddressArbitrum = getContract(ARBITRUM, "StakedGmxTracker");
  const stakedGmxTrackerAddressAvax = getContract(AVALANCHE, "StakedGmxTracker");

  const { data: stakedGmxSupplyArbitrum, mutate: updateStakedGmxSupplyArbitrum } = useSWR<bigint>(
    [
      `StakeV2:stakedGmxSupply:${ARBITRUM}`,
      ARBITRUM,
      getContract(ARBITRUM, "GMX"),
      "balanceOf",
      stakedGmxTrackerAddressArbitrum,
    ],
    {
      fetcher: contractFetcher(undefined, "Token") as any,
    }
  );
  const { data: stakedGmxSupplyAvax, mutate: updateStakedGmxSupplyAvax } = useSWR<bigint>(
    [
      `StakeV2:stakedGmxSupply:${AVALANCHE}`,
      AVALANCHE,
      getContract(AVALANCHE, "GMX"),
      "balanceOf",
      stakedGmxTrackerAddressAvax,
    ],
    {
      fetcher: contractFetcher(undefined, "Token") as any,
    }
  );
  const { data: stakedEsGmxSupplyArbitrum, mutate: updateStakedEsGmxSupplyArbitrum } = useSWR<bigint>(
    [
      `StakeV2:stakedEsGmxSupply:${ARBITRUM}`,
      ARBITRUM,
      getContract(ARBITRUM, "ES_GMX"),
      "balanceOf",
      stakedGmxTrackerAddressArbitrum,
    ],
    {
      fetcher: contractFetcher(undefined, "Token") as any,
    }
  );
  const { data: stakedEsGmxSupplyAvax, mutate: updateStakedEsGmxSupplyAvax } = useSWR<bigint>(
    [
      `StakeV2:stakedEsGmxSupply:${AVALANCHE}`,
      AVALANCHE,
      getContract(AVALANCHE, "ES_GMX"),
      "balanceOf",
      stakedGmxTrackerAddressAvax,
    ],
    {
      fetcher: contractFetcher(undefined, "Token") as any,
    }
  );

  const mutate = useCallback(() => {
    updateStakedGmxSupplyArbitrum();
    updateStakedGmxSupplyAvax();
    updateStakedEsGmxSupplyArbitrum();
    updateStakedEsGmxSupplyAvax();
  }, [
    updateStakedGmxSupplyArbitrum,
    updateStakedGmxSupplyAvax,
    updateStakedEsGmxSupplyArbitrum,
    updateStakedEsGmxSupplyAvax,
  ]);

  const total = useMemo(() => {
    if (
      stakedGmxSupplyArbitrum === undefined ||
      stakedGmxSupplyAvax === undefined ||
      stakedEsGmxSupplyArbitrum === undefined ||
      stakedEsGmxSupplyAvax === undefined
    ) {
      return undefined;
    }

    return (
      BigInt(stakedGmxSupplyArbitrum) +
      BigInt(stakedGmxSupplyAvax) +
      BigInt(stakedEsGmxSupplyArbitrum) +
      BigInt(stakedEsGmxSupplyAvax)
    );
  }, [stakedGmxSupplyArbitrum, stakedGmxSupplyAvax, stakedEsGmxSupplyArbitrum, stakedEsGmxSupplyAvax]);

  return {
    total,
    mutate,
  };
}

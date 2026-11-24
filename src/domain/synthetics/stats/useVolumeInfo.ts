import { gql } from "@apollo/client";
import useSWR from "swr";

import { getEvmEnvioGraphClient } from "lib/indexers";
import { CONFIG_UPDATE_INTERVAL } from "lib/timeConstants";

const query = gql`
  query volumeInfo($chainId: Int!, $lastTimestamp: Int!) {
    hourlyVolumeInfos: VolumeInfo(
      where: { chainId: { _eq: $chainId }, timestamp: { _gte: $lastTimestamp }, period: { _eq: "1h" } }
      limit: 1000
    ) {
      volumeUsd
      id
    }
    totalVolumeInfo: VolumeInfo_by_pk(id: "total", chainId: $chainId) {
      volumeUsd
    }
  }
`;

export default function useVolumeInfo(chainId: number) {
  async function fetchVolumeData(chain: number, lastTimestamp: number) {
    try {
      const client = getEvmEnvioGraphClient(chain);
      const { data } = await client!.query({
        query,
        variables: {
          chainId: chain,
          lastTimestamp,
        },
        fetchPolicy: "no-cache",
      });
      const { hourlyVolumeInfos, totalVolumeInfo } = data;
      const dailyVolume = hourlyVolumeInfos.reduce(
        (acc: bigint, { volumeUsd }: { volumeUsd: string }) => acc + BigInt(volumeUsd),
        0n
      );

      return {
        dailyVolume,
        totalVolume: BigInt(totalVolumeInfo.volumeUsd),
      };
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error(`Error fetching volume data for chain ${chain}:`, error);
      // a failed source stays unknown: a zero here would settle the network total as complete
      return undefined;
    }
  }

  async function fetcher([, chainId]: [string, number]) {
    const lastPeriodFor24Hours = Math.floor(Date.now() / 1000 / 3600) * 3600 - 60 * 60 * 24;

    return fetchVolumeData(chainId, lastPeriodFor24Hours);
  }

  const { data: volumes } = useSWR(["v2VolumeInfos", chainId], fetcher, {
    refreshInterval: CONFIG_UPDATE_INTERVAL,
  });

  return volumes;
}

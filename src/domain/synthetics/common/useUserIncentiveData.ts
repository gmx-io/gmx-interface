import { gql } from "@apollo/client";
import useSWR from "swr";
import type { Hash } from "viem";

import { RebateDistributionType } from "domain/referrals";
import { getEvmEnvioGraphClient } from "lib/indexers";
import { Distribution } from "sdk/codegen/subsquid";

export type UserIncentiveDistribution = Omit<Distribution, "transactionHash"> & {
  transactionHash: Hash;
};

// Referral program distributions should only be shown in Referrals > Distributions.
const REFERRAL_DISTRIBUTION_TYPE_IDS = Object.values(RebateDistributionType);

const USER_INCENTIVE_QUERY = gql`
  query userIncentiveData($chainId: Int!, $account: String!, $excludedTypeIds: [numeric!]) {
    distributions: Distribution(
      order_by: { timestamp: desc }
      where: { chainId: { _eq: $chainId }, receiver: { _eq: $account }, typeId: { _nin: $excludedTypeIds } }
      limit: 1000
    ) {
      id
      typeId
      amounts
      amountsInUsd
      tokens
      timestamp
      transactionHash
    }
  }
`;

export default function useUserIncentiveData(chainId: number, account?: string) {
  const client = getEvmEnvioGraphClient(chainId);
  const userIncentiveDataCacheKey = chainId && client && account ? [chainId, "useUserIncentiveData", account] : null;

  async function fetchUserIncentiveData(): Promise<UserIncentiveDistribution[] | undefined> {
    if (!account) {
      return [];
    }

    const response = await client!.query({
      query: USER_INCENTIVE_QUERY,
      variables: { chainId, account: account, excludedTypeIds: REFERRAL_DISTRIBUTION_TYPE_IDS },
    });

    return response.data?.distributions as UserIncentiveDistribution[] | undefined;
  }

  const { data, error } = useSWR<UserIncentiveDistribution[] | undefined>(userIncentiveDataCacheKey, {
    fetcher: fetchUserIncentiveData,
  });

  return { data, error };
}

import { gql } from "@apollo/client";
import { useEffect, useState } from "react";
import { useLatest } from "react-use";
import { getAddress } from "viem";

import { MarketInfo, useMarketsInfoRequest } from "domain/synthetics/markets";
import { TokenData, useTokensDataRequest } from "domain/synthetics/tokens";
import { useChainId } from "lib/chains";
import { getEnvioGraphClient } from "lib/indexers";
import { getByKey } from "lib/objects";

type RawRebateGroup = {
  id: string;
  timeKey: number;
  marketAddress: string;
  tokenAddress: string;
  factor: string;
  claimables: {
    account: string;
    value: bigint;
    factor: bigint;
    id: string;
  }[];
};

export type RebateGroup = {
  id: string;
  timeKey: string;
  marketInfo: MarketInfo | undefined;
  tokenData: TokenData | undefined;
  factor: bigint;
  userRebates: UserRebate[];
};

export type UserRebate = {
  account: string;
  value: bigint;
  factor: bigint;
  tokenData: TokenData | undefined;
  marketInfo: MarketInfo | undefined;
  timeKey: string;
  id: string;
};

const pageSize = 1000;
// the synthetics-stats subgraph broke timeKey ties by lowercase id descending and returned a group's
// claimables ordered by lowercase id, capped at its default of 100; the page keeps showing exactly those.
// Envio ids are checksummed and its database compares them case-sensitively, so the order is redone here.
const claimablesPerGroup = 100;

function compareLowercaseIds(a: { id: string }, b: { id: string }) {
  const aId = a.id.toLowerCase();
  const bId = b.id.toLowerCase();
  return aId < bId ? -1 : aId > bId ? 1 : 0;
}

export const usePriceImpactRebateGroups = (
  pageIndex: number,
  inclReviewed: boolean
): [hasMore: boolean, loadedPageIndex: number, data: RebateGroup[]] => {
  const { chainId, srcChainId } = useChainId();
  const { tokensData } = useTokensDataRequest(chainId, srcChainId);
  const { marketsInfoData } = useMarketsInfoRequest(chainId, { tokensData });
  const marketsInfoDataLatest = useLatest(marketsInfoData);
  const tokensDataLatest = useLatest(tokensData);
  const [marketsReady, setMarketsReady] = useState(false);
  const [loadedPageIndex, setLoadedPageIndex] = useState(-1);
  const [data, setData] = useState<RebateGroup[]>([]);
  const [hasMore, setHasMore] = useState(false);

  useEffect(() => {
    if (!marketsInfoData || !tokensData) return;

    setMarketsReady(true);
  }, [marketsInfoData, tokensData]);
  useEffect(() => {
    setLoadedPageIndex(-1);
  }, [inclReviewed]);

  const client = getEnvioGraphClient(chainId);

  useEffect(() => {
    if (!marketsReady) return;

    async function load() {
      if (!client) throw new Error(`Unsupported chain ${chainId}`);
      // id breaks timeKey ties, so offset pages neither repeat nor skip groups
      const query = gql(`{
        ClaimableCollateralGroup(
          offset: ${pageIndex * pageSize}
          limit: ${pageSize}
          order_by: [{ timeKey: desc }, { id: desc }]
          where: { chainId: { _eq: ${chainId} }${inclReviewed ? "" : ', factor: { _eq: "0" }'} }
        ) {
            id
            timeKey
            marketAddress
            tokenAddress
            factor
            claimables(where: { value: { _gt: "0" } }, order_by: { id: asc }) {
              id
              account
              value
              factor
           }
      }
    }`);

      const { data } = await client.query({ query, fetchPolicy: "no-cache" });

      const rebateGroups = [...data.ClaimableCollateralGroup]
        .sort((a: RawRebateGroup, b: RawRebateGroup) => b.timeKey - a.timeKey || compareLowercaseIds(b, a))
        .map(
          (group: RawRebateGroup): RebateGroup => ({
            factor: BigInt(group.factor),
            id: group.id,
            marketInfo: getByKey(marketsInfoDataLatest.current, getAddress(group.marketAddress)),
            tokenData: getByKey(tokensDataLatest.current, getAddress(group.tokenAddress)),
            timeKey: String(group.timeKey),
            userRebates: [...group.claimables]
              .sort(compareLowercaseIds)
              .slice(0, claimablesPerGroup)
              .map((userRebate) => ({
                account: userRebate.account,
                value: BigInt(userRebate.value),
                factor: BigInt(userRebate.factor),
                tokenData: getByKey(tokensDataLatest.current, getAddress(group.tokenAddress)),
                marketInfo: getByKey(marketsInfoDataLatest.current, getAddress(group.marketAddress)),
                timeKey: String(group.timeKey),
                id: userRebate.id,
              })),
          })
        );

      setData(rebateGroups);
      setLoadedPageIndex(pageIndex);
      setHasMore(rebateGroups.length === pageSize);
    }

    load();
  }, [chainId, client, marketsInfoDataLatest, marketsReady, pageIndex, inclReviewed, tokensDataLatest]);

  return [hasMore, loadedPageIndex, data];
};

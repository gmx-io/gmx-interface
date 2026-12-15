import { gql } from "@apollo/client";
import useSWR from "swr";

import { ARBITRUM } from "config/chains";
import { NOTIFICATIONS_OFFER_POSITIONS_SINCE } from "config/notifications";
import { getIsPositionOpening } from "domain/synthetics/positions/utils";
import { getSubsquidGraphClient } from "lib/indexers/clients";

const PAGE_SIZE = 100;
// A stalled indexer request is dropped, so the next opening can ask again.
const REQUEST_TIMEOUT_MS = 15_000;

const POSITION_INCREASES_QUERY = gql`
  query NotificationsOfferPositionIncreases($account: String!, $since: Int!, $limit: Int!, $offset: Int!) {
    positionChanges(
      where: { account_eq: $account, type_eq: increase, timestamp_gte: $since }
      orderBy: [timestamp_ASC, id_ASC]
      limit: $limit
      offset: $offset
    ) {
      orderKey
      sizeInUsd
      sizeDeltaUsd
    }
  }
`;

type PositionIncrease = { orderKey: string; sizeInUsd: string; sizeDeltaUsd: string };

/**
 * Order keys of the account's positions opened on Arbitrum since the notifications offer shipped, up to `limit`.
 * Closed positions keep their opening increase. Undefined while loading or after a failed request.
 */
export function useArbitrumPositionsOpened({
  account,
  limit,
  isEnabled,
  openingsSeenCount,
}: {
  account: string | undefined;
  limit: number;
  isEnabled: boolean;
  /** Openings seen in this session. Each one reads the history again, so openings on the account's other devices count. */
  openingsSeenCount: number;
}) {
  const { data } = useSWR<string[]>(
    isEnabled && account ? ["useArbitrumPositionsOpened", account, limit, openingsSeenCount] : null,
    async () => {
      const client = getSubsquidGraphClient(ARBITRUM);

      if (!client) {
        throw new Error("No Arbitrum indexer");
      }

      const orderKeys: string[] = [];

      for (let offset = 0; ; offset += PAGE_SIZE) {
        const { data } = await client.query<{ positionChanges: PositionIncrease[] }>({
          query: POSITION_INCREASES_QUERY,
          variables: { account, since: NOTIFICATIONS_OFFER_POSITIONS_SINCE, limit: PAGE_SIZE, offset },
          fetchPolicy: "no-cache",
          context: { fetchOptions: { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) } },
        });

        for (const change of data.positionChanges) {
          if (
            getIsPositionOpening({ sizeInUsd: BigInt(change.sizeInUsd), sizeDeltaUsd: BigInt(change.sizeDeltaUsd) })
          ) {
            orderKeys.push(change.orderKey);
          }
        }

        if (orderKeys.length >= limit || data.positionChanges.length < PAGE_SIZE) {
          return orderKeys;
        }
      }
    },
    { refreshInterval: 0, revalidateOnFocus: false, revalidateOnReconnect: false }
  );

  return data;
}

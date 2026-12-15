import { gql } from "@apollo/client";
import useSWR from "swr";

import { ARBITRUM } from "config/chains";
import { NOTIFICATIONS_OFFER_POSITIONS_SINCE } from "config/notifications";
import { getSubsquidGraphClient } from "lib/indexers/clients";

const PAGE_SIZE = 1000;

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
 * An increase that starts a position has its whole size as the delta; closed positions keep their opening increase.
 * Undefined while loading or after a failed request.
 */
export function useArbitrumPositionsOpened(account: string | undefined, limit: number, isEnabled: boolean) {
  const { data } = useSWR<string[]>(
    isEnabled && account ? ["useArbitrumPositionsOpened", account, limit] : null,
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
        });

        for (const change of data.positionChanges) {
          if (change.sizeDeltaUsd !== "0" && change.sizeInUsd === change.sizeDeltaUsd) {
            orderKeys.push(change.orderKey);
          }
        }

        if (orderKeys.length >= limit || data.positionChanges.length < PAGE_SIZE) {
          return orderKeys;
        }
      }
    },
    // Read once per account: positions opened later in the session are added from their events.
    { refreshInterval: 0, revalidateOnFocus: false, revalidateOnReconnect: false }
  );

  return data;
}

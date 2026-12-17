import { gql } from "@apollo/client";
import { useEffect, useRef } from "react";
import useSWR from "swr";

import { ARBITRUM } from "config/chains";
import { NOTIFICATIONS_OFFER_POSITIONS_SINCE } from "config/notifications";
import { TRADE_LOST_FOCUS_TIMEOUT } from "config/ui";
import { getIsPositionOpening } from "domain/synthetics/positions/utils";
import { getSubsquidGraphClient } from "lib/indexers/clients";

const PAGE_SIZE = 100;
// A stalled indexer request is dropped, so the next opening can ask again.
const REQUEST_TIMEOUT_MS = 15_000;

// The indexer answers a repeated query from a 60 s response cache. `requestId` matches no id and only makes each query
// new, so a position opened a moment ago is counted.
const POSITION_INCREASES_QUERY = gql`
  query NotificationsOfferPositionIncreases(
    $account: String!
    $since: Int!
    $requestId: String!
    $limit: Int!
    $offset: Int!
  ) {
    positionChanges(
      where: { account_eq: $account, type_eq: increase, timestamp_gte: $since, id_not_eq: $requestId }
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
  isInView,
}: {
  account: string | undefined;
  limit: number;
  isEnabled: boolean;
  /** Openings seen in this session. Each one reads the history again, so openings on the account's other devices count. */
  openingsSeenCount: number;
  /** The trade page is open in a visible tab. The history is read again each time it comes back into view. */
  isInView: boolean;
}) {
  const lastRequestInViewAtRef = useRef(0);

  const { data, mutate } = useSWR<string[]>(
    isEnabled && account ? ["useArbitrumPositionsOpened", account, limit, openingsSeenCount] : null,
    async () => {
      const client = getSubsquidGraphClient(ARBITRUM);

      if (!client) {
        throw new Error("No Arbitrum indexer");
      }

      const requestedAt = Date.now();
      if (isInView) {
        lastRequestInViewAtRef.current = requestedAt;
      }

      const orderKeys: string[] = [];

      for (let offset = 0; ; offset += PAGE_SIZE) {
        const { data } = await client.query<{ positionChanges: PositionIncrease[] }>({
          query: POSITION_INCREASES_QUERY,
          variables: {
            account,
            since: NOTIFICATIONS_OFFER_POSITIONS_SINCE,
            requestId: String(requestedAt),
            limit: PAGE_SIZE,
            offset,
          },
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

  const shouldRefreshInView = isEnabled && isInView && (data === undefined || data.length < limit);

  useEffect(() => {
    // Position events stay on for this long out of view, so a quicker return has nothing to catch up on.
    if (!shouldRefreshInView || Date.now() - lastRequestInViewAtRef.current < TRADE_LOST_FOCUS_TIMEOUT) return;

    // Keeps the last count until the new one arrives: openings only add up, so it can't show the offer too early.
    void mutate();
  }, [shouldRefreshInView, mutate]);

  return data;
}

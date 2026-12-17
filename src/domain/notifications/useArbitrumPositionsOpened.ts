import { gql } from "@apollo/client";
import { useEffect, useRef } from "react";
import useSWR from "swr";

import { ARBITRUM } from "config/chains";
import { NOTIFICATIONS_OFFER_POSITIONS_SINCE } from "config/notifications";
import { TRADE_LOST_FOCUS_TIMEOUT } from "config/ui";
import { getIsPositionOpening } from "domain/synthetics/positions/utils";
import { getEvmEnvioGraphClient } from "lib/indexers/clients";

const PAGE_SIZE = 100;
// A stalled indexer request is dropped, so the next opening can ask again.
const REQUEST_TIMEOUT_MS = 15_000;

const POSITION_INCREASES_QUERY = gql`
  query NotificationsOfferPositionIncreases(
    $chainId: Int!
    $account: String!
    $since: Int!
    $limit: Int!
    $offset: Int!
  ) {
    positionChanges: PositionChange(
      where: {
        chainId: { _eq: $chainId }
        account: { _eq: $account }
        type: { _eq: increase }
        timestamp: { _gte: $since }
      }
      order_by: [{ timestamp: asc }, { id: asc }]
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
      const client = getEvmEnvioGraphClient(ARBITRUM);

      if (!client) {
        throw new Error("No Arbitrum indexer");
      }

      if (isInView) {
        lastRequestInViewAtRef.current = Date.now();
      }

      const orderKeys: string[] = [];

      for (let offset = 0; ; offset += PAGE_SIZE) {
        const { data } = await client.query<{ positionChanges: PositionIncrease[] }>({
          query: POSITION_INCREASES_QUERY,
          variables: {
            chainId: ARBITRUM,
            account,
            since: NOTIFICATIONS_OFFER_POSITIONS_SINCE,
            limit: PAGE_SIZE,
            offset,
          },
          fetchPolicy: "no-cache",
          context: {
            fetchOptions: { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
            // Apollo would answer from an identical request still in flight, sent before the newest opening.
            queryDeduplication: false,
          },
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

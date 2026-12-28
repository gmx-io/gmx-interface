import { GMSOL_STORE_ADDRESS } from "config/gmsol/program";
import { GMSOL_GRAPHQL_URL } from "config/indexers";
import { queryGmsolIndexer } from "domain/gmsol/indexer/queryGmsolIndexer";
import { HttpClient } from "sdk/utils/http/http";
import type { IHttp } from "sdk/utils/http/types";

export type GmsolPositionLifecycle = {
  positionKey: string;
  openingId: string;
  endId: string;
};

export type GmsolPositionHistoryAnchor =
  | { positionKey: string; eventId: string }
  | { positionKey: string; tradeId: bigint | undefined; updatedAtSlot: bigint | undefined };

type TradeEvent = { id: string; afterSizeInUsd: string; afterTradeId: string; afterUpdatedAtSlot: string };

export async function fetchGmsolPositionLifecycle(
  account: string,
  anchor: GmsolPositionHistoryAnchor,
  api: Pick<IHttp, "postJson"> = new HttpClient(GMSOL_GRAPHQL_URL)
): Promise<GmsolPositionLifecycle | undefined> {
  const scope = { owner: account, store: GMSOL_STORE_ADDRESS, position: anchor.positionKey };
  let anchorId: string;
  let endId: string;
  if ("eventId" in anchor) {
    const { end } = await queryGmsolIndexer<{ end: { id: string }[] }>(api, {
      query: `query SolanaPositionHistoryEnd($owner: String!, $store: String!, $position: String!, $anchor: String!) {
        end: tradeEvents(limit: 1, orderBy: id_DESC, where: {
          user_eq: $owner, store_eq: $store, position_eq: $position, id_gte: $anchor
        }) { id }
      }`,
      variables: { ...scope, anchor: anchor.eventId },
    });
    if (!end[0]) return;
    anchorId = anchor.eventId;
    endId = end[0].id;
  } else {
    if (anchor.tradeId === undefined || anchor.updatedAtSlot === undefined) return;
    const { matches } = await queryGmsolIndexer<{ matches: TradeEvent[] }>(api, {
      query: `query SolanaPositionHistoryAnchor(
          $owner: String!, $store: String!, $position: String!, $tradeId: String!, $slot: String!
        ) {
        matches: tradeEvents(limit: 1, orderBy: id_DESC, where: {
          user_eq: $owner, store_eq: $store, position_eq: $position,
          afterTradeId_eq: $tradeId, afterUpdatedAtSlot_eq: $slot
        }) { id afterSizeInUsd afterTradeId afterUpdatedAtSlot }
      }`,
      variables: { ...scope, tradeId: anchor.tradeId.toString(), slot: anchor.updatedAtSlot.toString() },
    });
    const event = matches[0];
    if (
      !event?.afterSizeInUsd ||
      BigInt(event.afterSizeInUsd) <= 0n ||
      event.afterTradeId !== anchor.tradeId.toString() ||
      event.afterUpdatedAtSlot !== anchor.updatedAtSlot.toString()
    )
      return;
    anchorId = event.id;
    endId = event.id;
  }

  const { opening, previousClose, close, nextOpening } = await queryGmsolIndexer<{
    opening: { id: string }[];
    previousClose: { id: string }[];
    close: { id: string }[];
    nextOpening: { id: string }[];
  }>(api, {
    query: `query SolanaPositionHistoryBounds($owner: String!, $store: String!, $position: String!, $anchor: String!, $end: String!) {
      opening: tradeEvents(limit: 1, orderBy: id_DESC, where: {
        user_eq: $owner, store_eq: $store, position_eq: $position, id_lte: $anchor,
        beforeSizeInUsd_eq: "0", afterSizeInUsd_not_eq: "0"
      }) { id }
      previousClose: tradeEvents(limit: 1, orderBy: id_DESC, where: {
        user_eq: $owner, store_eq: $store, position_eq: $position, id_lt: $anchor,
        beforeSizeInUsd_not_eq: "0", afterSizeInUsd_eq: "0"
      }) { id }
      nextOpening: tradeEvents(limit: 1, orderBy: id_ASC, where: {
        user_eq: $owner, store_eq: $store, position_eq: $position, id_gt: $anchor, id_lte: $end,
        beforeSizeInUsd_eq: "0", afterSizeInUsd_not_eq: "0"
      }) { id }
      close: tradeEvents(limit: 1, orderBy: id_ASC, where: {
        user_eq: $owner, store_eq: $store, position_eq: $position, id_gte: $anchor, id_lte: $end,
        beforeSizeInUsd_not_eq: "0", afterSizeInUsd_eq: "0"
      }) { id }
    }`,
    variables: { ...scope, anchor: anchorId, end: endId },
  });
  const openingId = opening[0]?.id;
  if (!openingId || (previousClose[0] && previousClose[0].id >= openingId)) return;
  if (nextOpening[0] && (!close[0] || nextOpening[0].id <= close[0].id)) return;
  return { positionKey: anchor.positionKey, openingId, endId: close[0]?.id ?? endId };
}

import { GMSOL_GT_DECIMALS } from "config/gmsol/program";
import { GMSOL_GRAPHQL_URL } from "config/indexers";
import { formatAmount } from "lib/numbers";
import { HttpClient } from "sdk/utils/http/http";
import type { IHttp } from "sdk/utils/http/types";

import { getGmsolTradeMintedGtAmounts } from "./getGmsolTradeMintedGtAmounts";

const MAX_RELATION_EVENT_COUNT = 500;

function formatMintedGtAmount(amount: bigint | undefined): string | undefined {
  if (amount === undefined) return undefined;
  if (amount === 0n) return "0.00";

  const formattedAmount = formatAmount(amount, GMSOL_GT_DECIMALS, 2, true);
  return Number(formattedAmount) < 0.01 ? "< 0.01" : formattedAmount;
}

type GtMintEvent = { id: string; kind: string; receiverDelta: string };
type InstructionRelation = { innerId: string; innerType: string; parentId: string; txHash: string };
type GraphQlResult<T> = { data?: T; errors?: { message: string }[] };

async function query<T>(api: Pick<IHttp, "postJson">, body: { query: string; variables: Record<string, unknown> }) {
  const result = await api.postJson<GraphQlResult<T>>("", body);
  if (result.errors?.length || !result.data) {
    throw new Error(result.errors?.map((error) => error.message).join("; ") || "Missing Solana GT mint history data");
  }
  return result.data;
}

export async function fetchGmsolTradeMintedGtAmounts({
  account,
  events,
  api = new HttpClient(GMSOL_GRAPHQL_URL),
}: {
  account: string;
  events: { id: string; timestamp: number }[];
  api?: Pick<IHttp, "postJson">;
}): Promise<Map<string, string | undefined>> {
  if (events.length === 0) return new Map();
  if (events.length >= MAX_RELATION_EVENT_COUNT) throw new Error("Trade history page exceeds the GT mint lookup limit");

  const timestamps = [...new Set(events.map(({ timestamp }) => new Date(timestamp * 1000).toISOString()))];
  const mintEventLimit = MAX_RELATION_EVENT_COUNT - events.length;
  const gtResult = await query<{ gtUpdateds?: GtMintEvent[] }>(api, {
    query: `query SolanaTradeHistoryGtMints($owner: String!, $timestamps: [DateTime!]!, $limit: Int!) {
      gtUpdateds(limit: $limit, where: { receiver_eq: $owner, kind_eq: "Mint", timestamp_in: $timestamps }) {
        id kind receiverDelta
      }
    }`,
    variables: { owner: account, timestamps, limit: mintEventLimit + 1 },
  });
  const gtUpdates = gtResult.gtUpdateds;
  if (!gtUpdates) throw new Error("Missing Solana GT mint updates");
  if (gtUpdates.length > mintEventLimit) throw new Error("Too many GT mint events in the current history page");

  const eventIds = [...events.map(({ id }) => id), ...gtUpdates.map(({ id }) => id)];
  const relationResult = await query<{ instructionRelations?: InstructionRelation[] }>(api, {
    query: `query SolanaTradeHistoryGtMintRelations($eventIds: [String!]!, $limit: Int!) {
      instructionRelations(limit: $limit, where: { innerId_in: $eventIds }) {
        innerId innerType parentId txHash
      }
    }`,
    variables: { eventIds, limit: eventIds.length },
  });
  const instructionRelations = relationResult.instructionRelations;
  if (!instructionRelations) throw new Error("Missing Solana GT mint instruction relations");

  const amounts = getGmsolTradeMintedGtAmounts(events, gtUpdates, instructionRelations);
  return new Map([...amounts].map(([eventId, amount]) => [eventId, formatMintedGtAmount(amount)]));
}

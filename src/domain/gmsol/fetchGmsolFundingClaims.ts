import { formatUnits, parseUnits } from "viem";

import { GMSOL_MARKETS } from "config/gmsol/markets";
import { GMSOL_STORE_ADDRESS } from "config/gmsol/program";
import { GMSOL_GRAPHQL_URL } from "config/indexers";
import { reportHandledRejection } from "lib/metrics/reportHandledRejection";
import { GMSOL_USD_DECIMALS } from "sdk/utils/gmsol/units";
import { HttpClient } from "sdk/utils/http/http";
import { USD_DECIMALS } from "sdk/utils/numbers";

type FundingEvent = {
  id: string;
  timestamp: string;
  marketToken: string;
  feesClaimableFundingFeeLongTokenAmount: string;
  feesClaimableFundingFeeShortTokenAmount: string;
  pricesLongMax: string;
  pricesShortMax: string;
};

export type GmsolFundingClaim = FundingEvent & { signature?: string };

// TransferOut::EXECUTED in the Store program.
const TRANSFER_OUT_EXECUTED = "255";

const historyMarketAddresses = GMSOL_MARKETS.map(({ marketTokenAddress }) => marketTokenAddress);
const reportSignatureError = reportHandledRejection("solana.claims.signatures");

const client = new HttpClient(GMSOL_GRAPHQL_URL);

async function query<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const result = await client.postJson<{ data?: T; errors?: { message: string }[] }>("", { query, variables });
  if (result.errors?.length || !result.data) {
    throw new Error(result.errors?.map(({ message }) => message).join("; ") || "Missing Solana funding claims");
  }
  return result.data;
}

type FundingClaimsQuery = {
  owner: string;
  limit: number;
  cursor?: string;
  from?: number;
  to?: number;
  markets?: string[];
};

async function fetchFundingEvents({ owner, limit, cursor, from, to, markets }: FundingClaimsQuery) {
  // Keep the amount alternatives inside AND so SQD also applies the wallet and cursor filters.
  const { tradeEvents } = await query<{ tradeEvents: FundingEvent[] }>(
    `query FundingClaims($owner: String!, $store: String!, $limit: Int!, $cursor: String,
                         $from: DateTime, $to: DateTime, $markets: [String!], $executed: String!) {
      tradeEvents(limit: $limit, orderBy: id_DESC, where: {
        AND: [
          {user_eq: $owner, store_eq: $store, id_lt: $cursor, marketToken_in: $markets,
           timestamp_gte: $from, timestamp_lte: $to, transferOutExecuted_eq: $executed}
          {OR: [{feesClaimableFundingFeeLongTokenAmount_gt: "0"}, {feesClaimableFundingFeeShortTokenAmount_gt: "0"}]}
        ]
      }) {
        id timestamp marketToken feesClaimableFundingFeeLongTokenAmount feesClaimableFundingFeeShortTokenAmount
        pricesLongMax pricesShortMax
      }
    }`,
    {
      owner,
      executed: TRANSFER_OUT_EXECUTED,
      store: GMSOL_STORE_ADDRESS,
      limit,
      cursor,
      from: from === undefined ? undefined : new Date(from * 1000).toISOString(),
      to: to === undefined ? undefined : new Date(to * 1000).toISOString(),
      markets: markets?.length ? markets : undefined,
    }
  );
  return tradeEvents;
}

export async function fetchGmsolFundingClaims(params: FundingClaimsQuery): Promise<GmsolFundingClaim[]> {
  const markets = params.markets?.length
    ? historyMarketAddresses.filter((address) => params.markets?.includes(address))
    : historyMarketAddresses;
  if (!markets.length) return [];

  const tradeEvents = await fetchFundingEvents({ ...params, markets });
  if (!tradeEvents.length) return [];

  // TradeEvent IDs identify instructions. Transaction signatures live on their instruction relations.
  const { instructionRelations } = await query<{ instructionRelations: { innerId: string; txHash: string }[] }>(
    `query FundingClaimSignatures($ids: [String!]!) {
      instructionRelations(where: {innerId_in: $ids, innerType_eq: "TradeEvent"}) { innerId txHash }
    }`,
    { ids: tradeEvents.map(({ id }) => id) }
  ).catch((error: unknown) => {
    reportSignatureError(error);
    return { instructionRelations: [] };
  });
  const signatures = new Map(instructionRelations.map(({ innerId, txHash }) => [innerId, txHash]));
  return tradeEvents.map((event) => ({ ...event, signature: signatures.get(event.id) }));
}

export async function fetchGmsolFundingClaimedUsd(owner: string) {
  const limit = 500;
  let cursor: string | undefined;
  let claimedUsd = 0n;

  do {
    const events = await fetchFundingEvents({ owner, limit, cursor });
    for (const event of events) {
      // GMTrade's summary uses the short-token leg and rounds each event to cents.
      const shortTokenUsd = BigInt(event.feesClaimableFundingFeeShortTokenAmount) * BigInt(event.pricesShortMax);
      const roundedUsd = Number(formatUnits(shortTokenUsd, GMSOL_USD_DECIMALS)).toFixed(2);
      claimedUsd += parseUnits(roundedUsd, USD_DECIMALS);
    }
    const nextCursor = events.length === limit ? events[events.length - 1].id : undefined;
    if (nextCursor && nextCursor === cursor) throw new Error("Solana funding claims cursor did not advance");
    cursor = nextCursor;
  } while (cursor);

  return claimedUsd;
}

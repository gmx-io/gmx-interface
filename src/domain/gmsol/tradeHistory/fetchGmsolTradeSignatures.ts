import { GMSOL_GRAPHQL_URL } from "config/indexers";
import { queryGmsolIndexer } from "domain/gmsol/indexer/queryGmsolIndexer";
import { HttpClient } from "sdk/utils/http/http";

export async function fetchGmsolTradeSignatures(ids: string[]): Promise<Partial<Record<string, string>>> {
  const { instructionRelations } = await queryGmsolIndexer<{
    instructionRelations: { innerId: string; txHash: string }[];
  }>(new HttpClient(GMSOL_GRAPHQL_URL), {
    query: `query SolanaTradeSignatures($ids: [String!]!, $limit: Int!) {
      instructionRelations(limit: $limit, where: {
        innerId_in: $ids, innerType_eq: "TradeEvent"
      }) { innerId txHash }
    }`,
    variables: { ids, limit: ids.length },
  });
  return Object.fromEntries(instructionRelations.map(({ innerId, txHash }) => [innerId, txHash]));
}

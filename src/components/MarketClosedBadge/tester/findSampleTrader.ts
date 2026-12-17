// Tester for the DES-103 design review: finds a trader with open orders (and positions) in the closed markets,
// from public market data, so no address is written into the code. Local only, never merged.
import { gql } from "@apollo/client";

import { getEvmEnvioGraphClient } from "lib/indexers/clients";

type Result = {
  orders: { account: string; marketAddress: string }[];
  positions: { account: string; market: string }[];
};

export async function findSampleTrader(chainId: number, closedMarkets: string[]): Promise<string | undefined> {
  const client = getEvmEnvioGraphClient(chainId);
  if (!client || closedMarkets.length === 0) return undefined;

  // Envio keeps market addresses checksummed, as the markets config does, so they match as given
  const { data } = await client.query<Result>({
    query: gql`
      query ClosedMarketsTesterTraders($chainId: Int!, $markets: [String!]) {
        orders: Order(
          where: { chainId: { _eq: $chainId }, marketAddress: { _in: $markets }, status: { _eq: "Created" } }
          order_by: { updatedAtBlock: desc }
          limit: 500
        ) {
          account
          marketAddress
        }
        positions: Position(
          where: {
            chainId: { _eq: $chainId }
            market: { _in: $markets }
            sizeInUsd: { _gt: "0" }
            isSnapshot: { _eq: false }
          }
          order_by: { sizeInUsd: desc }
          limit: 300
        ) {
          account
          market
        }
      }
    `,
    variables: { chainId, markets: closedMarkets },
    fetchPolicy: "no-cache",
  });

  // the orders table is what DES-103 checks, so open orders count most; positions break ties
  const score = new Map<string, { orders: number; positions: Set<string> }>();
  const entry = (account: string) => {
    const current = score.get(account) ?? { orders: 0, positions: new Set<string>() };
    score.set(account, current);
    return current;
  };
  for (const order of data?.orders ?? []) entry(order.account).orders += 1;
  for (const position of data?.positions ?? []) entry(position.account).positions.add(position.market);

  return [...score.entries()]
    .filter(([, s]) => s.orders > 0 || s.positions.size > 0)
    .sort(
      ([, a], [, b]) => Math.min(b.orders, 6) * 2 + b.positions.size - (Math.min(a.orders, 6) * 2 + a.positions.size)
    )[0]?.[0];
}

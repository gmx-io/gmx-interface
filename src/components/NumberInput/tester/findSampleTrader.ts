// Tester for the long numbers design review: finds a trader with an open USDC-margin position from public market data,
// so no address is written into the code. Local only, never merged.
import { gql } from "@apollo/client";

import { getEvmEnvioGraphClient } from "lib/indexers/clients";

type Result = {
  positions: { account: string }[];
};

export async function findSampleTrader(chainId: number, collateralTokenAddress: string): Promise<string | undefined> {
  const client = getEvmEnvioGraphClient(chainId);
  if (!client) return undefined;

  const { data } = await client.query<Result>({
    query: gql`
      query LongNumbersTesterTraders($where: Position_bool_exp!) {
        positions: Position(where: $where, order_by: { sizeInUsd: desc }, limit: 20) {
          account
        }
      }
    `,
    variables: {
      where: {
        chainId: { _eq: chainId },
        collateralToken: { _eq: collateralTokenAddress },
        sizeInUsd: { _gt: "0" },
        isSnapshot: { _eq: false },
      },
    },
    fetchPolicy: "no-cache",
  });

  return data?.positions?.[0]?.account;
}

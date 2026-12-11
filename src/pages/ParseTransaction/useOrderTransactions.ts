import { gql } from "@apollo/client";
import useSWR from "swr";

import { getEvmEnvioGraphClient } from "lib/indexers";

type OrderTransactionsQueryResult = {
  orders: {
    id: string;
    createdTxnHash: string;
    executedTxnHash: string | null;
    cancelledTxnHash: string | null;
  }[];
};

export type OrderTransactionsSummary = {
  orderKey: string;
  createdTxnHash?: string;
  executedTxnHash?: string;
  cancelledTxnHash?: string;
};

export type OrderTransactionsMap = Record<string, OrderTransactionsSummary>;

const ORDER_TRANSACTIONS_QUERY = gql`
  query OrderTransactions($chainId: Int!, $orderKeys: [String!]!) {
    orders: Order(where: { chainId: { _eq: $chainId }, id: { _in: $orderKeys } }, limit: 10) {
      id
      createdTxnHash
      executedTxnHash
      cancelledTxnHash
    }
  }
`;

export function useOrderTransactions(chainId: number, orderKeys: string[] | undefined) {
  const shouldFetch = Boolean(orderKeys && orderKeys.length > 0);

  const { data, error, isLoading } = useSWR(
    shouldFetch ? ([chainId, "orderTransactions", orderKeys] as const) : null,
    async ([chain, , keys]) => {
      const client = getEvmEnvioGraphClient(chain);
      if (!client) {
        return null;
      }

      const result = await client.query<OrderTransactionsQueryResult>({
        query: ORDER_TRANSACTIONS_QUERY,
        variables: { chainId: chain, orderKeys: keys },
        fetchPolicy: "no-cache",
      });

      const map = (result.data?.orders ?? []).reduce<OrderTransactionsMap>((acc, order) => {
        acc[order.id] = {
          orderKey: order.id,
          createdTxnHash: order.createdTxnHash,
          executedTxnHash: order.executedTxnHash ?? undefined,
          cancelledTxnHash: order.cancelledTxnHash ?? undefined,
        };
        return acc;
      }, {});

      return map;
    }
  );

  return {
    orderTransactionsMap: data ?? {},
    isLoading,
    error,
  };
}

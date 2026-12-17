import { ApolloClient, InMemoryCache } from "@apollo/client";

import { getIndexerUrl } from "config/indexers";

export function createClient(chainId: number) {
  const url = getIndexerUrl(chainId);
  return new ApolloClient({
    uri: url,
    cache: new InMemoryCache(),
  });
}

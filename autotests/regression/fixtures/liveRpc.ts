import { createPublicClient, http } from "viem";

import { arbitrum, avalanche } from "viem/chains";

export async function readLiveBlock(chain: typeof arbitrum | typeof avalanche) {
  const getBlock = async (url: string) => {
    const rpc = createPublicClient({ chain, transport: http(url, { retryCount: 0, timeout: 5_000 }) });
    return { rpc, url, blockNumber: await rpc.getBlockNumber() };
  };
  const primary = getBlock(chain.rpcUrls.default.http[0]);
  // The Arbitrum backup cannot serve the pinned block after the page loads.
  return chain.id === avalanche.id
    ? primary.catch(() => getBlock("https://avalanche-c-chain-rpc.publicnode.com"))
    : primary;
}

export function liveReadTransport(url: string) {
  return http(url, {
    retryCount: 1,
    retryDelay: 500,
    timeout: 5_000,
    fetchFn: async (...args) => {
      const response = await fetch(...args);
      // Keep viem's transient-error handling, but bound the retry to the test's time budget.
      if (response.ok || !response.headers.has("Retry-After")) return response;
      const headers = new Headers(response.headers);
      headers.delete("Retry-After");
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
    },
  });
}

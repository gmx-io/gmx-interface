import type * as GmsolSdk from "@gmsol-labs/gmsol-sdk";

import { GMSOL_MARKETS } from "config/gmsol/markets";
import type { TokensData } from "sdk/utils/tokens/types";

import type { GmsolGlvAccount } from "./fetchGlvAccounts";
import type { fetchGmsolPoolAccounts } from "./fetchPoolAccounts";
import { getGmsolPoolPrices } from "./marketTokenPricing";

export type GmsolPoolSimulatorInput = {
  sdk: typeof GmsolSdk;
  pools: Awaited<ReturnType<typeof fetchGmsolPoolAccounts>>;
  tokensData: TokensData;
  glvs?: GmsolGlvAccount[];
  marketAddresses?: string[];
  virtualInventories?: Record<string, string>;
};

// A simulator mutates its balances during previews. Each quote owns a fresh instance
// and must free it; sharing a simulator between quotes would accumulate prior actions.
export function createGmsolPoolSimulator({
  sdk,
  pools,
  tokensData,
  glvs = [],
  marketAddresses = [],
  virtualInventories = {},
}: GmsolPoolSimulatorInput) {
  const graph = new sdk.MarketGraph({ swap_estimation_params: { value: 0n, base_cost: 0n }, max_steps: 1 });
  let simulator: GmsolSdk.Simulator | undefined;
  try {
    const required = new Set([
      ...marketAddresses,
      ...glvs.flatMap((glv) => glv.markets.map((market) => market.address)),
    ]);
    for (const address of required) {
      const market = GMSOL_MARKETS.find((market) => market.marketTokenAddress === address);
      if (!market || !pools.marketAccounts[address] || !pools.mints[address]) {
        throw new Error(`Solana GLV constituent is unavailable: ${address}`);
      }
      const prices = getGmsolPoolPrices(market, tokensData);
      // Updating a token that has not been inserted into the graph is ignored by the SDK.
      graph.insert_market_from_base64_with_options(pools.marketAccounts[address], pools.mints[address].supply, false);
      graph.update_token_price(market.indexTokenAddress, prices.index_token);
      graph.update_token_price(market.longTokenAddress, prices.long_token);
      graph.update_token_price(market.shortTokenAddress, prices.short_token);
    }
    for (const [address, data] of Object.entries(virtualInventories)) {
      graph.insert_vi_from_base64(address, data, false);
    }
    simulator = graph.to_simulator();
    for (const glv of glvs) {
      const account = sdk.Glv.decode_from_base64_with_options(glv.data);
      try {
        const model = account.to_model(glv.supply);
        try {
          simulator.insert_glv(model);
        } finally {
          model.free();
        }
      } finally {
        account.free();
      }
    }
    return simulator;
  } catch (error) {
    simulator?.free();
    throw error;
  } finally {
    graph.free();
  }
}

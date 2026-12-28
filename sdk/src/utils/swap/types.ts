import { ExternalSwapQuote, SwapPaths, SwapPathStats } from "utils/trade/types";

import type { MarketsGraph } from "./buildMarketsAdjacencyGraph";

type BaseSwapStrategy = {
  amountIn: bigint;
  amountOut: bigint;
  usdIn: bigint;
  usdOut: bigint;
  priceIn: bigint;
  priceOut: bigint;
  feesUsd: bigint;
};

export type NoSwapStrategy = BaseSwapStrategy & {
  type: "noSwap";
  externalSwapQuote: undefined;
  swapPathStats: undefined;
};

export type ExternalSwapStrategy = BaseSwapStrategy & {
  type: "externalSwap";
  externalSwapQuote: ExternalSwapQuote;
  swapPathStats: undefined;
};

export type InternalSwapStrategy = BaseSwapStrategy & {
  type: "internalSwap";
  swapPathStats: SwapPathStats;
  externalSwapQuote: undefined;
};

export type SwapStrategyForIncreaseOrders = NoSwapStrategy | ExternalSwapStrategy | InternalSwapStrategy;

export type SwapStrategyForSwapOrders = NoSwapStrategy | ExternalSwapStrategy | InternalSwapStrategy;

/**
 * Swap routing built from data instead of the prebuilt per-chain tables.
 * Networks whose markets are not in the SDK configs (gmsol) pass it to `createFindSwapPath`.
 */
export type SwapRouting = {
  graph: MarketsGraph;
  tokenSwapPaths: SwapPaths;
  wrappedNativeTokenAddress: string;
};

import { GMSOL_MAX_SWAP_PATH_LENGTH } from "config/gmsol/markets";
import { getGmsolWrappedToken } from "config/gmsol/tokenLookup";
import { isMarketInfo } from "domain/synthetics/markets/utils";
import type { MarketsInfoData } from "sdk/utils/markets/types";
import { buildMarketsAdjacencyGraph } from "sdk/utils/swap/buildMarketsAdjacencyGraph";
import { findSwapPathsBetweenTokens } from "sdk/utils/swap/findSwapPathsBetweenTokens";
import type { SwapRouting } from "sdk/utils/swap/types";

/** Swap routing from the live Solana markets; the SDK has no prebuilt routes for this network. */
export function buildGmsolSwapRouting(marketsInfoData: MarketsInfoData | undefined): SwapRouting {
  const markets = Object.fromEntries(
    Object.values(marketsInfoData ?? {})
      .filter((marketInfo) => isMarketInfo(marketInfo) && !marketInfo.isDisabled)
      .map((marketInfo) => [
        marketInfo.marketTokenAddress,
        {
          marketTokenAddress: marketInfo.marketTokenAddress,
          indexTokenAddress: marketInfo.indexToken.address,
          longTokenAddress: marketInfo.longToken.address,
          shortTokenAddress: marketInfo.shortToken.address,
        },
      ])
  );

  const graph = buildMarketsAdjacencyGraph(markets);

  return {
    graph,
    tokenSwapPaths: findSwapPathsBetweenTokens(graph, GMSOL_MAX_SWAP_PATH_LENGTH),
    wrappedNativeTokenAddress: getGmsolWrappedToken().address,
  };
}

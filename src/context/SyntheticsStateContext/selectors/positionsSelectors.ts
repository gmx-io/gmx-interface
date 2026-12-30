import { createSelector } from "../utils";
import { selectPositionsInfoData } from "./globalSelectors";
import {
  selectTradeboxAvailableTokensOptions,
  selectTradeboxMarketAddress,
  selectTradeboxMarketInfo,
  selectTradeboxMarketsSortMap,
  selectTradeboxSelectedPositionKey,
  selectTradeboxTradeFlags,
} from "./tradeboxSelectors";

export const selectPositionsInfoDataSortedByMarket = createSelector((q) => {
  const positionsInfoData = q(selectPositionsInfoData);
  const marketsSortMap = q(selectTradeboxMarketsSortMap);

  const positions = Object.values(positionsInfoData || {});
  const sortedPositions = [...positions].sort((a, b) => {
    const aMarketIdx = marketsSortMap[a.market.indexTokenAddress];
    const bMarketIdx = marketsSortMap[b.market.indexTokenAddress];

    if (aMarketIdx === bMarketIdx) {
      return b.sizeInUsd - a.sizeInUsd > 0n ? 1 : -1;
    }

    return aMarketIdx - bMarketIdx;
  });
  return sortedPositions;
});

export const selectCurrentPositionKey = createSelector((q) => {
  const { isSwap, isLong } = q(selectTradeboxTradeFlags);
  const marketAddress = q(selectTradeboxMarketAddress);
  const indexTokenAddress = q(selectTradeboxMarketInfo)?.indexTokenAddress;
  const selectedPositionKey = q(selectTradeboxSelectedPositionKey);
  const { sortedAllMarkets } = q(selectTradeboxAvailableTokensOptions);

  if (isSwap || !marketAddress) return undefined;

  const positions = q(selectPositionsInfoDataSortedByMarket).filter((position) => position.isLong === isLong);
  const isPoolAvailable = (poolAddress: string) =>
    sortedAllMarkets.some((market) => market.marketTokenAddress === poolAddress);

  const currentPosition =
    positions.find((position) => position.key === selectedPositionKey) ??
    positions.find((position) => position.marketAddress === marketAddress) ??
    positions.find(
      ({ market }) => market.indexTokenAddress === indexTokenAddress && !isPoolAvailable(market.marketTokenAddress)
    );

  return currentPosition?.key;
});

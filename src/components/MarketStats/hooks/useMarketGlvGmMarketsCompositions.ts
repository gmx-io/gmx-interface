import { useMemo } from "react";

import { selectPoolsDetailsDepositableGlvGmMarketAddressesKey } from "context/PoolsDetailsContext/selectors";
import {
  selectGlvAndMarketsInfoData,
  selectMarketsInfoData,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { useMarketTokensData } from "domain/synthetics/markets";
import { getMaxUsdCapUsdInGmGlvMarket, isGlvInfo } from "domain/synthetics/markets/glv";
import { convertToUsd } from "domain/synthetics/tokens";
import { useChainId } from "lib/chains";
import { bigintToNumber } from "lib/numbers";

export const useGlvGmMarketsWithComposition = (isDeposit: boolean, glvAddress?: string) => {
  const { chainId, srcChainId } = useChainId();
  const { marketTokensData } = useMarketTokensData(chainId, srcChainId, {
    isDeposit,
  });

  const allMarkets = useSelector(selectGlvAndMarketsInfoData);
  const marketsInfoData = useSelector(selectMarketsInfoData);

  return useMemo(() => {
    if (!glvAddress) {
      return [];
    }

    const glv = allMarkets[glvAddress];

    if (!glv || !isGlvInfo(glv)) {
      return [];
    }

    const sum = glv.markets.reduce((acc, market) => {
      const token = marketTokensData?.[market.address];
      if (!token) {
        return acc;
      }

      return acc + (convertToUsd(market.gmBalance, token.decimals, token.prices.maxPrice) ?? 0n);
    }, 0n);

    const rows = glv.markets
      .map((glvMarket) => {
        const market = marketsInfoData?.[glvMarket.address];

        if (!market) {
          return null;
        }

        const token = marketTokensData?.[market?.marketTokenAddress];
        if (!token) {
          return null;
        }

        const balanceUsd = convertToUsd(glvMarket.gmBalance, token.decimals, token.prices.maxPrice) ?? 0n;

        return {
          amount: glvMarket.gmBalance,
          glvMarket: glvMarket,
          market,
          token: token,
          tvl: [balanceUsd, getMaxUsdCapUsdInGmGlvMarket({ market: glvMarket, gmToken: token })] as const,
          composition: sum === 0n ? 0 : (bigintToNumber(balanceUsd, 30) * 100) / bigintToNumber(sum, 30),
        };
      })
      .filter(Boolean as unknown as FilterOutFalsy);

    return rows.sort((a, b) => {
      return b.composition - a.composition;
    });
  }, [allMarkets, glvAddress, marketTokensData, marketsInfoData]);
};

export const useDepositableGlvGmMarketAddresses = (): Set<string> | undefined => {
  const key = useSelector(selectPoolsDetailsDepositableGlvGmMarketAddressesKey);

  return useMemo(() => {
    if (key === undefined) {
      return undefined;
    }

    return new Set(key.length > 0 ? key.split(",") : []);
  }, [key]);
};

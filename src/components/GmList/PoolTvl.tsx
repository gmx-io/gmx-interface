import Skeleton from "react-loading-skeleton";

import { convertToUsd } from "domain/synthetics/tokens";
import type { ProgressiveTokenData } from "domain/tokens";

import { AmountWithUsdHuman } from "components/AmountWithUsd/AmountWithUsd";

export function PoolTvl({ token, multiline = false }: { token: ProgressiveTokenData; multiline?: boolean }) {
  const usd = convertToUsd(token.totalSupply, token.decimals, token.prices?.minPrice);
  if (multiline && usd === undefined)
    return <Skeleton width={60} count={1} baseColor="#B4BBFF1A" highlightColor="#B4BBFF1A" />;
  return (
    <AmountWithUsdHuman
      amount={token.totalSupply}
      decimals={token.decimals}
      symbol={token.symbol}
      usd={usd}
      usdOnTop
      multiline={multiline}
    />
  );
}

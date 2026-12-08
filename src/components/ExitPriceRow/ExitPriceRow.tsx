import { Trans, t } from "@lingui/macro";

import { DOCS_LINKS } from "config/links";
import { expandDecimals } from "lib/numbers";
import { bigMath } from "sdk/utils/bigmath";
import { TradeFees } from "sdk/utils/trade/types";

import { UsdPriceValue } from "components/NumericValue/UsdPriceValue";
import StandardTooltip from "components/Tooltip/StandardTooltip";
import { TooltipContent, TooltipReadMore, TooltipText } from "components/Tooltip/TooltipBlocks";

import { SyntheticsInfoRow } from "../SyntheticsInfoRow";

export function ExitPriceRow({
  price,
  isLong,
  fees,
  sizeDeltaInTokens,
  indexTokenDecimals,
  visualMultiplier,
}: {
  price: bigint | undefined;
  isLong: boolean;
  fees: TradeFees | undefined;
  sizeDeltaInTokens: bigint | undefined;
  indexTokenDecimals: number | undefined;
  visualMultiplier: number | undefined;
}) {
  const netPriceImpactUsd = fees?.positionNetPriceImpact?.deltaUsd ?? 0n;
  // the close pays the net impact in USD, so the price per closed token moves by impact / tokens
  const priceDelta =
    sizeDeltaInTokens !== undefined && sizeDeltaInTokens > 0n && indexTokenDecimals !== undefined
      ? bigMath.mulDiv(netPriceImpactUsd, expandDecimals(1, indexTokenDecimals), sizeDeltaInTokens)
      : 0n;
  const exitPrice = price !== undefined ? (isLong ? price + priceDelta : price - priceDelta) : undefined;

  return (
    <SyntheticsInfoRow
      label={
        <StandardTooltip
          handle={t`Exit price`}
          content={
            <TooltipContent>
              <TooltipText>
                <Trans>Price you'll receive when closing, adjusted for capped price impact.</Trans>
              </TooltipText>
              <TooltipReadMore href={DOCS_LINKS.priceImpact} />
            </TooltipContent>
          }
        />
      }
      value={exitPrice !== undefined ? <UsdPriceValue price={exitPrice} visualMultiplier={visualMultiplier} /> : "-"}
    />
  );
}

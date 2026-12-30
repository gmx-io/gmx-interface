import { t, Trans } from "@lingui/macro";

import { useTradeboxSolanaGtReward } from "domain/gtPoints";
import type { TradeFees, TradeFeesType } from "domain/synthetics/trade";
import { bigMath } from "sdk/utils/bigmath";
import type { MarketInfo } from "sdk/utils/markets/types";

import { formatGt, formatGtPrice } from "components/GtPoints/gtPointsFormat";
import { SyntheticsInfoRow } from "components/SyntheticsInfoRow";
import StandardTooltip from "components/Tooltip/StandardTooltip";
import { TooltipContent, TooltipRow, TooltipRows, TooltipText } from "components/Tooltip/TooltipBlocks";

type Props = {
  fees: TradeFees | undefined;
  feesType: TradeFeesType | null;
  tradeMath: MarketInfo["tradeMath"];
  marketTokenAddress: string | undefined;
};

export function SolanaGtRewardRow({ fees, feesType, tradeMath, marketTokenAddress }: Props) {
  const isEligible = tradeMath === "gmsol" && feesType !== null && feesType !== "swap";
  const rawDeltaUsd = fees?.positionFee?.deltaUsd;
  const rawDiscountUsd = fees?.feeDiscountUsd;
  const netOrderFeeUsd30 =
    isEligible && rawDeltaUsd !== undefined && rawDeltaUsd !== 0n
      ? bigMath.max(0n, bigMath.abs(rawDeltaUsd) - bigMath.abs(rawDiscountUsd ?? 0n))
      : undefined;

  const { rewardGt, mintingPriceUsd, gtDecimals } = useTradeboxSolanaGtReward({
    enabled: isEligible,
    marketTokenAddress,
    netOrderFeeUsd30,
  });

  if (!isEligible || rewardGt === undefined) {
    return null;
  }

  const formattedReward = formatGt(rewardGt, { signed: true, tokenDecimals: gtDecimals });

  return (
    <SyntheticsInfoRow
      label={
        <StandardTooltip
          handle={<Trans>Est. GT reward</Trans>}
          content={
            <TooltipContent>
              {mintingPriceUsd !== undefined ? (
                <TooltipRows>
                  <TooltipRow label={t`Current minting price`} value={formatGtPrice(mintingPriceUsd)} />
                </TooltipRows>
              ) : null}
              <TooltipText>
                <Trans>
                  Estimated GT minted when this order executes, based on the position fee and current GT minting price.
                </Trans>
              </TooltipText>
            </TooltipContent>
          }
        />
      }
      value={
        <span className={rewardGt > 0n ? "text-green-500 numbers" : "numbers"}>
          {formattedReward}
        </span>
      }
    />
  );
}

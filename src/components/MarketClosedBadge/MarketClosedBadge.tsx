import { Trans, t } from "@lingui/macro";
import cx from "classnames";

import StandardTooltip from "components/Tooltip/StandardTooltip";
import { TooltipContent, TooltipRow, TooltipText, TooltipTitle } from "components/Tooltip/TooltipBlocks";

type Props = {
  poolName?: string;
  poolType?: "GM" | "GLV";
  label?: "closed" | "marketClosed";
  className?: string;
};

export function MarketClosedBadge({ poolName, poolType, label = "closed", className }: Props) {
  return (
    <StandardTooltip
      className={cx("shrink-0", className)}
      handleClassName="whitespace-nowrap rounded-full bg-yellow-300/20 px-6 py-[1.5px] text-12 font-medium leading-[1.25] text-yellow-text"
      contentClassName="gap-4"
      variant="iconStroke"
      iconClassName="!size-12"
      shouldStopPropagation="touch"
      shouldPreventDefault={false}
      content={
        <TooltipContent>
          <TooltipTitle>
            <Trans>Market closed</Trans>
          </TooltipTitle>
          {poolType === "GLV" ? (
            <TooltipText>
              <Trans>GLV buys and sells are unavailable while any market in this GLV is closed.</Trans>
            </TooltipText>
          ) : poolType === "GM" ? (
            <TooltipText>
              <Trans>Buys, sells and shifts through this pool are unavailable until the market reopens.</Trans>
            </TooltipText>
          ) : (
            <>
              <TooltipText>
                <Trans>
                  Limit, Stop Market and TP/SL orders can still be created, but execute only after the market reopens.
                </Trans>
              </TooltipText>
              <TooltipText>
                <Trans>Market orders, TWAP, Close, withdrawals and "Now" deposits are unavailable until then.</Trans>
              </TooltipText>
            </>
          )}
          {poolName && <TooltipRow label={t`Pool`} value={poolName} />}
        </TooltipContent>
      }
    >
      <span>
        {label === "marketClosed" ? <Trans>Market closed</Trans> : <Trans context="Market state">Closed</Trans>}
      </span>
    </StandardTooltip>
  );
}

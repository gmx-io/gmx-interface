import { t, Trans } from "@lingui/macro";

import { formatAmount } from "lib/numbers";

import { GtMetric, ProgressLine } from "../GtMetric";
import { formatGtPrice } from "../gtPointsFormat";
import { GT_CYCLE_SIZE, GT_DECIMALS, type GtPointsGlobalData } from "../gtPointsTypes";

export function GlobalStats({ global, isLoading }: { global: GtPointsGlobalData | undefined; isLoading: boolean }) {
  const isUnavailable = !isLoading && !global;
  const cycleSize = global?.cycleSize && global.cycleSize > 0n ? global.cycleSize : GT_CYCLE_SIZE;
  const gtDecimals = global?.gtDecimals ?? GT_DECIMALS;
  const percent = global ? Number((global.cycleMinted * 10_000n) / cycleSize) / 100 : 0;

  return (
    <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)] gap-x-32 gap-y-20 rounded-8 bg-slate-900 p-20 max-lg:grid-cols-2 max-md:grid-cols-1">
      <div className="flex min-w-0 flex-col gap-8 max-lg:col-span-2 max-md:col-span-1">
        <GtMetric
          label={global ? <Trans>Cycle {global.cycle}</Trans> : <Trans>Current cycle</Trans>}
          tooltip={t`GT is minted in cycles of 210,000 GT. Each new cycle raises the minting price by 2.1%.`}
          isLoading={isLoading}
          value={
            global ? (
              <span>
                {formatAmount(global.cycleMinted, gtDecimals, 0, true)}
                <span className="text-typography-secondary">
                  {" "}
                  / {formatAmount(cycleSize, gtDecimals, 0, true)} GT
                </span>
              </span>
            ) : (
              "N/A"
            )
          }
        />
        {global ? (
          <div className="flex items-center gap-12">
            <ProgressLine percent={percent} />
            <span className="text-body-small shrink-0 font-medium text-typography-secondary numbers">
              {percent.toFixed(0)}%
            </span>
          </div>
        ) : null}
      </div>

      <GtMetric
        label={<Trans>Current minting price</Trans>}
        tooltip={t`Price of newly minted GT in this cycle. It is also the highest possible buyback price.`}
        isLoading={isLoading}
        value={global ? formatGtPrice(global.mintingPriceUsd) : isUnavailable ? "N/A" : null}
      />

      <GtMetric
        label={<Trans>Total GT minted</Trans>}
        tooltip={t`All GT minted since launch`}
        isLoading={isLoading}
        value={global ? `${formatAmount(global.totalMinted, gtDecimals, 0, true)} GT` : isUnavailable ? "N/A" : null}
      />
    </div>
  );
}

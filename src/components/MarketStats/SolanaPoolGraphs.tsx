import { t, Trans } from "@lingui/macro";

import { usePoolsData } from "context/PoolsDetailsContext/PoolsDataContext";
import {
  selectPoolsDetailsGlvOrMarketAddress,
  selectPoolsDetailsGlvOrMarketInfo,
} from "context/PoolsDetailsContext/selectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { useSolanaGlvPriceSnapshots } from "domain/solana/useSolanaGlvPriceSnapshots";
import { isGlvInfo } from "domain/synthetics/markets/glv";
import { POOLS_TIME_RANGE_OPTIONS, convertPoolsTimeRangeToPeriod } from "domain/synthetics/markets/usePoolsTimeRange";
import { formatUsd } from "lib/numbers";
import { EMPTY_ARRAY } from "lib/objects";

import { AlertInfo } from "components/AlertInfo/AlertInfo";
import { PoolsTabs } from "components/PoolsTabs/PoolsTabs";

import { GraphChart } from "./MarketGraphs";

export function SolanaPoolGraphs() {
  const address = useSelector(selectPoolsDetailsGlvOrMarketAddress);
  const currentPool = useSelector(selectPoolsDetailsGlvOrMarketInfo);
  const { timeRange, setTimeRange, detailsDisplaySnapshot } = usePoolsData();
  const pool = currentPool ?? (address ? detailsDisplaySnapshot?.glvData[address] : undefined);
  const glv = isGlvInfo(pool) ? pool : undefined;
  const period = convertPoolsTimeRangeToPeriod(timeRange);
  const { data, error, isLoading } = useSolanaGlvPriceSnapshots(
    glv?.glvTokenAddress,
    period.periodStart,
    period.periodEnd
  );
  return (
    <div className="flex flex-col gap-16 rounded-8 bg-slate-900 p-20">
      {glv && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-16">
            <div>
              <div className="text-typography-secondary">
                <Trans>Current price</Trans>
              </div>
              <span className="text-24 numbers">{formatUsd(glv.glvToken.prices.minPrice)}</span>
            </div>
            <PoolsTabs
              tabs={POOLS_TIME_RANGE_OPTIONS.map((value) => ({ value, label: value === "total" ? t`Total` : value }))}
              selected={timeRange}
              setSelected={setTimeRange}
            />
          </div>
          {error ? (
            <AlertInfo type="warning">
              <Trans>Price history is unavailable. Please try again.</Trans>
            </AlertInfo>
          ) : isLoading ? (
            <div className="py-32 text-center">
              <Trans>Loading...</Trans>
            </div>
          ) : !data?.length ? (
            <div className="py-32 text-center text-typography-secondary">
              <Trans>No price history in this period.</Trans>
            </div>
          ) : (
            <GraphChart
              performanceSnapshots={EMPTY_ARRAY}
              aprSnapshots={EMPTY_ARRAY}
              priceSnapshots={data}
              marketGraphType="price"
              isChartHidden={false}
            />
          )}
        </>
      )}
      <div className="text-typography-secondary">
        <Trans>Additional historical pool metrics are unavailable.</Trans>
      </div>
    </div>
  );
}

import { t, Trans } from "@lingui/macro";
import cx from "classnames";

import { EvmPoolsDataProvider } from "context/PoolsDetailsContext/EvmPoolsDataProvider";
import { usePoolsData } from "context/PoolsDetailsContext/PoolsDataContext";
import { usePerformanceAnnualized } from "domain/synthetics/markets/usePerformanceAnnualized";
import { usePerformanceSnapshots } from "domain/synthetics/markets/usePerformanceSnapshots";
import { usePoolsTimeRange } from "domain/synthetics/markets/usePoolsTimeRange";
import useV2Stats from "domain/synthetics/stats/useV2Stats";
import { useChainId } from "lib/chains";

import { AlertInfo } from "components/AlertInfo/AlertInfo";
import AppPageLayout from "components/AppPageLayout/AppPageLayout";
import { ChainContentHeader } from "components/ChainContentHeader/ChainContentHeader";
import ErrorBoundary from "components/Errors/ErrorBoundary";
import { GlvList } from "components/GmList/GlvList";
import { GmList } from "components/GmList/GmList";
import { UsdValue } from "components/NumericValue/UsdValue";

import PoolsTimeRangeFilter from "./PoolsTimeRangeFilter";
import { usePoolsIsMobilePage } from "./usePoolsIsMobilePage";

export default function Pools() {
  const { chainId } = useChainId();
  const { totalGMLiquidity } = useV2Stats(chainId);
  const timeRangeState = usePoolsTimeRange();
  const { timeRange } = timeRangeState;
  const performance = usePerformanceAnnualized({ chainId, period: timeRange });
  const snapshots = usePerformanceSnapshots({ chainId, period: timeRange });
  return (
    <EvmPoolsDataProvider {...timeRangeState} tvl={totalGMLiquidity} performance={performance} snapshots={snapshots}>
      <PoolsContent />
    </EvmPoolsDataProvider>
  );
}

export function PoolsContent() {
  const { timeRange, setTimeRange } = usePoolsData();

  const data = usePoolsData();

  const {
    marketsTokensApyData,
    marketsTokensIncentiveAprData,
    glvTokensIncentiveAprData,
    marketsTokensLidoAprData,
    glvApyInfoData,
    isLoading: apyLoading,
  } = data.apy;

  const { performance, isLoading: performanceLoading } = data.performance;
  const { performanceSnapshots } = data.snapshots;

  const isMobile = usePoolsIsMobilePage();

  return (
    <AppPageLayout title={t`Pools`} header={<ChainContentHeader />}>
      {data.error && (
        <AlertInfo type="warning">
          <Trans>Pool data is unavailable. Please try again.</Trans>
        </AlertInfo>
      )}
      <div
        className={cx("mb-24 grid w-full flex-col", {
          "grid-cols-1": isMobile,
          "grid-cols-2": !isMobile,
        })}
      >
        <PoolsTvl />

        <div
          className={cx("flex-end flex", {
            "ml-0 mt-28": isMobile,
            "ml-auto mt-auto": !isMobile,
          })}
        >
          <PoolsTimeRangeFilter timeRange={timeRange} setTimeRange={setTimeRange} options={data.timeRangeOptions} />
        </div>
      </div>

      <div className="flex grow flex-col gap-16 lg:overflow-hidden">
        <ErrorBoundary id="Pools-GlvList" variant="block" wrapperClassName="rounded-t-8">
          <GlvList
            marketsTokensApyData={marketsTokensApyData}
            marketsTokensIncentiveAprData={marketsTokensIncentiveAprData}
            glvTokensIncentiveAprData={glvTokensIncentiveAprData}
            marketsTokensLidoAprData={marketsTokensLidoAprData}
            glvTokensApyData={glvApyInfoData}
            apyLoading={apyLoading}
            performance={performance}
            performanceLoading={performanceLoading}
            performanceSnapshots={performanceSnapshots}
          />
        </ErrorBoundary>

        <ErrorBoundary id="Pools-GmList" variant="block" wrapperClassName="rounded-t-8">
          <GmList
            glvTokensApyData={glvApyInfoData}
            glvTokensIncentiveAprData={glvTokensIncentiveAprData}
            marketsTokensApyData={marketsTokensApyData}
            marketsTokensIncentiveAprData={marketsTokensIncentiveAprData}
            marketsTokensLidoAprData={marketsTokensLidoAprData}
            apyLoading={apyLoading}
            performance={performance}
            performanceLoading={performanceLoading}
            performanceSnapshots={performanceSnapshots}
          />
        </ErrorBoundary>
      </div>
    </AppPageLayout>
  );
}

function PoolsTvl() {
  const { tvl } = usePoolsData();

  return (
    <div className="flex flex-col gap-8">
      <UsdValue usd={tvl} displayDecimals={0} className="text-h1 normal-nums" />
      <span className="text-body-medium font-medium text-typography-secondary">
        <Trans>TVL in vaults and pools</Trans>
      </span>
    </div>
  );
}

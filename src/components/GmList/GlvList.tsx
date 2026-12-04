import { Trans, t } from "@lingui/macro";
import { useMemo } from "react";

import { ARBITRUM } from "config/chains";
import { ARBITRUM_USDG_GLV_ADDRESS } from "config/usdgPools";
import { selectMultichainMarketTokenBalances } from "context/PoolsDetailsContext/selectors/selectMultichainMarketTokenBalances";
import {
  selectChainId,
  selectGlvInfo,
  selectGlvInfoLoading,
  selectProgressiveDepositMarketTokensData,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { useMegaethPointsActive } from "domain/synthetics/common/useMegaethPointsActive";
import PoolsCard from "pages/Pools/PoolsCard";
import { usePoolsIsMobilePage } from "pages/Pools/usePoolsIsMobilePage";

import Loader from "components/Loader/Loader";
import { GMListSkeleton } from "components/Skeleton/Skeleton";
import { TableTh, TableTheadTr } from "components/Table/Table";
import { TableScrollFadeContainer } from "components/TableScrollFade/TableScrollFade";
import StandardTooltip from "components/Tooltip/StandardTooltip";

import sparkleIcon from "img/sparkle.svg";

import { FeeApyLabel } from "./FeeApyLabel";
import type { Props } from "./GmList";
import { GmListItem } from "./GmListItem";
import { PerformanceLabel } from "./PerformanceLabel";
import { sortGmTokensDefault } from "./sortGmTokensDefault";
import { UnavailablePoolHoldings } from "./UnavailablePoolHoldings";

export function GlvList({
  marketsTokensApyData,
  glvTokensApyData,
  marketsTokensIncentiveAprData,
  glvTokensIncentiveAprData,
  marketsTokensLidoAprData,
  apyLoading,
  performance,
  performanceLoading,
  performanceSnapshots,
}: Props) {
  const chainId = useSelector(selectChainId);
  const glvsInfo = useSelector(selectGlvInfo);
  const glvsLoading = useSelector(selectGlvInfoLoading);
  const progressiveMarketTokensData = useSelector(selectProgressiveDepositMarketTokensData);
  const multichainMarketTokensBalances = useSelector(selectMultichainMarketTokenBalances);

  const isLoading = !glvsInfo || !progressiveMarketTokensData || glvsLoading;

  const sortedGlvTokens = useMemo(() => {
    if (!glvsInfo || !progressiveMarketTokensData) {
      return [];
    }

    return sortGmTokensDefault({
      marketsInfoData: glvsInfo,
      marketTokensData: progressiveMarketTokensData,
      multichainMarketTokensBalances,
      pinnedAddresses: chainId === ARBITRUM ? [ARBITRUM_USDG_GLV_ADDRESS] : [],
    });
  }, [chainId, glvsInfo, progressiveMarketTokensData, multichainMarketTokensBalances]);

  const rows =
    sortedGlvTokens.length > 0 &&
    sortedGlvTokens.map((token) => (
      <GmListItem
        key={token.address}
        token={token}
        marketsTokensApyData={marketsTokensApyData}
        glvTokensIncentiveAprData={glvTokensIncentiveAprData}
        marketsTokensIncentiveAprData={marketsTokensIncentiveAprData}
        marketsTokensLidoAprData={marketsTokensLidoAprData}
        glvTokensApyData={glvTokensApyData}
        apyLoading={apyLoading}
        isFavorite={undefined}
        onFavoriteClick={undefined}
        performance={performance}
        performanceLoading={performanceLoading}
        performanceSnapshots={performanceSnapshots}
      />
    ));

  const isMobile = usePoolsIsMobilePage();
  const isMegaethPointsActive = useMegaethPointsActive();

  const titleNode = isMegaethPointsActive ? (
    <span className="flex flex-wrap items-center gap-8">
      <span>{t`GLV vaults`}</span>
      <StandardTooltip
        variant="none"
        handle={
          <span className="inline-flex items-center gap-3 rounded-4 bg-blue-300/20 px-6 py-2 text-12 font-medium text-blue-300">
            <img className="h-10" src={sparkleIcon} alt="" />
            <Trans>Earns MegaETH points</Trans>
          </span>
        }
        content={t`Points are based on the time-weighted average value of your share of the GLV [USDM-USDM] vault over the epoch`}
      />
    </span>
  ) : (
    t`GLV vaults`
  );

  return (
    <PoolsCard
      title={titleNode}
      className="shrink-0"
      description={<Trans>Yield-optimized vaults supplying liquidity across multiple GMX markets</Trans>}
    >
      {isMobile ? (
        <div className="flex flex-col gap-4">
          {rows}

          {isLoading && <Loader />}
        </div>
      ) : (
        <div className="overflow-hidden rounded-4 pb-8">
          <TableScrollFadeContainer>
            <table className="w-[max(100%,1000px)]">
              <thead>
                <TableTheadTr>
                  <TableTh className="w-[28%] min-w-[340px]">
                    <Trans>VAULT</Trans>
                  </TableTh>
                  <TableTh className="w-[12%]">
                    <Trans>TVL (SUPPLY)</Trans>
                  </TableTh>
                  <TableTh className="w-[10%]">
                    <Trans>BALANCE</Trans>
                  </TableTh>
                  <TableTh className="w-[10%]">
                    <FeeApyLabel upperCase variant="iconStroke" />
                  </TableTh>
                  <TableTh className="w-[19%]">
                    <PerformanceLabel upperCase variant="iconStroke" />
                  </TableTh>
                  <TableTh className="w-[12%]">
                    <StandardTooltip
                      handle={t`SNAPSHOT`}
                      className="normal-case"
                      position="bottom-end"
                      content={t`Performance vs benchmark over the selected period`}
                      variant="iconStroke"
                    />
                  </TableTh>
                  <TableTh className="w-[9%] pr-16" />
                </TableTheadTr>
              </thead>
              <tbody>
                {rows}

                {isLoading && <GMListSkeleton count={2} withFavorite={false} />}
              </tbody>
            </table>
          </TableScrollFadeContainer>
        </div>
      )}
      <UnavailablePoolHoldings symbol="GLV" />
    </PoolsCard>
  );
}

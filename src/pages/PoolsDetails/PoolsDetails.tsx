import { Trans } from "@lingui/macro";
import cx from "classnames";
import { ReactNode } from "react";
import { Redirect } from "react-router-dom";

import { CONTRACTS_CHAIN_IDS, ContractsChainId, isSolanaNetwork } from "config/chains";
import { EvmPoolsDataProvider } from "context/PoolsDetailsContext/EvmPoolsDataProvider";
import { usePoolsData } from "context/PoolsDetailsContext/PoolsDataContext";
import {
  selectPoolsDetailsGlvOrMarketAddress,
  selectPoolsDetailsGlvOrMarketInfo,
} from "context/PoolsDetailsContext/selectors";
import {
  selectChainId,
  selectNetworkId,
  selectDepositMarketTokensData,
  selectGlvAndMarketsInfoData,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { isGlvAddress, isGlvInfo } from "domain/synthetics/markets/glv";
import { usePoolsTimeRange } from "domain/synthetics/markets/usePoolsTimeRange";
import { getTokenData } from "domain/synthetics/tokens";
import { useUsdgLaunchBoost } from "domain/synthetics/usdgLaunchBoost/useUsdgLaunchBoost";
import type { UsdgLaunchBoost } from "domain/synthetics/usdgLaunchBoost/utils";
import { useBreakpoints } from "lib/useBreakpoints";
import useRouteQuery from "lib/useRouteQuery";
import { usePoolsIsMobilePage } from "pages/Pools/usePoolsIsMobilePage";
import { isMarketTokenAddress } from "sdk/configs/markets";

import { AlertInfo } from "components/AlertInfo/AlertInfo";
import AppPageLayout from "components/AppPageLayout/AppPageLayout";
import { BreadcrumbItem, Breadcrumbs } from "components/Breadcrumbs/Breadcrumbs";
import { ChainContentHeader } from "components/ChainContentHeader/ChainContentHeader";
import ErrorBoundary from "components/Errors/ErrorBoundary";
import { GmSwapBox } from "components/GmSwap/GmSwapBox/GmSwapBox";
import { GmSwapBoxHeader } from "components/GmSwap/GmSwapBox/GmSwapBoxHeader";
import Loader from "components/Loader/Loader";
import { useCompositionData } from "components/MarketStats/hooks/useCompositionData";
import { MarketComposition } from "components/MarketStats/MarketComposition";
import { MarketGraphs } from "components/MarketStats/MarketGraphs";
import SideNav from "components/SideNav/SideNav";
import { Curtain } from "components/TradeBox/Curtain";

import { PoolsDetailsAbout } from "./PoolsDetailsAbout";
import { PoolsDetailsCard } from "./PoolsDetailsCard";
import { PoolsDetailsHeader } from "./PoolsDetailsHeader";
import { UsdgLaunchBoostCard } from "./UsdgLaunchBoostCard";

export function PoolsDetails() {
  const timeRangeState = usePoolsTimeRange();
  return (
    <EvmPoolsDataProvider {...timeRangeState}>
      <PoolsDetailsContent />
    </EvmPoolsDataProvider>
  );
}

export function PoolsDetailsContent({
  swapBox,
  graphs,
  isPoolAddress,
}: {
  swapBox?: ReactNode;
  graphs?: ReactNode;
  isPoolAddress?: (address: string) => boolean;
}) {
  const { error, detailsDisplaySnapshot } = usePoolsData();
  const networkId = useSelector(selectNetworkId);
  const chainId = useSelector(selectChainId);
  const depositMarketTokensData = useSelector(selectDepositMarketTokensData);
  const glvAndMarketsInfoData = useSelector(selectGlvAndMarketsInfoData);

  const glvOrMarketAddress = useSelector(selectPoolsDetailsGlvOrMarketAddress);
  const glvOrMarketInfo = useSelector(selectPoolsDetailsGlvOrMarketInfo);
  const searchParams = useRouteQuery();
  const requestedMarketAddress = searchParams.get("market");
  const requestedChainId = Number(searchParams.get("chainId"));
  const isChainChangePending =
    CONTRACTS_CHAIN_IDS.includes(requestedChainId as ContractsChainId) && requestedChainId !== chainId;
  const isValidMarketAddress =
    requestedMarketAddress !== null &&
    (isSolanaNetwork(networkId)
      ? isPoolAddress?.(requestedMarketAddress)
      : isMarketTokenAddress(chainId, requestedMarketAddress) || isGlvAddress(chainId, requestedMarketAddress));

  const marketToken = getTokenData(depositMarketTokensData, glvOrMarketAddress);
  const displayMarketToken = marketToken ?? getTokenData(detailsDisplaySnapshot?.deposit, glvOrMarketAddress);
  const displayMarketInfo =
    glvOrMarketInfo ?? (glvOrMarketAddress ? detailsDisplaySnapshot?.glvData[glvOrMarketAddress] : undefined);
  const launchBoost = useUsdgLaunchBoost(glvOrMarketInfo);

  const { backing: backingComposition, market: marketComposition } = useCompositionData({
    glvOrMarketInfo: displayMarketInfo,
    glvAndMarketsInfoData,
    marketTokensData: depositMarketTokensData ?? detailsDisplaySnapshot?.deposit,
    depositPriceType: isSolanaNetwork(networkId) ? "maxPrice" : "midPrice",
  });

  const { timeRange, setTimeRange } = usePoolsData();

  const isMobile = usePoolsIsMobilePage();

  const { isDesktop: isInCurtain } = useBreakpoints();

  if (!isValidMarketAddress && !isChainChangePending) {
    return <Redirect to="/pools" />;
  }

  const breadcrumbs = (
    <Breadcrumbs>
      <BreadcrumbItem to="/pools" back>
        <Trans>Pools</Trans>
      </BreadcrumbItem>

      <BreadcrumbItem active>
        {isGlvInfo(displayMarketInfo) ? <Trans>GLV vaults</Trans> : <Trans>GM pools</Trans>}
      </BreadcrumbItem>
    </Breadcrumbs>
  );

  return (
    <AppPageLayout
      title="V2 Pools"
      className="max-lg:pb-40"
      sideNav={<SideNav className="max-xl:pb-40" />}
      header={<ChainContentHeader breadcrumbs={breadcrumbs} leftContentClassName="!pl-0 max-md:!pl-8" />}
    >
      {error && (
        <AlertInfo type="warning">
          <Trans>Pool data is unavailable. Please try again.</Trans>
        </AlertInfo>
      )}
      <div className={cx("flex flex-col gap-8")}>
        {displayMarketInfo ? (
          <>
            <PoolsDetailsHeader
              glvOrMarketInfo={displayMarketInfo}
              marketToken={displayMarketToken}
              launchBoost={launchBoost}
            />

            {isInCurtain && launchBoost && <UsdgLaunchBoostCard launchBoost={launchBoost} />}

            <div className={cx("flex justify-between gap-8", { "flex-wrap": isInCurtain })}>
              <div className="flex grow flex-col gap-8">
                <ErrorBoundary id="PoolsDetails-MarketGraphs" variant="block" wrapperClassName="rounded-t-8">
                  {graphs ?? (
                    <MarketGraphs
                      glvOrMarketInfo={displayMarketInfo}
                      timeRange={timeRange}
                      setTimeRange={setTimeRange}
                    />
                  )}
                </ErrorBoundary>

                <ErrorBoundary id="PoolsDetails-MarketComposition" variant="block" wrapperClassName="rounded-t-8">
                  <div className={cx("grid gap-8", { "grid-cols-1": isMobile, "grid-cols-2": !isMobile })}>
                    <MarketComposition
                      type="backing"
                      label={<Trans>Backing composition</Trans>}
                      title={<Trans>Exposure to backing tokens</Trans>}
                      composition={backingComposition}
                    />

                    <MarketComposition
                      type="market"
                      label={<Trans>Market composition</Trans>}
                      title={<Trans>Exposure to market traders' PnL</Trans>}
                      composition={marketComposition}
                    />
                  </div>
                </ErrorBoundary>
                <PoolsDetailsCard title={<Trans>About</Trans>}>
                  <PoolsDetailsAbout
                    glvOrMarketInfo={displayMarketInfo}
                    marketToken={marketToken}
                    marketsInfoData={glvAndMarketsInfoData}
                    marketTokensData={depositMarketTokensData}
                  />
                </PoolsDetailsCard>
              </div>

              {swapBox ?? <PoolsDetailsGmSwapBox isInCurtain={isInCurtain} launchBoost={launchBoost} />}
            </div>
          </>
        ) : (
          <Loader />
        )}
      </div>
    </AppPageLayout>
  );
}

const PoolsDetailsGmSwapBox = ({
  isInCurtain,
  launchBoost,
}: {
  isInCurtain: boolean;
  launchBoost: UsdgLaunchBoost | undefined;
}) => {
  if (!isInCurtain) {
    return (
      <div
        className={cx({
          "w-full max-w-[44rem]": !isInCurtain,
          "w-full max-w-none": isInCurtain,
        })}
      >
        {launchBoost && <UsdgLaunchBoostCard className="mb-8" launchBoost={launchBoost} />}
        <GmSwapBoxHeader isInCurtain={isInCurtain} />
        <ErrorBoundary id="PoolsDetails-GmSwapBox" variant="block">
          <GmSwapBox />
        </ErrorBoundary>
      </div>
    );
  }

  return (
    <Curtain header={<GmSwapBoxHeader isInCurtain={isInCurtain} />}>
      <ErrorBoundary id="PoolsDetails-GmSwapBox" variant="block">
        <GmSwapBox />
      </ErrorBoundary>
    </Curtain>
  );
};

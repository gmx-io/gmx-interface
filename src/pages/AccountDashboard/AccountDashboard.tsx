import { Trans, t } from "@lingui/macro";
import { useCallback, useMemo, useState } from "react";
import { useMedia } from "react-use";
import { isAddress } from "viem";

import { SyntheticsStateContextProvider } from "context/SyntheticsStateContext/SyntheticsStateContextProvider";
import type { PnlSummaryBucketLabel } from "domain/synthetics/accountStats/usePnlSummaryData";
import { EvmOrderTxnSenderProvider } from "domain/synthetics/orders/EvmOrderTxnSenderProvider";
import { useChainId } from "lib/chains";

import AddressView from "components/AddressView/AddressView";
import AppPageLayout from "components/AppPageLayout/AppPageLayout";
import { ChainContentHeader } from "components/ChainContentHeader/ChainContentHeader";
import PageTitle from "components/PageTitle/PageTitle";

import { DailyAndCumulativePnL } from "./DailyAndCumulativePnL";
import { GeneralPerformanceDetails } from "./GeneralPerformanceDetails";
import { HistoricalLists } from "./HistoricalLists";
import { getActivePnlSummaryBucket, getPnlSummaryBucketDateRange } from "./pnlSummaryBuckets";
import { usePageParams } from "./usePageParams";
import { VersionNetworkSwitcherRow } from "./VersionNetworkSwitcherRow";
import { TraderDatesTesterPanel } from "./tester/TraderDatesTesterPanel"; // rewards-tester (DES-93 date buttons)

type DashboardDateRange = [Date | undefined, Date | undefined];

export function AccountDashboard() {
  const { chainId: initialChainId } = useChainId();
  const isMobile = useMedia("(max-width: 600px)");
  const [dashboardDateRange, setDashboardDateRange] = useState<DashboardDateRange>([undefined, undefined]);
  const [clickedBucketLabel, setClickedBucketLabel] = useState<PnlSummaryBucketLabel>();

  const handleSummaryBucketClick = useCallback((bucketLabel: PnlSummaryBucketLabel) => {
    setClickedBucketLabel(bucketLabel);
    setDashboardDateRange(getPnlSummaryBucketDateRange(bucketLabel));
  }, []);

  const activeBucketLabel = useMemo(
    () => getActivePnlSummaryBucket(dashboardDateRange, clickedBucketLabel),
    [dashboardDateRange, clickedBucketLabel]
  );

  const { chainId, version, account } = usePageParams(initialChainId);

  const header = <ChainContentHeader chainId={chainId} />;

  if (!isAddress(account!)) {
    return (
      <AppPageLayout title={t`Trader profile`} header={header}>
        <div className="default-container page-layout">
          <PageTitle title={t`Trader profile`} className="p-12" />
          <div className="text-center text-red-text">
            <Trans>Invalid Ethereum address</Trans>
          </div>
        </div>
      </AppPageLayout>
    );
  }

  return (
    <AppPageLayout title={t`Trader profile`} header={header}>
      <div className="default-container page-layout flex flex-col gap-8">
        <PageTitle
          title={t`Trader profile`}
          subtitle={
            <>
              <div className="text-body-medium mb-20 flex flex-wrap items-center gap-4 font-medium">
                <Trans>Address</Trans>
                <AddressView noLink address={account} size={20} breakpoint={isMobile ? "XL" : undefined} />
              </div>
              <VersionNetworkSwitcherRow account={account} chainId={chainId} version={version} />
            </>
          }
        />

        {version === 2 && (
          <SyntheticsStateContextProvider overrideChainId={chainId} pageType="accounts" skipLocalReferralCode={false}>
            <div className="flex flex-col gap-8">
              <div className="flex flex-col gap-8 xl:flex-row xl:flex-wrap">
                <div className="min-w-0 *:size-full xl:min-w-max xl:grow xl:basis-[calc(50%-4px)]">
                  <GeneralPerformanceDetails
                    chainId={chainId}
                    account={account}
                    onBucketClick={handleSummaryBucketClick}
                    activeBucketLabel={activeBucketLabel}
                  />
                </div>
                <div className="min-w-0 *:size-full xl:min-h-[400px] xl:grow xl:basis-[calc(50%-4px)]">
                  <DailyAndCumulativePnL
                    chainId={chainId}
                    account={account}
                    dateRange={dashboardDateRange}
                    setDateRange={setDashboardDateRange}
                  />
                </div>
              </div>
              <EvmOrderTxnSenderProvider>
                <HistoricalLists
                  chainId={chainId}
                  account={account}
                  dateRange={dashboardDateRange}
                  onDateRangeChange={setDashboardDateRange}
                />
              </EvmOrderTxnSenderProvider>
            </div>
          </SyntheticsStateContextProvider>
        )}
        <TraderDatesTesterPanel /> {/* rewards-tester (DES-93 date buttons) */}
      </div>
    </AppPageLayout>
  );
}

import { GlobalStats } from "components/GtPoints/Global/GlobalStats";
import { GtMintingChart } from "components/GtPoints/Global/GtMintingChart";
import { TopHolders } from "components/GtPoints/Global/TopHolders";
import { GtPointsPageLayout } from "components/GtPoints/GtPointsPageLayout";
import { useGtPointsData } from "components/GtPoints/useGtPointsData";

export default function GtPointsGlobalPage() {
  const data = useGtPointsData("global");
  // Global data doesn't need a wallet; RPC stats, gmx-api minting chart and SQD holders load independently.
  const isStatsLoading = data.isLoading && !data.global;
  const isHoldersLoading = data.isLoading && !data.global?.holders;

  return (
    <GtPointsPageLayout>
      <GlobalStats global={data.global} isLoading={isStatsLoading} />
      <GtMintingChart
        points={data.mintingHistory.points}
        isLoading={data.mintingHistory.isLoading}
        isStale={data.mintingHistory.isStale}
        isUnavailable={data.mintingHistory.isUnavailable}
        hasRefreshError={data.mintingHistory.hasRefreshError}
      />
      <TopHolders holders={data.global?.holders} account={data.account} isLoading={isHoldersLoading} />
    </GtPointsPageLayout>
  );
}

import { GlobalStats } from "components/GtPoints/Global/GlobalStats";
import { GtMintingChart } from "components/GtPoints/Global/GtMintingChart";
import { TopHolders } from "components/GtPoints/Global/TopHolders";
import { GtPointsPageLayout } from "components/GtPoints/GtPointsPageLayout";
import { useGtPointsData } from "components/GtPoints/useGtPointsData";

export default function GtPointsGlobalPage() {
  const data = useGtPointsData("global");
  // Global data doesn't need a wallet; holders load independently from SQD.
  const isStatsLoading = data.isLoading && !data.global;
  const isHoldersLoading = data.isLoading && !data.global?.holders;

  return (
    <GtPointsPageLayout>
      <GlobalStats global={data.global} isLoading={isStatsLoading} />
      <GtMintingChart points={data.global?.chart} isLoading={isStatsLoading} />
      <TopHolders holders={data.global?.holders} account={data.account} isLoading={isHoldersLoading} />
    </GtPointsPageLayout>
  );
}

import { t } from "@lingui/macro";
import { useEffect, useState } from "react";

import { EMPTY_ARRAY } from "lib/objects";

import { GtPointsColumns, GtPointsSubpageLayout } from "components/GtPoints/GtPointsPageLayout";
import { StakeFaq } from "components/GtPoints/Stake/StakeFaq";
import { StakeModal } from "components/GtPoints/Stake/StakeModal";
import { StakePositionsCard, type StakeAction } from "components/GtPoints/Stake/StakePositionsCard";
import { StakeReviewModal } from "components/GtPoints/Stake/StakeReviewModal";
import { StakeSummaryCard } from "components/GtPoints/Stake/StakeSummaryCard";
import { useGtPointsData } from "components/GtPoints/useGtPointsData";

export default function GtPointsStakePage() {
  const data = useGtPointsData("stake");
  const [isStakeOpen, setIsStakeOpen] = useState(false);
  const [action, setAction] = useState<StakeAction | undefined>(undefined);

  // A wallet switch closes the modals, so nothing from the previous wallet can be confirmed.
  useEffect(() => {
    setIsStakeOpen(false);
    setAction(undefined);
  }, [data.account]);

  const isConnected = Boolean(data.account) && !data.isWalletInitializing;
  // Wallet cards load only with a wallet, so a disconnected page shows Connect wallet instead of skeletons
  const isLoading = data.isWalletInitializing || (isConnected && data.isLoading);

  return (
    <GtPointsSubpageLayout title={t`Stake`} subtitle={t`Stake your GLV / GM tokens to earn GT rewards`}>
      <GtPointsColumns
        main={
          <>
            <StakeSummaryCard
              stake={data.stake}
              isConnected={isConnected}
              isLoading={isLoading}
              onStake={() => setIsStakeOpen(true)}
            />
            <StakePositionsCard
              key={data.account ?? "none"}
              stake={data.stake}
              isConnected={isConnected}
              isLoading={isLoading}
              onAction={setAction}
            />
          </>
        }
        side={<StakeFaq />}
      />

      <StakeModal
        isVisible={isStakeOpen}
        setIsVisible={setIsStakeOpen}
        wallet={data.stake?.wallet ?? EMPTY_ARRAY}
        minStakeUsd={data.stake?.minStakeUsd}
      />
      <StakeReviewModal action={action} onClose={() => setAction(undefined)} />
    </GtPointsSubpageLayout>
  );
}

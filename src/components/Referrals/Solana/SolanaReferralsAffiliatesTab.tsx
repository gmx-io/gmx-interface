import { Trans } from "@lingui/macro";

import { Faq } from "components/Faq/Faq";
import Loader from "components/Loader/Loader";
import { HowToStartEarning } from "components/Referrals/affiliates/HowToStartEarning";

import { SolanaAffiliateDashboard } from "./SolanaAffiliateDashboard";
import { SolanaCreateAffiliateWizard } from "./SolanaCreateAffiliateWizard";
import { SOLANA_AFFILIATE_WIZARD_FAQS } from "./solanaReferralsFaq";
import { SolanaReferralsLoadError } from "./SolanaReferralsLoadError";
import type { SolanaAffiliateData, SolanaReferralsData } from "./solanaReferralsTypes";

function getEmptyAffiliate(code: string): SolanaAffiliateData {
  return {
    code,
    rewardRatePercent: undefined, totalReferrals: 0, activeReferrals: 0, activity: [],
    referees: [],
    isLastTradeKnown: true,
  };
}

export function SolanaReferralsAffiliatesTab({
  data,
  justCreatedCode,
  isDashboardForced,
  hasAppliedTraderCode,
  onCreated,
  onGoToDashboard,
}: {
  data: SolanaReferralsData;
  /** The user applied someone's code, so the "enter a code" promo is hidden */
  hasAppliedTraderCode: boolean;
  /** Code created in this visit, before the data shows it */
  justCreatedCode: string | undefined;
  isDashboardForced: boolean;
  onCreated: (code: string) => void;
  onGoToDashboard: () => void;
}) {
  if (data.isWalletInitializing || (data.account && data.isLoading)) {
    return <Loader />;
  }

  if (data.account && data.loadError && !data.affiliate && !justCreatedCode) {
    return <SolanaReferralsLoadError onRetry={data.retryLoad} />;
  }

  // A code created in this visit keeps its success screen (and share window) until the user moves on
  const isOnSuccessScreen = Boolean(justCreatedCode) && !isDashboardForced;
  const affiliate = isOnSuccessScreen
    ? undefined
    : data.affiliate ?? (isDashboardForced && justCreatedCode ? getEmptyAffiliate(justCreatedCode) : undefined);

  if (data.account && affiliate) {
    return (
      <SolanaAffiliateDashboard
        key={data.account}
        account={data.account}
        affiliate={affiliate}
        hasAppliedTraderCode={hasAppliedTraderCode}
        isStatsLoading={data.isAffiliateStatsLoading}
        isStatsError={data.isAffiliateStatsError}
        onRetryStats={data.retryAffiliateStats}
      />
    );
  }

  return (
    <div className="flex gap-8 max-md:flex-col">
      <div className="flex grow flex-col gap-8">
        <SolanaCreateAffiliateWizard
          key={data.account ?? "no-wallet"}
          account={data.account}
          createCode={data.createCode}
          onCreated={onCreated}
          onGoToAffiliateDashboard={onGoToDashboard}
        />
        <HowToStartEarning shareStepLabel={<Trans>Share and earn GT</Trans>} />
      </div>
      <div className="flex w-[400px] shrink-0 flex-col gap-8 max-md:w-full">
        <Faq items={SOLANA_AFFILIATE_WIZARD_FAQS} title={<Trans>FAQ</Trans>} />
      </div>
    </div>
  );
}

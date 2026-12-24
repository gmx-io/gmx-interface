import { Trans } from "@lingui/macro";

import Button from "components/Button/Button";

export function SolanaReferralsLoadError({ onRetry }: { onRetry?: () => void }) {
  return (
    <div className="flex w-full flex-col items-center justify-center gap-12 rounded-8 bg-slate-900 px-adaptive py-40 text-center">
      <div className="text-body-large font-medium text-typography-primary">
        <Trans>Unable to load referral data</Trans>
      </div>
      <div className="text-body-small max-w-[420px] text-typography-secondary">
        <Trans>Check your connection or try again. Your existing referral status has not changed.</Trans>
      </div>
      {onRetry && (
        <Button variant="secondary" type="button" onClick={onRetry}>
          <Trans>Retry</Trans>
        </Button>
      )}
    </div>
  );
}

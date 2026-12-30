import { Trans } from "@lingui/macro";

import { getExplorerUrl, SOLANA_NETWORK_ID } from "config/chains";
import { helperToast } from "lib/helperToast";

import ExternalLink from "components/ExternalLink/ExternalLink";

export function showSolanaReferralToast({ message, signature }: { message: string; signature?: string }) {
  const txUrl = signature ? `${getExplorerUrl(SOLANA_NETWORK_ID)}tx/${signature}` : undefined;

  helperToast.success(
    <div>
      {message}
      {txUrl && (
        <>
          <br />
          <br />
          <ExternalLink href={txUrl}>
            <Trans>View</Trans>
          </ExternalLink>
        </>
      )}
    </div>
  );
}

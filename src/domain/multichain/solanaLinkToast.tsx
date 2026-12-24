import { Trans } from "@lingui/macro";

export function getSolanaLinkToast(href: string) {
  return (
    <div>
      <Trans>Solana could not be opened.</Trans>{" "}
      <a className="underline" href={href} target="_blank" rel="noopener noreferrer">
        <Trans>Retry the original link in a new tab</Trans>
      </a>
    </div>
  );
}

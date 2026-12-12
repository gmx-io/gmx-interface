import { Trans } from "@lingui/macro";
import cx from "classnames";
import { forwardRef } from "react";

import type { WrappedCards, WrappedDocument } from "domain/wrapped/types";
import { WrappedSlideKind } from "domain/wrapped/wrappedStory";
import { formatDate } from "lib/dates";

import { ShareCardQRCode } from "components/ShareModal/ShareCardQRCode";

import logoSmall from "img/wrapped/wrapped_logo_small.svg";

import type { WrappedContentContext } from "./wrappedContent";
import { getWrappedSlideContent } from "./wrappedContent";
import { getWrappedBackground } from "./WrappedShell";
import { WrappedClosingStats, WrappedClosingTraderType } from "./WrappedSlideView";

const NETWORK_LABELS: Record<string, string> = {
  arbitrum: "Arbitrum",
  avalanche: "Avalanche",
  botanix: "Botanix",
  megaeth: "MegaETH",
  solana: "Solana",
};

function getDataLine(document: WrappedDocument) {
  const date = formatDate(Date.parse(`${document.dataThrough}T00:00:00Z`) / 1000, { timezone: "utc" });
  const networks = document.networks.map((network) => NETWORK_LABELS[network] ?? network).join(", ");

  return { date, networks };
}

type ImageProps = {
  kind: WrappedSlideKind;
  document: WrappedDocument;
  cards: WrappedCards;
  formatUsd: WrappedContentContext["formatUsd"];
  referralCode: string | undefined;
  backgroundIndex: number;
};

function ShareImageHeader({ year, small }: { year: number; small?: boolean }) {
  return (
    <div className="flex items-center gap-6">
      <img src={logoSmall} alt="GMX" width={small ? 44 : 56} height={small ? 12 : 15} />
      <span className={cx("text-[#fafafad9]", small ? "text-[9px]" : "text-12")}>
        <Trans>Wrapped {year}</Trans>
      </span>
    </div>
  );
}

function ShareImageFooter({
  document,
  referralCode,
  small,
}: {
  document: WrappedDocument;
  referralCode: string | undefined;
  small?: boolean;
}) {
  const { date, networks } = getDataLine(document);

  return (
    <div className="flex items-end justify-between gap-8">
      <div className="flex min-w-0 flex-col gap-4">
        {referralCode && (
          <div className="flex flex-col">
            <span className="text-[7px] font-medium uppercase tracking-[0.08em] text-[#fafafab3]">
              <Trans>Referral code</Trans>
            </span>
            <span className={cx("font-medium text-[#fafafa]", small ? "text-[9px]" : "text-12")}>{referralCode}</span>
          </div>
        )}
        <span className="text-[7px] text-[#fafafa99]">
          <Trans>
            Data to {date} · {networks}
          </Trans>
        </span>
      </div>
      <ShareCardQRCode code={referralCode} className="!size-[40px] shrink-0 !p-2" />
    </div>
  );
}

function ShareImageBody({
  kind,
  document,
  cards,
  formatUsd,
  align,
}: Pick<ImageProps, "kind" | "document" | "cards" | "formatUsd"> & { align: "center" | "left" }) {
  if (kind === WrappedSlideKind.Closing) {
    return (
      <div className={cx("flex w-full flex-col", align === "center" ? "gap-16" : "gap-8")}>
        <WrappedClosingTraderType cards={cards} year={document.year} isCompact={align === "left"} />
        <WrappedClosingStats cards={cards} formatUsd={formatUsd} isCompact={align === "left"} />
      </div>
    );
  }

  const content = getWrappedSlideContent(kind, { document, cards, formatUsd });

  return (
    <div
      className={cx("flex flex-col gap-8", align === "center" ? "items-center text-center" : "items-start text-left")}
    >
      {content.tag && <span className="text-14 text-[#eef0ff]">{content.tag}</span>}
      {content.lead && <span className="wrapped-gradient-text text-20 font-medium leading-[1.2]">{content.lead}</span>}
      <span
        className={cx(
          content.valueTone === "positive" ? "wrapped-positive-text" : "wrapped-gradient-text",
          "font-bold leading-[1.05] tracking-[-0.02em]",
          align === "center" ? "text-[44px]" : "text-[36px]"
        )}
      >
        {content.value}
      </span>
      {content.caption && <span className="text-12 text-[#dce0ff]">{content.caption}</span>}
      {content.secondary && (
        <span className="text-14 text-[#dce0ff]">
          {content.secondary.lead} <span className="wrapped-positive-text font-bold">{content.secondary.value}</span>
        </span>
      )}
      {content.chip && <span className="text-12 text-[#dce0ffb3]">{content.chip}</span>}
    </div>
  );
}

/** Rendered at 360×640 and saved at 1080×1920 */
export const WrappedStoryShareImage = forwardRef<HTMLDivElement, ImageProps>((props, ref) => (
  <div ref={ref} className="relative flex h-[640px] w-[360px] flex-col overflow-hidden bg-[#08134e] p-20">
    <img
      src={getWrappedBackground(props.backgroundIndex)}
      alt=""
      className="absolute inset-0 h-full w-full object-cover"
    />
    <div className="relative">
      <ShareImageHeader year={props.document.year} />
    </div>
    <div className="relative flex flex-1 flex-col items-center justify-center">
      <ShareImageBody {...props} align="center" />
    </div>
    <div className="relative">
      <ShareImageFooter document={props.document} referralCode={props.referralCode} />
    </div>
  </div>
));

/** The 460×240 image the shared link previews */
export const WrappedPostShareImage = forwardRef<HTMLDivElement, ImageProps>((props, ref) => (
  <div ref={ref} className="relative flex h-[240px] w-[460px] flex-col overflow-hidden bg-[#08134e] p-16">
    <img
      src={getWrappedBackground(props.backgroundIndex)}
      alt=""
      className="absolute inset-0 h-full w-full object-cover object-[50%_85%]"
    />
    <div className="relative">
      <ShareImageHeader year={props.document.year} small />
    </div>
    <div className="relative flex flex-1 flex-col justify-center">
      <ShareImageBody {...props} align="left" />
    </div>
    <div className="relative">
      <ShareImageFooter document={props.document} referralCode={props.referralCode} small />
    </div>
  </div>
));

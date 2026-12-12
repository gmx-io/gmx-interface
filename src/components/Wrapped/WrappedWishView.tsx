import { t, Trans } from "@lingui/macro";
import { useState } from "react";

import type { WrappedDocument } from "domain/wrapped/types";
import { MAX_WRAPPED_WISH_LENGTH } from "domain/wrapped/wrappedStory";
import { getWrappedWishEventProps } from "domain/wrapped/wrappedWish";
import { userAnalytics } from "lib/userAnalytics";
import type { WrappedWishEvent } from "lib/userAnalytics/types";

import ShareIcon from "img/wrapped/wrapped_ic_share.svg?react";

import { WrappedCaption, WrappedLead, WrappedPillButton, WrappedTag, WrappedValue } from "./WrappedPrimitives";

type Props = {
  document: WrappedDocument;
  sentWish: string | undefined;
  onSend: (wish: string) => void;
  onSkip: () => void;
  onShare: () => void;
};

export function WrappedWishView({ document, sentWish, onSend, onSkip, onShare }: Props) {
  const [wish, setWish] = useState("");
  const nextYear = document.year + 1;
  const trimmedWish = wish.trim();

  const handleSend = () => {
    if (!trimmedWish) return;

    userAnalytics.pushEvent<WrappedWishEvent>({
      event: "WrappedWish",
      data: { ...getWrappedWishEventProps(trimmedWish), year: document.year, population: document.population },
    });
    onSend(trimmedWish);
  };

  if (sentWish) {
    return (
      <>
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-24 px-24 text-center">
          <WrappedTag>
            <Trans>Wish for {nextYear}</Trans>
          </WrappedTag>
          <WrappedValue className="sm:!text-[64px]">
            <Trans>Thank you</Trans>
          </WrappedValue>
          <WrappedCaption>
            <Trans>On its way to the GMX team</Trans>
          </WrappedCaption>
          <blockquote className="min-h-0 w-full overflow-y-auto whitespace-pre-line break-words rounded-16 border border-[#fafafa3d] bg-[#fafafa14] px-16 py-16 text-16 leading-[1.6] text-[#eef0ff]">
            “{sentWish}”
          </blockquote>
        </div>
        <div className="flex min-h-[84px] items-center justify-center px-16 pb-24 pt-12">
          <WrappedPillButton icon={<ShareIcon className="size-20" />} onClick={onShare}>
            <Trans>Share</Trans>
          </WrappedPillButton>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-24 px-24 text-center">
        <WrappedLead>
          <Trans>What do you wish for GMX in {nextYear}?</Trans>
        </WrappedLead>
        <div className="flex w-full flex-col rounded-16 border border-[#fafafa3d] bg-[#fafafa14] px-16 pb-12 pt-16 focus-within:border-[#fafafa80]">
          <textarea
            value={wish}
            onChange={(event) => setWish(event.target.value)}
            maxLength={MAX_WRAPPED_WISH_LENGTH}
            rows={4}
            aria-label={t`Your wish for GMX in ${nextYear}`}
            placeholder={t`New markets, a feature, a fix… the GMX team reads every wish`}
            className="block w-full resize-none bg-[transparent] p-0 text-16 leading-[1.6] text-[#eef0ff] outline-none placeholder:text-[#fafafa80]"
          />
          <span className="self-end text-12 text-[#fafafa99]">
            {wish.length}/{MAX_WRAPPED_WISH_LENGTH}
          </span>
        </div>
      </div>
      <div className="flex min-h-[84px] items-center justify-center gap-12 px-16 pb-24 pt-12">
        <WrappedPillButton variant="ghost" onClick={onSkip}>
          <Trans>Skip</Trans>
        </WrappedPillButton>
        <WrappedPillButton variant="primary" onClick={handleSend} disabled={!trimmedWish}>
          <Trans>Send</Trans>
        </WrappedPillButton>
      </div>
    </>
  );
}

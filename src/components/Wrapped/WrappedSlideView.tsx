import { t, Trans } from "@lingui/macro";
import cx from "classnames";
import { useMemo, useState } from "react";

import { WrappedOtherRankKey, type WrappedCards, type WrappedDocument } from "domain/wrapped/types";
import { getIsKnownWrappedTraderType } from "domain/wrapped/wrappedDocument";
import { formatWrappedBps } from "domain/wrapped/wrappedFormat";
import { getGuessReaction, getWrappedGuess, type WrappedGuessPick } from "domain/wrapped/wrappedGuesses";
import { getTraderTypeLabel } from "domain/wrapped/wrappedLabels";
import { WrappedSlideKind, type WrappedSlide } from "domain/wrapped/wrappedStory";

import guessScoreIcon from "img/wrapped/wrapped_guess_score.svg";
import ShareIcon from "img/wrapped/wrapped_ic_share.svg?react";

import { createWrappedUsdFormatter, getWrappedSlideContent } from "./wrappedContent";
import { WrappedGuessSlider, WrappedOptionsGrid } from "./WrappedGuessInputs";
import { WrappedCaption, WrappedLead, WrappedPillButton, WrappedTag, WrappedValue } from "./WrappedPrimitives";
import {
  WrappedBullBearIcon,
  WrappedHeatmap,
  WrappedLongShortWaffle,
  WrappedRankStairs,
  WrappedTraderTypeIcon,
  WrappedTribeGrid,
  WrappedTribeIcons,
  WrappedVolumeShareDots,
} from "./WrappedVisuals";

export type WrappedGuessScore = { correct: number; total: number };

function getRankLabel(by: "volume" | WrappedOtherRankKey) {
  switch (by) {
    case "volume":
      return t`Volume rank`;
    case WrappedOtherRankKey.DaysActive:
      return t`Days active rank`;
    case WrappedOtherRankKey.Markets:
      return t`Markets rank`;
    case WrappedOtherRankKey.Streak:
      return t`Streak rank`;
  }
}

export function WrappedClosingStats({
  cards,
  formatUsd,
  isCompact,
}: {
  cards: WrappedCards;
  formatUsd: (usd: string) => string;
  isCompact?: boolean;
}) {
  const { summary } = cards;
  const stats = [
    { label: t`Volume`, value: formatUsd(summary.volumeUsd) },
    summary.trades !== null
      ? { label: t`Trades`, value: summary.trades.toLocaleString() }
      : { label: t`Days active`, value: String(summary.daysActive) },
    summary.topRank
      ? { label: getRankLabel(summary.topRank.by), value: t`Top ${formatWrappedBps(summary.topRank.topBps, "ceil")}` }
      : { label: t`Longest streak`, value: String(summary.longestStreakDays) },
  ];

  return (
    <div
      className={cx(
        "grid w-full grid-cols-3 border border-[#192d9b] bg-[#08134e] px-8 shadow-[inset_0_-8px_24px_#0a26ff3d]",
        isCompact ? "rounded-12 py-8" : "rounded-24 py-16"
      )}
    >
      {stats.map((stat) => (
        <div key={stat.label} className="flex flex-col items-center gap-4 text-center">
          <span className={cx("uppercase tracking-[0.08em] text-[#fafafab3]", isCompact ? "text-[8px]" : "text-11")}>
            {stat.label}
          </span>
          <span className={cx("font-medium text-[#eef0ff]", isCompact ? "text-16" : "text-24")}>{stat.value}</span>
        </div>
      ))}
    </div>
  );
}

export function WrappedClosingTraderType({
  cards,
  year,
  isCompact,
}: {
  cards: WrappedCards;
  year: number;
  isCompact?: boolean;
}) {
  return (
    <div className="flex flex-col items-start gap-16">
      {!isCompact && (
        <WrappedTag>
          <Trans>My {year} on GMX</Trans>
        </WrappedTag>
      )}
      {getIsKnownWrappedTraderType(cards.summary.traderType) && (
        <div className="flex items-center gap-12">
          <WrappedTraderTypeIcon type={cards.summary.traderType} size={isCompact ? 40 : 64} />
          <div className="flex flex-col items-start">
            <span className="text-12 font-medium uppercase tracking-[0.08em] text-[#fafafab3]">
              <Trans>Trader type</Trans>
            </span>
            <WrappedValue size="medium" className={cx("text-left", isCompact && "!text-[32px]")}>
              {getTraderTypeLabel(cards.summary.traderType)}
            </WrappedValue>
          </div>
        </div>
      )}
    </div>
  );
}

function WrappedClosingBody({
  document,
  cards,
  guessScore,
}: {
  document: WrappedDocument;
  cards: WrappedCards;
  guessScore: WrappedGuessScore;
}) {
  return (
    <div className="flex w-full flex-col items-start gap-20 text-left">
      <WrappedClosingTraderType cards={cards} year={document.year} />
      <WrappedClosingStats cards={cards} formatUsd={createWrappedUsdFormatter(false)} />
      {guessScore.total > 0 && (
        <div className="flex items-center gap-12">
          <img src={guessScoreIcon} alt="" width={52} height={52} />
          <div className="flex flex-col">
            <span className="text-12 font-medium uppercase tracking-[0.08em] text-[#fafafab3]">
              <Trans>Guess score</Trans>
            </span>
            <span className="text-20 font-medium text-[#eef0ff]">
              <Trans>
                You knew yourself {guessScore.correct} of {guessScore.total}
              </Trans>
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

type Props = {
  slide: WrappedSlide;
  document: WrappedDocument;
  cards: WrappedCards;
  pick: WrappedGuessPick | undefined;
  onPick: (pick: WrappedGuessPick) => void;
  guessScore: WrappedGuessScore;
  onShare: () => void;
  onWatchAgain: () => void;
};

export function WrappedSlideView({ slide, document, cards, pick, onPick, guessScore, onShare, onWatchAgain }: Props) {
  const guess = useMemo(
    () => (slide.isGuess ? getWrappedGuess(slide.kind, document) : undefined),
    [document, slide.isGuess, slide.kind]
  );
  const [sliderValue, setSliderValue] = useState(guess?.type === "slider" ? guess.initial : 0);
  const content = useMemo(
    () => getWrappedSlideContent(slide.kind, { document, cards, formatUsd: createWrappedUsdFormatter(false) }),
    [cards, document, slide.kind]
  );

  const isQuestion = guess !== undefined && pick === undefined;
  const isClosing = slide.kind === WrappedSlideKind.Closing;

  let body: React.ReactNode;

  if (isClosing) {
    body = <WrappedClosingBody document={document} cards={cards} guessScore={guessScore} />;
  } else if (isQuestion && guess.type === "slider") {
    body = (
      <>
        <WrappedLead>{guess.question}</WrappedLead>
        <WrappedGuessSlider
          min={guess.min}
          max={guess.max}
          value={sliderValue}
          onChange={setSliderValue}
          label={guess.question}
        />
      </>
    );
  } else if (isQuestion && guess.type === "options") {
    body = (
      <>
        <WrappedLead>{guess.question}</WrappedLead>
        <WrappedOptionsGrid
          options={guess.options}
          onPick={onPick}
          renderIcon={(id) => renderOptionIcon(slide.kind, id)}
          isIconBelowLabel={slide.kind === WrappedSlideKind.LongShort}
          isCompact={slide.kind === WrappedSlideKind.Tribe}
        />
      </>
    );
  } else {
    const lead = guess && pick !== undefined ? getGuessReaction(slide.kind, guess, pick) : content.lead;

    body = (
      <>
        {renderAboveValue(slide.kind, document, cards)}
        {content.tag && <WrappedTag>{content.tag}</WrappedTag>}
        {lead && <WrappedLead>{lead}</WrappedLead>}
        <WrappedValue tone={content.valueTone} size={slide.kind === WrappedSlideKind.Heatmap ? "medium" : "large"}>
          {content.value}
        </WrappedValue>
        {content.caption && <WrappedCaption>{content.caption}</WrappedCaption>}
        {content.secondary && (
          <>
            <WrappedLead>{content.secondary.lead}</WrappedLead>
            <WrappedValue tone="positive">{content.secondary.value}</WrappedValue>
          </>
        )}
        {content.chip && <WrappedTag className="text-14">{content.chip}</WrappedTag>}
        {renderBelowValue(slide.kind, cards)}
      </>
    );
  }

  let footer: React.ReactNode;

  if (isClosing) {
    footer = (
      <div className="flex gap-8">
        <WrappedPillButton variant="ghost" onClick={onWatchAgain}>
          <Trans>Watch again</Trans>
        </WrappedPillButton>
        <WrappedPillButton icon={<ShareIcon className="size-20" />} onClick={onShare}>
          <Trans>Share</Trans>
        </WrappedPillButton>
      </div>
    );
  } else if (isQuestion && guess.type === "slider") {
    footer = (
      <WrappedPillButton variant="primary" onClick={() => onPick(sliderValue)}>
        <Trans>Lock in my guess</Trans>
      </WrappedPillButton>
    );
  } else if (!isQuestion) {
    footer = (
      <WrappedPillButton icon={<ShareIcon className="size-20" />} onClick={onShare}>
        {slide.kind === WrappedSlideKind.ReferralSavings ? <Trans>Share your code</Trans> : <Trans>Share</Trans>}
      </WrappedPillButton>
    );
  }

  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-24 px-24 text-center">{body}</div>
      <div className="flex min-h-[84px] items-center justify-center px-16 pb-24 pt-12">{footer}</div>
    </>
  );
}

function renderOptionIcon(kind: WrappedSlideKind, id: string) {
  switch (kind) {
    case WrappedSlideKind.LongShort:
      return <WrappedBullBearIcon side={id as "bull" | "bear"} />;
    case WrappedSlideKind.TraderType:
      return <WrappedTraderTypeIcon type={id as WrappedCards["traderType"]["type"]} size={48} />;
    case WrappedSlideKind.Tribe:
      return <WrappedTribeIcons tribe={id as NonNullable<WrappedCards["tribe"]["tribe"]>} />;
    default:
      return null;
  }
}

export function renderAboveValue(kind: WrappedSlideKind, document: WrappedDocument, cards: WrappedCards) {
  switch (kind) {
    case WrappedSlideKind.Heatmap:
      return <WrappedHeatmap year={document.year} days={cards.heatmap.days} />;
    case WrappedSlideKind.GmxShare:
      return cards.gmxShare.shareBps !== null ? <WrappedVolumeShareDots shareBps={cards.gmxShare.shareBps} /> : null;
    case WrappedSlideKind.TraderType:
      return <WrappedTraderTypeIcon type={cards.traderType.type} size={120} />;
    case WrappedSlideKind.Tribe:
      return cards.tribe.tribe ? <WrappedTribeGrid tribe={cards.tribe.tribe} /> : null;
    default:
      return null;
  }
}

export function renderBelowValue(kind: WrappedSlideKind, cards: WrappedCards) {
  switch (kind) {
    case WrappedSlideKind.LongShort:
      return cards.longShort.longShareBps !== null ? (
        <WrappedLongShortWaffle longShareBps={cards.longShort.longShareBps} />
      ) : null;
    case WrappedSlideKind.VolumeRank:
      return cards.volumeRank.topBps !== null ? <WrappedRankStairs topBps={cards.volumeRank.topBps} /> : null;
    default:
      return null;
  }
}

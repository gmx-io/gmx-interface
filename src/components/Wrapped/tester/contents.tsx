// Wrapped prototype (design review only): card contents shared by the story and the share image.
import cx from "classnames";
import { ReactNode, useContext, useEffect, useState } from "react";

import { usePrefersReducedMotion } from "lib/usePrefersReducedMotion";

import { isStillShot } from "./capture";
import type { ClosingCard, GuessCard, GuessOption, HeatmapCard, RankCard, Reveal, ShowCard, StoryCard } from "./data";
import { formatCount, HIDDEN_USD } from "./format";
import { MyFormContext, toMyForm } from "./myForm";
import {
  BigValue,
  Chip,
  FitBox,
  Line,
  Tag,
  Title,
  ValueBoostContext,
  VisualView,
  WideContext,
  WideShareContext,
} from "./parts";
import type { CardLayout } from "./pictures";
import { PictureView, RankSteps } from "./pictures";
import { PixelGlyph } from "./pixelGlyphs";
import { playSound } from "./sound";
import { useWrappedState } from "./store";
import { TraderIcon } from "./traderIcons";

// "\n" in a line breaks it (2026-12-14 Figma answers: "So close!" / "You said 110.")
function withBreaks(text?: string): ReactNode {
  if (!text?.includes("\n")) return text;
  return text.split("\n").flatMap((part, i) => (i ? [<br key={i} />, part] : [part]));
}

export type Answer = { kind: "number"; value: number } | { kind: "option"; id: string } | { kind: "skipped" };

const anim = (on: boolean | undefined, delay = 0) => (on ? cx("wrapped-in", delay && `wrapped-d${delay}`) : undefined);

// ---------- Wide share image (fix 5) ----------
// Decision 2 (Tester A/B): A follows the card's story layout: pictures that come first in the story sit on the
// left, value-first pictures on the right, and long strips run the full width under the number.
// B keeps one split on every card: text on the left, picture on the right.
const isStripPicture = (picture?: { kind: string }) => picture?.kind === "ruler" || picture?.kind === "streak";

function WideBody({
  head,
  value,
  details,
  picture,
  layout = "valueFirst",
  isStrip,
}: {
  head: ReactNode;
  value: ReactNode;
  details: ReactNode;
  picture?: ReactNode;
  layout?: CardLayout;
  isStrip?: boolean;
}) {
  const { settings } = useWrappedState();
  const followsCard = settings.wideLayout === "story";

  if (picture && followsCard && isStrip) {
    // long strips run the full width under the number, so the tag always starts the card
    return (
      <div className="flex h-full w-full flex-col gap-16 pt-10">
        <div className="flex flex-col items-start gap-12">
          {head}
          <div className="flex w-full items-end gap-24">
            <div className="max-w-[55%] shrink-0">{value}</div>
            <div className="flex min-w-0 flex-col items-start gap-8 pb-6">{details}</div>
          </div>
        </div>
        <FitBox className="my-6 min-h-0 w-full flex-1" maxScale={2} align="start">
          {picture}
        </FitBox>
      </div>
    );
  }

  const isPictureLeft = followsCard && layout !== "valueFirst";
  return (
    <div className={cx("flex h-full w-full items-center gap-32", isPictureLeft && "flex-row-reverse")}>
      <div className={cx("flex min-w-0 flex-col items-start gap-12", picture ? "w-[52%] shrink-0" : "w-full")}>
        {head}
        {value}
        {details}
      </div>
      {picture && (
        <FitBox className="h-full min-w-0 flex-1" maxScale={1.6}>
          {picture}
        </FitBox>
      )}
    </div>
  );
}

// ---------- One layout for every answer card ----------
// Fix 4 (PM feedback 1): the picture moves between cards, so they don't all read tag → number → line.
// valueFirst: number and line, picture below · pictureFirst: picture on top · side: picture next to the number
// · center: everything centred under the picture
// A row of numbers in a box: the closing card's stats, and the GMX in 2026 idea's GMX numbers.
// 2026-12-10 Figma design (Closing, 17b): the same tile as the guess options (Midnight Ink, slider-blue hairline,
// blue inner glow), 80px tall, centred
function StatGrid({
  stats,
  hideUsd,
  className,
}: {
  stats: { label: string; value: string; usd?: boolean }[];
  hideUsd?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cx(
        // 375 px phones: a little less side room and gap, so "$1.24m" and "Top 2%" fit without being cut
        "wrapped-ring-guess grid w-full grid-cols-3 gap-12 rounded-24 border bg-[#08134E] px-20 py-[17px] text-center [@container_(max-width:380px)]:gap-8 [@container_(max-width:380px)]:px-12",
        className
      )}
    >
      {stats.map((stat) => (
        <div key={stat.label} className="flex min-w-0 flex-col gap-4">
          <p className="text-[11px] font-medium uppercase leading-[14px] tracking-[0.08em] text-white/70">
            {stat.label}
          </p>
          <p className="truncate text-[24px] font-medium leading-[28px] tracking-[-0.01em] text-[#FAFAFA]">
            {stat.usd && hideUsd ? HIDDEN_USD : stat.value}
          </p>
        </div>
      ))}
    </div>
  );
}

// 2026-12-15 Figma (Closing): one tile per number, side by side, 8 apart (167 x 80 on a 390 phone)
function StatTiles({
  stats,
  hideUsd,
  className,
}: {
  stats: { label: string; value: string; usd?: boolean }[];
  hideUsd?: boolean;
  className?: string;
}) {
  return (
    <div className={cx("flex w-full gap-8", className)}>
      {stats.map((stat) => (
        <div
          key={stat.label}
          className="wrapped-ring-guess flex min-w-0 flex-1 flex-col items-center gap-4 rounded-24 border bg-[#08134E] px-20 py-12 [@container_(max-width:380px)]:px-12"
        >
          <p className="text-[11px] font-medium uppercase leading-[14px] tracking-[0.08em] text-white/70">
            {stat.label}
          </p>
          <p className="max-w-full truncate text-[24px] font-medium leading-[28px] text-[#FAFAFA]">
            {stat.usd && hideUsd ? HIDDEN_USD : stat.value}
          </p>
        </div>
      ))}
    </div>
  );
}

function CardBody({
  layout = "valueFirst",
  tag,
  lead,
  subLead,
  result,
  picture,
  value,
  line,
  extra,
  comparison,
  isComparisonTag,
  isStrip,
  animate,
  leadSize,
  isLeadSoft,
  isLineBig,
  isLineTitle,
  then,
  icon,
}: {
  layout?: CardLayout;
  // left off when a lead or a guess result already says what the card shows (Figma design, 2026-12-10)
  tag?: string;
  // a lead line above the number, like "You traded"
  lead?: string;
  // a Body 16 line under the lead (01: "Let's start big:" / "You traded")
  subLead?: string;
  result?: string;
  picture?: ReactNode;
  value: ReactNode;
  line: ReactNode;
  // under the line (a stats row)
  extra?: ReactNode;
  comparison?: string;
  // the comparison in the Tag look (16 px) instead of the Chip (2026-12-15 Figma, 15 Trading age)
  isComparisonTag?: boolean;
  // the picture is a long, low strip (ruler, streak): the wide image can run it the full width
  isStrip?: boolean;
  animate?: boolean;
  // Figma design, 2026-12-10: 28 px leads and lines, and a second lead + number (08 Market balancer)
  leadSize?: "small";
  isLeadSoft?: boolean;
  isLineBig?: boolean;
  isLineTitle?: boolean;
  then?: ReactNode;
  // an icon over the answer, kept apart from the picture (06 Long vs short: the bull or bear over the split bar)
  icon?: ReactNode;
}) {
  const isWide = useContext(WideContext);
  const tagView = tag && <Tag className={anim(animate)}>{tag}</Tag>;
  const iconView = icon && <div className={cx("flex justify-center", anim(animate))}>{icon}</div>;
  // the lead or the guess result, in the Lead style
  const resultView = (result || lead) && (
    <Title
      size={result ? undefined : leadSize}
      isSoft={!result && isLeadSoft}
      className={result ? cx(animate && "wrapped-pop") : anim(animate)}
    >
      {withBreaks(result ?? lead)}
    </Title>
  );
  const subLeadView = subLead && <Line className={anim(animate)}>{subLead}</Line>;
  const valueView = <div className={cx("w-full", anim(animate, 1))}>{value}</div>;
  // an empty line is left off (Figma design, 2026-12-10: 05 win rate answer, 08 Market balancer)
  const lineView = line ? (
    isLineTitle ? (
      <Title size="tiny" className={anim(animate, 1)}>
        {typeof line === "string" ? withBreaks(line) : line}
      </Title>
    ) : isLineBig ? (
      <Title size="small" isSoft className={anim(animate, 2)}>
        {typeof line === "string" ? withBreaks(line) : line}
      </Title>
    ) : (
      <Line className={anim(animate, 2)}>{typeof line === "string" ? withBreaks(line) : line}</Line>
    )
  ) : null;
  // 08 Market balancer: each lead sits 12 px over its number (and the Title 20 line 12 px under it), the two steps
  // 24 px apart
  const leadAndValue = then ? (
    <div className="flex w-full flex-col items-center gap-12">
      {resultView}
      {valueView}
      {isLineTitle && lineView}
    </div>
  ) : subLead ? (
    // 2026-12-15 Figma (01): "You traded", the number and the line sit 16 px apart as one group, 24 px under the lead;
    // the line at 80%
    <>
      {resultView}
      <div className="flex w-full flex-col items-center gap-16">
        {subLeadView}
        {valueView}
        {lineView && <div className="opacity-80">{lineView}</div>}
      </div>
    </>
  ) : isLineTitle ? (
    // 2026-12-15 Figma (08, design review update): the lead, 32 px over the number (24 px on short screens and the
    // share image), the number with its 18 px line 8 px under it
    <div className="flex w-full flex-col items-center gap-32 [@container_(max-height:820px)]:gap-24">
      {resultView}
      <div className="flex w-full flex-col items-center gap-8">
        {valueView}
        {lineView}
      </div>
    </div>
  ) : (
    <>
      {resultView}
      {valueView}
    </>
  );
  const chipView =
    comparison &&
    (isComparisonTag ? (
      <Tag className={anim(animate, 3)}>{comparison}</Tag>
    ) : (
      <Chip className={anim(animate, 3)}>{comparison}</Chip>
    ));

  if (isWide) {
    return (
      <WideBody
        head={
          <>
            {iconView}
            {tagView}
            {resultView}
            {subLeadView}
          </>
        }
        value={valueView}
        details={
          <>
            {subLead && lineView ? <div className="opacity-80">{lineView}</div> : lineView}
            {then}
            {!picture && extra}
            {chipView}
          </>
        }
        // the wide image has no room for a stats row in the text column, so it goes under the picture
        picture={
          picture && extra ? (
            <div className="flex w-[360px] flex-col items-center gap-16">
              {picture}
              {extra}
            </div>
          ) : (
            picture
          )
        }
        layout={layout}
        isStrip={isStrip}
      />
    );
  }

  if (layout === "side" && picture) {
    return (
      <div className="flex flex-col items-center gap-24 text-center [@container_(max-height:820px)]:gap-16">
        {tagView}
        {resultView}
        <div className="flex w-full items-center gap-20 text-left">
          <div className={cx("w-[42%] shrink-0", anim(animate, 1))}>{picture}</div>
          <div className="flex min-w-0 flex-1 flex-col gap-8">
            {valueView}
            {lineView}
          </div>
        </div>
        {chipView}
      </div>
    );
  }

  const pictureView = picture && (
    <div className={cx("flex w-full justify-center", anim(animate, layout === "valueFirst" ? 3 : 0))}>{picture}</div>
  );

  // Everything centred, the tag on top (Figma design, 2026-12-10, cards 1-4)
  return (
    <div className="flex flex-col items-center gap-24 text-center [@container_(max-height:820px)]:gap-16">
      {tagView}
      {iconView}
      {layout !== "valueFirst" && pictureView}
      {leadAndValue}
      {!isLineTitle && !subLead && lineView}
      {then}
      {extra && <div className={cx("w-full", anim(animate, 3))}>{extra}</div>}
      {layout === "valueFirst" && pictureView}
      {chipView}
    </div>
  );
}

// ---------- Show card (cards 1, 4, 8, 10, 13) ----------
export function ShowContent({
  card,
  hideUsd,
  animate,
}: {
  card: Pick<
    ShowCard,
    | "tag"
    | "lead"
    | "subLead"
    | "value"
    | "usd"
    | "line"
    | "lineAmount"
    | "comparison"
    | "picture"
    | "layout"
    | "valueSize"
    | "stats"
    | "isGain"
    | "isTagless"
    | "leadSize"
    | "isLeadSoft"
    | "isLineBig"
    | "isLineTitle"
    | "then"
    | "countUp"
  >;
  hideUsd?: boolean;
  animate?: boolean;
}) {
  const line = card.line.replace("{usd}", hideUsd ? HIDDEN_USD : card.lineAmount ?? "");
  const isWide = useContext(WideContext);
  // "8 Days" → counts 0, 1, 2 … 8, the word stays
  const counted = card.countUp ? /^(\d+)(\D.*)?$/.exec(card.value) : null;
  const count = useCountUp(counted ? Number(counted[1]) : 0, animate && Boolean(counted));
  const value = counted ? `${count.value}${counted[2] ?? ""}` : card.value;
  return (
    <CardBody
      layout={card.layout}
      tag={card.lead || card.isTagless ? undefined : card.tag}
      lead={card.lead}
      subLead={card.subLead}
      leadSize={card.leadSize}
      isLeadSoft={card.isLeadSoft}
      isLineBig={card.isLineBig}
      isLineTitle={card.isLineTitle}
      then={
        card.then && (
          // the wide share image keeps its text column left-aligned
          <div className={cx("flex w-full flex-col gap-12", isWide ? "items-start" : "items-center", anim(animate, 2))}>
            <Title size={card.then.leadSize ?? "small"}>{card.then.lead}</Title>
            <BigValue size="medium" isGain={card.then.isGain}>
              {card.then.usd && hideUsd ? HIDDEN_USD : card.then.value}
            </BigValue>
          </div>
        )
      }
      picture={card.picture && <PictureView picture={card.picture} hideUsd={hideUsd} animate={animate} />}
      value={
        <div className={cx("w-full", count.hasCounted && count.isDone && "wrapped-pop")}>
          <BigValue size={card.valueSize} isGain={card.isGain} className={counted ? "tabular-nums" : undefined}>
            {(card.usd && hideUsd ? HIDDEN_USD : value)
              .split("\n")
              .flatMap((part, i) => (i ? [<br key={i} />, part] : [part]))}
          </BigValue>
        </div>
      }
      line={line}
      extra={card.stats && <StatGrid stats={card.stats} hideUsd={hideUsd} />}
      comparison={card.comparison}
      isStrip={isStripPicture(card.picture)}
      animate={animate}
    />
  );
}

// ---------- Guess reveal (and the plain version of every guess card) ----------
// a slider guess within this share of the range is "spot on" or "close"
const SPOT_ON = 0.03;
const CLOSE = 0.12;

// Graded result lines (PM feedback 3 point 3: "exactly right, close, far off" instead of "Plot twist!" three times).
// Numbers: right within 3% of the range, close within 12%, far beyond. Ranges: the right bucket is right, its
// neighbour is close, any other is far. This or that and one of four have no distance, so a wrong pick is just wrong.
type Grade = "right" | "close" | "far" | "wrong";

function getGrade(card: GuessCard, answer: Answer | undefined): Grade | undefined {
  if (!answer || answer.kind === "skipped" || card.isPlain) return undefined;
  if (answer.kind === "number") {
    if (card.answerNumber === undefined) return undefined;
    const diff = Math.abs(answer.value - card.answerNumber) / ((card.max ?? 100) - (card.min ?? 0));
    // 2026-12-14 Figma (02 answers): with the card's own lines only the exact number is right (118 for 121 is
    // "So close!"), so the confetti and the line agree
    const isRight = card.results ? diff === 0 : diff <= SPOT_ON;
    return isRight ? "right" : diff <= CLOSE ? "close" : "far";
  }
  if (answer.id === card.answerId) return "right";
  if (card.guessKind !== "range") return "wrong";
  const ids = card.options?.map((o) => o.id) ?? [];
  return Math.abs(ids.indexOf(answer.id) - ids.indexOf(card.answerId ?? "")) === 1 ? "close" : "far";
}

// Each grade has a few ways to say it, used in story order, so no line repeats in one story. The PM's words come
// first. "Exactly right!" only for an exact guess, which needs no "You said" (the reveal shows it). Two sentences
// keep their periods (pm-lessons).
const WORDS: Record<Grade, string[]> = {
  right: ["Exactly right!", "Spot on!", "Nailed it!", "You got it!", "Right on!", "Bang on!"],
  close: ["Close!", "So close!", "Almost!"],
  far: ["Far off.", "Way off.", "Not even close."],
  wrong: ["Not this time.", "Missed it.", "Nope.", "Surprise!"],
};
// 2026-12-14 Figma (05 Win rate, far answer): a range guess far above the real one is "A little optimistic."
const FAR_ABOVE = "A little optimistic.";
// a wrong Bull or bear (or Paid me or cost me) pick is simply the other way round
const WRONG_TWO_WAY = ["Other way round.", ...WORDS.wrong];

export function getResultLines(cards: StoryCard[], answers: Record<string, Answer>) {
  const used = new Set<string>();
  const lines: Record<string, string> = {};
  for (const card of cards) {
    if (card.kind !== "guess") continue;
    const answer = answers[card.id];
    const grade = getGrade(card, answer);
    if (!grade || !answer || answer.kind === "skipped") continue;
    const isExact = answer.kind === "option" ? grade === "right" : answer.value === card.answerNumber;
    const ids = card.options?.map((o) => o.id) ?? [];
    const isFarAbove =
      grade === "far" &&
      answer.kind === "option" &&
      ids.indexOf(answer.id) > ids.indexOf(card.answerId ?? "") &&
      !used.has(FAR_ABOVE);
    const pool = (
      isFarAbove ? [FAR_ABOVE] : grade === "wrong" && card.guessKind === "thisOrThat" ? WRONG_TWO_WAY : WORDS[grade]
    ).filter((word) => isExact || word !== "Exactly right!");
    const word = pool.find((w) => !used.has(w)) ?? pool[used.size % pool.length];
    const guess =
      answer.kind === "number"
        ? `You said ${formatCount(answer.value)}`
        : `You picked ${(() => {
            const option = card.options?.find((o) => o.id === answer.id);
            return option?.spoken ?? option?.label ?? answer.id;
          })()}`;
    const own = getOwnLine(card, answer, grade);
    if (own) {
      lines[card.id] = own;
      continue;
    }
    used.add(word);
    // 2026-12-15 design review (Figma 07 "Other way round."): the verdict sits on its own line, the guess under it,
    // like the cards' own lines ("Close!\nYou picked 5.")
    lines[card.id] = isExact ? word : `${word}\n${guess}.`;
  }
  return lines;
}

// 2026-12-14 Figma (02, 05, 06 answers): a card's own line for this grade, with the guess and the answer filled
// in ("So close!\nYou said 110."); undefined = use the shared lines
function getOwnLine(card: GuessCard, answer: Answer, grade: Grade) {
  const copy = card.results;
  if (!copy || answer.kind === "skipped") return undefined;
  const ids = card.options?.map((o) => o.id) ?? [];
  const isAbove =
    answer.kind === "number"
      ? answer.value > (card.answerNumber ?? 0)
      : ids.indexOf(answer.id) > ids.indexOf(card.answerId ?? "");
  const line =
    grade === "far"
      ? (isAbove ? copy.farAbove : copy.farBelow) ?? copy.far
      : copy[grade as "right" | "close" | "wrong"];
  const text = typeof line === "string" ? line : line?.[card.answerId ?? ""];
  if (!text) return undefined;
  const label = (id?: string) => card.options?.find((o) => o.id === id)?.label ?? id ?? "";
  const guess = answer.kind === "number" ? formatCount(answer.value) : label(answer.id);
  const answerLabel = label(card.answerId);
  return (
    text
      .replace("{guess}", guess)
      .replace("{answer}", answerLabel)
      // "a Explorer" → "an Explorer"; "point to a:" before the big "Explorer" → "point to an:"
      .replace(/\ba ([AEIOU])/g, "an $1")
      .replace(/\ba:$/, /^[AEIOU]/.test(answerLabel) ? "an:" : "a:")
  );
}

// ---------- Guess score (fix 5 decision 3, PM feedback 3 point 7: "You knew yourself 3 of 5") ----------
// Every real guess in the story counts when its line says right or close: one rule for numbers and ranges.
// A skipped guess counts as not known.
export type GuessScore = { known: number; total: number };

// 2026-12-14: a right guess gets the pixel confetti (StoryOverlay)
export function isRightGuess(card: GuessCard, answer: Answer | undefined) {
  return getGrade(card, answer) === "right";
}

function isKnown(card: GuessCard, answer: Answer | undefined) {
  const grade = getGrade(card, answer);
  return grade === "right" || grade === "close";
}

// 0 of 5 stays light instead of hiding the score: Socrates knew that he knew nothing
const SOCRATES_LINE = "You know that you know nothing";

// "3 of 5" never breaks across lines (no split numbers)
export const formatScore = (score: GuessScore) => `${score.known}\u00A0of\u00A0${score.total}`;
// a perfect score is matched, any other is beaten
export const getDareVerb = (score: GuessScore) => (score.known === score.total ? "match" : "beat");

export function getGuessScore(cards: StoryCard[], answers: Record<string, Answer>): GuessScore | undefined {
  const guesses = cards.filter((c): c is GuessCard => c.kind === "guess" && !c.isPlain);
  if (!guesses.length) return undefined;
  return { known: guesses.filter((c) => isKnown(c, answers[c.id])).length, total: guesses.length };
}

// Option A: one row on the closing card, built like the trader type row above it (small label, then the value).
// The dare itself is the button, so the row doesn't repeat it.
export function ScoreRow({
  score,
  size = "story",
  className,
}: {
  score: GuessScore;
  size?: "story" | "wide";
  className?: string;
}) {
  const isWide = size === "wide";
  const isMine = useContext(MyFormContext);
  return (
    // 2026-12-15 Figma (Closing): on the story card the row is centred, with no picture
    <div className={cx("flex w-full items-center gap-14", !isWide && "justify-center text-center", className)}>
      {isWide && (
        <span className="text-[#FAFAFA]">
          <PixelGlyph name="socrates" size={40} />
        </span>
      )}
      <div className={cx("flex min-w-0 flex-col gap-2", !isWide && "items-center")}>
        <p className="text-[12px] font-medium uppercase leading-[16px] tracking-[0.08em] text-white/70">Guess score</p>
        <p
          className={cx(
            "font-medium text-[#FAFAFA]",
            isWide ? "text-[18px] leading-[24px]" : "text-[20px] leading-[24px]"
          )}
        >
          {/* 2026-12-14 Figma (18 Closing) */}
          {isMine ? "I know myself" : "You know yourself"}: {`${score.known}\u00A0out\u00A0of\u00A0${score.total}`}.
          <br />
          {/* 2026-12-16 PM feedback 6.10: on the share image the friend reading it is dared ("Can you beat that?");
              the story keeps asking the trader about their friends */}
          {isMine ? `Can you ${getDareVerb(score)} that?` : "Do your friends..?"}
        </p>
        {score.known === 0 && (
          <p className={cx("text-white/70", isWide ? "text-[14px] leading-[20px]" : "text-[16px] leading-[22px]")}>
            {isMine ? toMyForm(SOCRATES_LINE) : SOCRATES_LINE}
          </p>
        )}
      </div>
    </div>
  );
}

// Option B: its own card before the closing card
export function ScoreContent({ score, animate }: { score: GuessScore; animate?: boolean }) {
  const isMine = useContext(MyFormContext);
  const line = score.known === 0 ? SOCRATES_LINE : "Guesses you got right";
  return (
    <CardBody
      layout="center"
      tag="Know thyself"
      picture={
        <span className="text-[#FAFAFA]">
          <PixelGlyph name="socrates" size={136} />
        </span>
      }
      value={<BigValue>{formatScore(score)}</BigValue>}
      line={isMine ? toMyForm(line) : line}
      animate={animate}
    />
  );
}

export function RevealContent({
  tag,
  reveal,
  result,
  guess,
  hideUsd,
  animate,
}: {
  tag: string;
  reveal: Reveal;
  result?: string;
  // slider guesses: the trader's guess, pinned on the picture
  guess?: number;
  hideUsd?: boolean;
  animate?: boolean;
}) {
  const isWide = useContext(WideContext);
  const isWideShare = useContext(WideShareContext);
  // the plain version (no guess) of 09 Toolkit: the four tools as tiles, the answer lit (Figma design, 2026-12-10)
  if (reveal.tiles && !isWide) {
    return (
      <div className="flex flex-col items-center gap-24 text-center [@container_(max-height:820px)]:gap-16">
        <Title size="small" className={result ? cx(animate && "wrapped-pop") : anim(animate)}>
          {withBreaks(result ?? reveal.lead)}
        </Title>
        <AnswerTiles {...reveal.tiles} animate={animate} />
        {reveal.comparison && <Chip className={anim(animate, 3)}>{reveal.comparison}</Chip>}
      </div>
    );
  }
  const isCenter = reveal.layout === "center";
  // 2026-12-16 design review (Figma 06 wide share card): the bull or bear on the left, the words and the split bar
  // left-aligned beside it
  if (isWideShare && reveal.icon) {
    return (
      <div className="flex items-center gap-16">
        <VisualView visual={reveal.icon} size={272} />
        <div className="flex w-[342px] shrink-0 flex-col items-start gap-16 text-left">
          <Title>{withBreaks(result ?? reveal.lead)}</Title>
          <BigValue size={reveal.valueSize} isGain={reveal.isGain}>
            {reveal.usd && hideUsd ? HIDDEN_USD : reveal.value}
          </BigValue>
          {reveal.picture && <PictureView picture={reveal.picture} hideUsd={hideUsd} />}
        </div>
      </div>
    );
  }
  const picture = reveal.picture ? (
    <PictureView picture={reveal.picture} guess={guess} hideUsd={hideUsd} animate={animate} />
  ) : reveal.visual ? (
    <VisualView visual={reveal.visual} size={isCenter ? 136 : reveal.visual.type === "glyph" ? 80 : 64} />
  ) : undefined;
  return (
    <CardBody
      layout={reveal.layout ?? (reveal.visual ? "pictureFirst" : "valueFirst")}
      // the result line names the card, so the tag shows only on the plain version (no guess), unless a lead does
      tag={result || reveal.lead || reveal.isTagless ? undefined : tag}
      result={result}
      lead={reveal.lead}
      picture={picture}
      value={
        <BigValue size={reveal.valueSize} isGain={reveal.isGain}>
          {reveal.usd && hideUsd ? HIDDEN_USD : reveal.value}
        </BigValue>
      }
      line={result && reveal.isLinePlainOnly ? "" : reveal.line}
      comparison={reveal.comparison}
      isComparisonTag={reveal.isComparisonTag}
      isStrip={isStripPicture(reveal.picture)}
      icon={reveal.icon && <VisualView visual={reveal.icon} size={112} />}
      animate={animate}
    />
  );
}

// The answer among the options, as the guess tiles (09 Toolkit): the answer white, its note under the name
function AnswerTiles({
  options,
  answerId,
  answerNote,
  animate,
}: {
  options: GuessOption[];
  answerId: string;
  answerNote?: string;
  animate?: boolean;
}) {
  return (
    <div className={cx("grid w-full grid-cols-2 gap-8", anim(animate, 1))}>
      {options.map((option) => {
        const isAnswer = option.id === answerId;
        return (
          <div
            key={option.id}
            className={cx(
              "flex min-h-[138px] flex-col items-center justify-center gap-4 rounded-24 border px-20 py-12 text-center text-[18px] font-medium leading-[24px]",
              // 2026-12-10 Figma design (05 win rate guess): slider-blue hairline + soft inner glow, see .wrapped-ring-guess
              isAnswer ? "wrapped-tile-lit" : "wrapped-ring-guess bg-[#08134E] text-[#DCE0FF]"
            )}
          >
            <span>{option.label}</span>
            {isAnswer && answerNote && (
              <span className="text-[14px] leading-[18px] text-[#12141B]/70">{answerNote}</span>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ---------- Slider guess (cards 2 and 15) ----------
// 2026-12-10 Figma design (02 days active guess, "use this one"): a 32px pill track (#1A27A8, hairline from #192D9B at
// the top to #44529F at the bottom), a #2D42FC -> #95A2FE fill up to the handle, 15 small #DDE2FF dots at 10%, and a 28px round
// handle (#EEF0FF, #DDE2FF hairline) with three #2D42FC grip lines. No numbers above and no unit under: the question
// names the unit. A see-through native range input on top keeps drag, tap and arrow keys working.
const SLIDER_INSET = 2; // px between the track edge and the fill / handle
const SLIDER_HANDLE = 28; // px
const SLIDER_DOTS = 15;
// the handle centre from the track's left edge; the native thumb (32px, .wrapped-range-hit--pill) sits on the same spot
const handleAt = (share: number) =>
  `calc(${SLIDER_INSET + SLIDER_HANDLE / 2}px + (100% - ${2 * SLIDER_INSET + SLIDER_HANDLE}px) * ${share})`;

function PillSlider({
  label,
  min,
  max,
  value,
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  value: number;
  onChange: (value: number) => void;
}) {
  const share = (value - min) / (max - min);
  // 2026-12-14 design review: the handle swings left and right once when the question opens (.wrapped-nudge), to draw
  // the eye; it stops for good once the slider is touched
  const [isNudging, setIsNudging] = useState(true);

  return (
    // 8px wider than the text column on each side, as in Figma (358px on a 390px screen)
    <div
      className={cx("relative -mx-8 h-32 select-none", isNudging && "wrapped-nudge")}
      onAnimationEnd={(e) => e.animationName === "wrapped-nudge" && setIsNudging(false)}
      onPointerDown={() => setIsNudging(false)}
    >
      <input
        type="range"
        aria-label={label}
        className="wrapped-range-hit wrapped-range-hit--pill peer"
        min={min}
        max={max}
        step={1}
        value={value}
        onKeyDown={() => setIsNudging(false)}
        onChange={(e) => {
          setIsNudging(false);
          onChange(Number(e.target.value));
        }}
      />
      <div aria-hidden className="wrapped-slider-track pointer-events-none absolute inset-0 rounded-full" />
      <div
        aria-hidden
        className="pointer-events-none absolute left-2 top-2 h-28 rounded-full bg-gradient-to-r from-[#2D42FC] to-[#95A2FE]"
        style={{
          width: `calc(${handleAt(share)} + ${SLIDER_HANDLE / 2 - SLIDER_INSET}px + var(--wrapped-nudge, 0px))`,
        }}
      />
      {/* the dot row sits at 10% (Figma design) */}
      <div aria-hidden className="pointer-events-none absolute inset-x-14 top-14 flex justify-between opacity-10">
        {Array.from({ length: SLIDER_DOTS }, (_, i) => (
          <span key={i} className="size-4 rounded-full bg-[#DDE2FF]" />
        ))}
      </div>
      <div
        aria-hidden
        className="pointer-events-none absolute top-2 flex size-28 -translate-x-1/2 items-center justify-center gap-2 rounded-full border border-[#DDE2FF] bg-[#EEF0FF] peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-white"
        style={{ left: `calc(${handleAt(share)} + var(--wrapped-nudge, 0px))` }}
      >
        <span className="h-8 w-1 rounded-[0.5px] bg-[#2D42FC]" />
        <span className="h-8 w-1 rounded-[0.5px] bg-[#2D42FC]" />
        <span className="h-8 w-1 rounded-[0.5px] bg-[#2D42FC]" />
      </div>
    </div>
  );
}

export function SliderInput({
  card,
  value,
  onChange,
}: {
  card: GuessCard;
  value: number;
  onChange: (value: number) => void;
}) {
  const min = card.min ?? 0;
  const max = card.max ?? 100;

  return (
    // the question names the card, so no tag (Figma design, 2026-12-10, card 2)
    <div className="flex flex-col items-center gap-24 text-center [@container_(max-height:820px)]:gap-16">
      <Title size={card.isQuestionCompact ? "compact" : undefined} className="wrapped-in wrapped-d1">
        {withBreaks(card.question)}
      </Title>
      <div className="wrapped-in wrapped-d2 w-full">
        <BigValue size="big">{formatCount(value)}</BigValue>
      </div>
      {/* Figma design: 36px under the number (the 24px gap + 12) */}
      <div data-wrapped-interactive className="wrapped-in wrapped-d3 mt-12 w-full">
        <PillSlider
          label={(card.question ?? "").replace(/\n/g, " ")}
          min={min}
          max={max}
          value={value}
          onChange={onChange}
        />
      </div>
    </div>
  );
}

export function OptionsInput({ card, onPick }: { card: GuessCard; onPick: (id: string) => void }) {
  const options = card.options ?? [];
  // 2026-12-10 Figma design (05 win rate guess): the four ranges sit as 2 x 2 tiles too
  const isTiles = card.guessKind === "oneOfFour" || card.guessKind === "range";
  const isPair = card.guessKind === "thisOrThat";

  return (
    <div className="flex flex-col items-center gap-24 text-center [@container_(max-height:820px)]:gap-16">
      {/* 2026-12-15 Figma (06 guess): the question and its short line sit together, 8 apart */}
      <div className="flex flex-col items-center gap-8">
        <Title size={card.isQuestionCompact ? "compact" : undefined} className="wrapped-in wrapped-d1">
          {withBreaks(card.question)}
        </Title>
        {card.subtitle && (
          // Body 16, "Button light" #DCE0FF, in with the question (Figma 06 Long vs short guess)
          <p className="wrapped-in wrapped-d1 text-[16px] leading-[26px] text-[#DCE0FF]">{card.subtitle}</p>
        )}
      </div>
      <div
        data-wrapped-interactive
        // 2026-12-14 design review: "make appear of such blocks one by one": each option comes in on its own (below)
        className={cx("grid w-full", {
          // 2026-12-10 Figma design (05 win rate guess): 8px between tiles both ways
          "gap-8": isTiles || isPair,
          "gap-y-8": !isTiles && !isPair,
          "grid-cols-2": isTiles || isPair,
          "grid-cols-1": !isTiles && !isPair,
        })}
      >
        {options.map((option, index) => {
          // 2026-12-14 design review: "change the hover for such blocks, e.g. slightly bigger icons": the picture grows 10%
          // on hover (and on keyboard focus)
          const visualHover =
            "inline-flex transition-transform duration-300 ease-out group-hover:scale-110 group-focus-visible:scale-110";
          return (
            <button
              key={option.id}
              type="button"
              data-wrapped-interactive
              onClick={() => onPick(option.id)}
              // one by one, 120 ms apart, starting where the whole grid used to come in (d2, 400 ms)
              style={{ animationDelay: `${400 + index * 120}ms` }}
              className={cx(
                "wrapped-in group relative flex items-center gap-12 border text-left font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-white",
                {
                  "min-h-[52px] rounded-full px-20 py-12 text-[18px] leading-[24px]": !isTiles && !isPair,
                  "min-h-[138px] flex-col justify-center rounded-24 px-20 py-12 text-center text-[22px] leading-[26px]":
                    isPair,
                  "min-h-[138px] flex-col justify-center rounded-24 px-20 py-12 text-center text-[18px] leading-[24px]":
                    isTiles && card.guessKind !== "range",
                  // 2026-12-14 Figma (05 Win rate): the number tiles read at 24
                  "min-h-[138px] flex-col justify-center rounded-24 px-20 py-12 text-center text-[24px] leading-[30px]":
                    isTiles && card.guessKind === "range",
                  // Figma design: solid Midnight Ink tiles, soft periwinkle labels ("Wrapped/Button light"); 2026-12-10
                  // (05 win rate guess): the hairline is a slider-blue gradient with a soft inner glow (.wrapped-ring-guess)
                  // 2026-12-14: no marks after a pick any more (a pick goes straight to the answer)
                  "wrapped-ring-guess bg-[#08134E] text-[#DCE0FF] hover:bg-[#0E1C66]": true,
                }
              )}
            >
              {option.visual && option.visual.type !== "image" && (
                <span className={visualHover}>
                  <VisualView visual={option.visual} size={option.visual.type === "glyph" ? 44 : 36} />
                </span>
              )}
              <span>{option.label}</span>
              {/* Figma design (06 Bull or bear, 2026-12-10): label on top, the 80 x 80 picture under it */}
              {option.visual?.type === "image" && (
                <span className={visualHover}>
                  <VisualView visual={option.visual} size={80} />
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ---------- Heatmap (card 3): one square per day of 2026 ----------
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function levelClass(trades: number) {
  if (trades < 0) return "border border-white/10";
  if (trades === 0) return "bg-white/10";
  if (trades <= 2) return "bg-white/35";
  if (trades <= 5) return "bg-white/60";
  return "bg-[#FAFAFA]";
}

export function HeatmapGrid({
  days,
  highlight,
  animate,
  columns = 4,
}: {
  days: number[];
  highlight?: number;
  animate?: boolean;
  // 6: the wide share image (two rows of six months)
  columns?: 4 | 6;
}) {
  let dayIndex = 0;
  const months = MONTHS.map((label, month) => {
    const first = new Date(Date.UTC(2026, month, 1));
    const length = new Date(Date.UTC(2026, month + 1, 0)).getUTCDate();
    const offset = (first.getUTCDay() + 6) % 7; // Monday first
    const cells = days.slice(dayIndex, dayIndex + length);
    const start = dayIndex;
    dayIndex += length;
    return { label, offset, cells, start };
  });

  return (
    <div
      className={cx("grid w-full gap-x-10 gap-y-8", columns === 6 ? "grid-cols-6" : "grid-cols-4")}
      aria-label="Trading days in 2026"
    >
      {months.map((m, mi) => (
        <div key={m.label} className="flex flex-col gap-4">
          <span className="text-[11px] leading-[14px] text-white/70">{m.label}</span>
          <div className="grid grid-cols-7 gap-[2px]">
            {Array.from({ length: m.offset }, (_, i) => (
              <span key={`o${i}`} />
            ))}
            {m.cells.map((trades, di) => (
              <span
                key={di}
                className={cx(
                  "aspect-square rounded-[2px]",
                  levelClass(trades),
                  animate && "wrapped-cell",
                  // the busiest day (biggest win option B): a ring with a dark gap, over its neighbours
                  m.start + di === highlight && "relative z-[1] shadow-[0_0_0_1.5px_#12141B,0_0_0_3px_#FAFAFA]"
                )}
                style={animate ? { animationDelay: `${mi * 70 + di * 6}ms` } : undefined}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function HeatmapContent({ card, animate }: { card: HeatmapCard; animate?: boolean }) {
  const isWide = useContext(WideContext);
  const isWideShare = useContext(WideShareContext);
  // 2026-12-16 design review (Figma 03 wide share card): the twelve months in two rows of six (the month squares
  // keep their size), the number and its line smaller under them
  if (isWideShare && !isWide) {
    return (
      <div className="flex w-[518px] flex-col items-center gap-12 text-center">
        <HeatmapGrid days={card.days} highlight={card.highlight} columns={6} />
        <ValueBoostContext.Provider value={0.75}>
          <div className="w-full pt-6">
            <BigValue size="small">{card.value}</BigValue>
          </div>
        </ValueBoostContext.Provider>
        <Line className="!text-[12px] !leading-[20px]">{card.line}</Line>
      </div>
    );
  }
  if (isWide) {
    return (
      <WideBody
        head={<Tag>{card.tag}</Tag>}
        value={
          <div className="w-full">
            <BigValue size="small">{card.value}</BigValue>
          </div>
        }
        details={
          <>
            <Line>{card.line}</Line>
            {card.comparison && <Chip>{card.comparison}</Chip>}
          </>
        }
        picture={<HeatmapGrid days={card.days} highlight={card.highlight} />}
      />
    );
  }
  // the grid says what it is, so no tag (Figma design, 2026-12-10, card 3)
  return (
    <div className="flex flex-col items-center gap-16 text-center">
      <HeatmapGrid days={card.days} highlight={card.highlight} animate={animate} />
      <div className="mt-8 w-full">
        <BigValue size="small">{card.value}</BigValue>
      </div>
      <Line>{card.line}</Line>
      {card.comparison && <Chip className="[@container_(max-height:700px)]:hidden">{card.comparison}</Chip>}
    </div>
  );
}

// ---------- Count-up (2026-12-14 design review, card 4 streak: "I want to have here counting animation") ----------
// The number counts up from 0 while it fades in, each step a little slower than the last, then lands with the pop.
// The share image, still shots and reduced motion show the final number.
const COUNT_UP_DELAY_MS = 300;
const COUNT_UP_MS = 1400;

function useCountUp(target: number, animate: boolean | undefined) {
  const reduced = usePrefersReducedMotion();
  const hasCounted = Boolean(animate) && !reduced && !isStillShot && target > 0;
  const [value, setValue] = useState(hasCounted ? 0 : target);
  const [isDone, setIsDone] = useState(!hasCounted);

  useEffect(() => {
    if (!hasCounted) return;
    let frame = 0;
    let shown = 0;
    const start = performance.now() + COUNT_UP_DELAY_MS;
    const tick = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / COUNT_UP_MS));
      // floor, so the last number only shows at the very end, right before the pop
      const next = Math.floor(target * (1 - Math.pow(1 - t, 1.5)));
      if (t < 1) {
        if (next !== shown) playSound("tick", next / target);
        shown = next;
        setValue(next);
        frame = requestAnimationFrame(tick);
      } else {
        playSound("land");
        setValue(target);
        setIsDone(true);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [hasCounted, target]);

  return { value, isDone, hasCounted };
}

// ---------- Ranks drumroll (cards 11, 12) ----------
const DRUMROLL_MS = 2200;
const DRUMROLL_FROM = 68_412;

// sounds (2026-12-14 design review "add sounds"): a tick each time the "Top N%" changes (at most one per 60 ms, rising in
// pitch), then the landing note, or the right-guess chime for a top-10% rank (with its confetti)
const DRUMROLL_TICK_GAP_MS = 60;

function useDrumroll(target: number, animate: boolean | undefined, outOf: number) {
  const reduced = usePrefersReducedMotion();
  const shouldAnimate = Boolean(animate) && !reduced;
  const [value, setValue] = useState(shouldAnimate ? DRUMROLL_FROM : target);
  const [isDone, setIsDone] = useState(!shouldAnimate);

  useEffect(() => {
    if (!shouldAnimate) return;
    let frame = 0;
    let lastPct = 100;
    let lastTickAt = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / DRUMROLL_MS);
      const eased = 1 - Math.pow(1 - t, 4);
      const next = Math.round(DRUMROLL_FROM - (DRUMROLL_FROM - target) * eased);
      setValue(next);
      if (t < 1) {
        const pct = Math.ceil((next / outOf) * 100);
        if (pct !== lastPct && now - lastTickAt >= DRUMROLL_TICK_GAP_MS) {
          playSound("tick", t);
          lastPct = pct;
          lastTickAt = now;
        }
        frame = requestAnimationFrame(tick);
      } else {
        playSound((target / outOf) * 100 <= 10 ? "right" : "land");
        setIsDone(true);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [shouldAnimate, target, outOf]);

  return { value, isDone };
}

// The trader's place among all traders (PM feedback 1). Figma, 2026-12-10: "Top 2%" as the big number (it counts
// down from Top 100%), no tag; the volume ladder sits under the line, days active has no picture
export function RankContent({ card, animate }: { card: RankCard; animate?: boolean }) {
  const isWide = useContext(WideContext);
  const { value, isDone } = useDrumroll(card.rank, animate, card.outOf);
  const progress = Math.min(1, Math.max(0, (DRUMROLL_FROM - value) / (DRUMROLL_FROM - card.rank)));
  const topPct = (card.rank / card.outOf) * 100;
  const shown = isDone ? card.comparison : `Top ${Math.max(1, Math.ceil((value / card.outOf) * 100))}%`;
  const number = (
    <div className={cx("w-full", isDone && animate && "wrapped-pop")}>
      <BigValue size="big">{shown}</BigValue>
    </div>
  );
  const hasLadder = card.rankOf !== "days";

  if (isWide) {
    return (
      <WideBody
        head={null}
        value={number}
        details={<Line>{withBreaks(card.line)}</Line>}
        picture={hasLadder ? <RankSteps topPct={topPct} label={card.comparison} progress={1} isDone /> : undefined}
      />
    );
  }

  return (
    <div className="flex flex-col items-center gap-24 text-center [@container_(max-height:820px)]:gap-16">
      {number}
      <Line className={anim(animate, 1)}>{withBreaks(card.line)}</Line>
      {hasLadder && (
        // 2026-12-15 Figma (11): 48 between the text and the ladder (24 more than the card's gap; 16 more on short phones)
        <div className={cx("mt-24 w-full [@container_(max-height:820px)]:mt-16", anim(animate, 2))}>
          <RankSteps topPct={topPct} label={card.comparison} progress={progress} isDone={isDone} />
        </div>
      )}
    </div>
  );
}

// ---------- Wish thank-you (card 17) ----------
export function WishThanksContent({ text, animate }: { text: string; animate?: boolean }) {
  const isWide = useContext(WideContext);
  const sentLine = useContext(MyFormContext)
    ? "My wish is on its way to GMX's builders"
    : "Your wish is on its way to GMX's builders";
  if (isWide) {
    return (
      <WideBody
        head={<Tag>Wish for 2027</Tag>}
        value={
          <div className="w-full">
            <BigValue size="medium">Thank you</BigValue>
          </div>
        }
        details={<Line>{sentLine}</Line>}
        picture={
          <div className="w-full rounded-16 border border-white/[0.24] bg-white/[0.12] p-16 text-[18px] leading-[24px] text-[#FAFAFA]">
            <p className="break-words">“{text}”</p>
          </div>
        }
      />
    );
  }
  return (
    <div className="flex flex-col items-center gap-24 text-center [@container_(max-height:820px)]:gap-16">
      <Tag className={anim(animate)}>Wish for 2027</Tag>
      <div className={cx("w-full", anim(animate, 1))}>
        <BigValue size="medium">Thank you</BigValue>
      </div>
      <Line className={anim(animate, 2)}>{sentLine}</Line>
      <div
        className={cx(
          "w-full rounded-16 border border-white/[0.24] bg-white/[0.12] p-16 text-[16px] leading-[22px] text-[#FAFAFA]",
          anim(animate, 3)
        )}
      >
        <p className="break-words">“{text}”</p>
      </div>
    </div>
  );
}

// ---------- Closing card: the year in one image ----------
export function ClosingContent({
  card,
  hideUsd,
  score,
  animate,
}: {
  card: ClosingCard;
  hideUsd?: boolean;
  // option A of fix 5 decision 3: the guess score and the dare on the closing card
  score?: GuessScore;
  animate?: boolean;
}) {
  const isWide = useContext(WideContext);
  if (isWide) {
    return (
      <WideBody
        head={<Tag>{card.tag}</Tag>}
        value={
          <div className="flex w-full items-center gap-16">
            <span className="text-[#FAFAFA]">
              <TraderIcon name={card.glyph} size={64} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[12px] font-medium uppercase leading-[16px] tracking-[0.08em] text-white/70">
                Trader type
              </p>
              <BigValue size="title">{card.typeName}</BigValue>
            </div>
          </div>
        }
        details={score ? <ScoreRow score={score} size="wide" /> : null}
        picture={
          <div className="flex w-full flex-col gap-14 rounded-16 border border-white/[0.24] bg-white/[0.12] p-16">
            {card.stats.map((stat) => (
              <div key={stat.label} className="flex items-baseline justify-between gap-12">
                <p className="text-[12px] font-medium uppercase leading-[16px] tracking-[0.08em] text-white/70">
                  {stat.label}
                </p>
                <p className="truncate text-[26px] font-medium leading-[30px] tracking-[-0.01em] text-[#FAFAFA]">
                  {stat.usd && hideUsd ? HIDDEN_USD : stat.value}
                </p>
              </div>
            ))}
          </div>
        }
      />
    );
  }
  return (
    // 2026-12-15 Figma (Closing): all centred, 24 between the rows; the big trader picture over the type, how rare
    // the type is under it, the stats as separate tiles
    <div className="flex flex-col items-center gap-24 text-center [@container_(max-height:820px)]:gap-16">
      <Tag className={anim(animate)}>{card.tag}</Tag>
      <div className={cx("flex w-full flex-col items-center gap-16", anim(animate, 1))}>
        {/* short phones: a smaller picture, so the whole card still fits */}
        <span className="flex size-[191px] items-center justify-center text-[#FAFAFA] [&>*]:size-full [@container_(max-height:740px)]:size-[136px]">
          <TraderIcon name={card.glyph} size={191} />
        </span>
        <div className="flex w-full flex-col items-center gap-16">
          <BigValue size="title">{card.typeName}</BigValue>
          {card.typeNote && (
            <p className="text-[12px] font-medium uppercase leading-[16px] tracking-[0.08em] text-white/70">
              {card.typeNote}
            </p>
          )}
        </div>
      </div>
      <StatTiles stats={card.stats} hideUsd={hideUsd} className={anim(animate, 2)} />
      {score && <ScoreRow score={score} className={anim(animate, 3)} />}
    </div>
  );
}

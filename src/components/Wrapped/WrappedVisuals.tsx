import { Trans } from "@lingui/macro";
import { useLingui } from "@lingui/react";
import cx from "classnames";
import { useMemo } from "react";

import { WrappedTraderType, WrappedTribe } from "domain/wrapped/types";
import { formatWrappedBps, getWrappedLongShortPercents } from "domain/wrapped/wrappedFormat";
import { getTribeLabel } from "domain/wrapped/wrappedLabels";
import { getWrappedHeatmapMonths } from "domain/wrapped/wrappedStory";

import TokenIcon from "components/TokenIcon/TokenIcon";

import bearImg from "img/wrapped/wrapped_bear.png";
import bullImg from "img/wrapped/wrapped_bull.png";
import contrarianImg from "img/wrapped/wrapped_trader_contrarian.png";
import diamondHandsImg from "img/wrapped/wrapped_trader_diamond_hands.png";
import explorerImg from "img/wrapped/wrapped_trader_explorer.png";
import nightOwlImg from "img/wrapped/wrapped_trader_night_owl.png";
import phoenixImg from "img/wrapped/wrapped_trader_phoenix.png";
import scalperImg from "img/wrapped/wrapped_trader_scalper.png";
import sniperImg from "img/wrapped/wrapped_trader_sniper.png";
import touristImg from "img/wrapped/wrapped_trader_tourist.png";
import whaleImg from "img/wrapped/wrapped_trader_whale.png";

const TRADER_TYPE_IMAGES: Record<WrappedTraderType, string> = {
  [WrappedTraderType.Whale]: whaleImg,
  [WrappedTraderType.Sniper]: sniperImg,
  [WrappedTraderType.Scalper]: scalperImg,
  [WrappedTraderType.DiamondHands]: diamondHandsImg,
  [WrappedTraderType.NightOwl]: nightOwlImg,
  [WrappedTraderType.Contrarian]: contrarianImg,
  [WrappedTraderType.Explorer]: explorerImg,
  [WrappedTraderType.Phoenix]: phoenixImg,
  [WrappedTraderType.Tourist]: touristImg,
};

export function WrappedTraderTypeIcon({ type, size }: { type: WrappedTraderType; size: number }) {
  return <img src={TRADER_TYPE_IMAGES[type]} alt="" width={size} height={size} className="shrink-0 object-contain" />;
}

export function WrappedBullBearIcon({ side }: { side: "bull" | "bear" }) {
  return <img src={side === "bull" ? bullImg : bearImg} alt="" width={80} height={80} className="object-contain" />;
}

const TRIBE_TOKENS: Record<WrappedTribe, string[]> = {
  [WrappedTribe.EthMaxi]: ["ETH"],
  [WrappedTribe.BtcMaxi]: ["BTC"],
  [WrappedTribe.AltHunter]: ["SOL", "LINK", "ARB"],
  [WrappedTribe.MemeLord]: ["DOGE", "PEPE", "SHIB"],
  [WrappedTribe.GoldBug]: ["XAUT"],
  [WrappedTribe.RwaExplorer]: ["SPY", "QQQ"],
  [WrappedTribe.BlueChipper]: ["BTC", "ETH"],
};

export function WrappedTribeIcons({ tribe }: { tribe: WrappedTribe }) {
  return (
    <span className="flex items-center">
      {TRIBE_TOKENS[tribe].map((symbol, i) => (
        <TokenIcon key={symbol} symbol={symbol} displaySize={20} className={cx(i > 0 && "-ml-6")} />
      ))}
    </span>
  );
}

export function WrappedTribeGrid({ tribe }: { tribe: WrappedTribe }) {
  return (
    // rows of 3, the 7th tribe centered on a row of its own
    <div className="flex w-full flex-wrap justify-center gap-6">
      {(Object.keys(TRIBE_TOKENS) as WrappedTribe[]).map((item) => (
        <div
          key={item}
          className={cx(
            "flex w-[calc((100%-12px)/3)] flex-col items-start gap-6 rounded-12 border px-10 py-8 text-12",
            item === tribe
              ? "border-[#cfcfd3] bg-[radial-gradient(ellipse_at_30%_20%,#ffffff_0%,#dce0ff_55%,#aab4f5_100%)] text-[#12141b]"
              : "border-[#fafafa1a] bg-[#08134e80] text-[#dce0ff99]"
          )}
        >
          <WrappedTribeIcons tribe={item} />
          {getTribeLabel(item)}
        </div>
      ))}
    </div>
  );
}

export function WrappedHeatmap({ year, days }: { year: number; days: string[] }) {
  const months = useMemo(() => getWrappedHeatmapMonths(year, days), [year, days]);
  const { i18n } = useLingui();
  const monthFormatter = useMemo(
    () => new Intl.DateTimeFormat(i18n.locale || undefined, { month: "short", timeZone: "UTC" }),
    [i18n.locale]
  );

  return (
    <div className="grid w-full grid-cols-4 gap-x-12 gap-y-10">
      {months.map(({ month, cells }) => (
        <div key={month} className="flex flex-col items-center gap-4">
          <span className="text-[10px] text-[#fafafab3]">
            {monthFormatter.format(new Date(Date.UTC(year, month, 1)))}
          </span>
          <div className="grid grid-cols-7 gap-[2px]">
            {cells.map((cell, i) => (
              <span
                key={cell?.day ?? `blank-${i}`}
                className={cx(
                  "size-[8px] rounded-[1px]",
                  cell === null ? "bg-transparent" : cell.isActive ? "bg-[#fafafa]" : "bg-[#fafafa26]"
                )}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

const WAFFLE_SQUARES = 100;

export function WrappedLongShortWaffle({ longShareBps }: { longShareBps: number }) {
  const percents = getWrappedLongShortPercents(longShareBps);

  return (
    <div className="flex w-full flex-col gap-8">
      <div className="grid grid-flow-col grid-cols-[repeat(20,1fr)] grid-rows-5 gap-[3px]">
        {Array.from({ length: WAFFLE_SQUARES }, (_, i) => (
          <span
            key={i}
            className={cx(
              "aspect-square rounded-[1px]",
              i < percents.long ? "bg-[#fafafa]" : "border border-[#fafafa59]"
            )}
          />
        ))}
      </div>
      <div className="flex justify-between text-13">
        <span className="text-[#fafafa]">
          <Trans>Long {percents.long}%</Trans>
        </span>
        <span className="text-[#fafafa99]">
          <Trans>Short {percents.short}%</Trans>
        </span>
      </div>
    </div>
  );
}

function WrappedYouMarker({ children }: { children: React.ReactNode }) {
  return (
    <span className="whitespace-nowrap rounded-full bg-[#fafafa] px-8 py-2 text-[10px] font-medium text-[#12141b]">
      {children}
    </span>
  );
}

const STAIR_COLUMNS = 20;
const STAIR_ROWS = 10;

/** Traders by volume from the top: the columns up to the wallet's rank are lit */
export function WrappedRankStairs({ topBps }: { topBps: number }) {
  const litColumns = Math.max(1, Math.min(STAIR_COLUMNS, Math.ceil((topBps / 10000) * STAIR_COLUMNS)));

  return (
    <div className="relative flex w-full items-end gap-[3px] pt-24">
      {Array.from({ length: STAIR_COLUMNS }, (_, column) => {
        const height = Math.max(1, Math.round(STAIR_ROWS * (1 - column / STAIR_COLUMNS)));

        return (
          <div key={column} className="relative flex flex-1 flex-col gap-[3px]">
            {column === litColumns - 1 && (
              <div className="absolute bottom-full left-0 mb-6">
                <WrappedYouMarker>
                  <Trans>You · Top {formatWrappedBps(topBps, "ceil")}</Trans>
                </WrappedYouMarker>
              </div>
            )}
            {Array.from({ length: height }, (_, row) => (
              <span
                key={row}
                className={cx("aspect-square rounded-[1px]", column < litColumns ? "bg-[#fafafa]" : "bg-[#fafafa40]")}
              />
            ))}
          </div>
        );
      })}
    </div>
  );
}

const SHARE_DOT_COLUMNS = 30;
const SHARE_DOT_ROWS = 10;

/** All GMX volume of the month as dots: the wallet's share is lit */
export function WrappedVolumeShareDots({ shareBps }: { shareBps: number }) {
  const total = SHARE_DOT_COLUMNS * SHARE_DOT_ROWS;
  const lit = Math.max(1, Math.round((shareBps / 10000) * total));

  return (
    <div className="relative w-full">
      <div className="grid grid-cols-[repeat(30,1fr)] gap-[3px]">
        {Array.from({ length: total }, (_, i) => (
          <span key={i} className={cx("aspect-square rounded-full", i < lit ? "bg-[#fafafa]" : "bg-[#fafafa2e]")} />
        ))}
      </div>
      <div className="absolute left-0 top-0 -translate-y-[calc(100%+6px)]">
        <WrappedYouMarker>
          <Trans>You · {formatWrappedBps(shareBps)}</Trans>
        </WrappedYouMarker>
      </div>
    </div>
  );
}

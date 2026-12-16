import { i18n } from "@lingui/core";
import { plural, t } from "@lingui/macro";

import {
  WrappedOrderTool,
  WrappedOtherRankKey,
  WrappedTraderType,
  WrappedTribe,
  type WrappedCards,
  type WrappedDocument,
} from "domain/wrapped/types";
import {
  formatWrappedBps,
  formatWrappedUsd,
  getWrappedLongShortPercents,
  WRAPPED_HIDDEN_USD,
} from "domain/wrapped/wrappedFormat";
import { getToolLabel, getTraderTypeLabel, getTribeLabel } from "domain/wrapped/wrappedLabels";
import { getWrappedWindowDays, WrappedSlideKind } from "domain/wrapped/wrappedStory";

function getTraderTypeRarityLine(type: WrappedTraderType, share: string) {
  switch (type) {
    case WrappedTraderType.Whale:
      return t`Only ${share} of GMX traders are Whales`;
    case WrappedTraderType.Sniper:
      return t`Only ${share} of GMX traders are Snipers`;
    case WrappedTraderType.Scalper:
      return t`Only ${share} of GMX traders are Scalpers`;
    case WrappedTraderType.DiamondHands:
      return t`Only ${share} of GMX traders have Diamond Hands`;
    case WrappedTraderType.NightOwl:
      return t`Only ${share} of GMX traders are Night Owls`;
    case WrappedTraderType.Contrarian:
      return t`Only ${share} of GMX traders are Contrarians`;
    case WrappedTraderType.Explorer:
      return t`Only ${share} of GMX traders are Explorers`;
    case WrappedTraderType.Phoenix:
      return t`Only ${share} of GMX traders are Phoenixes`;
    case WrappedTraderType.Tourist:
      return undefined;
  }
}

function getTribeShareLine(tribe: WrappedTribe, share: string) {
  switch (tribe) {
    case WrappedTribe.EthMaxi:
      return t`${share} of your volume was ETH`;
    case WrappedTribe.BtcMaxi:
      return t`${share} of your volume was BTC`;
    case WrappedTribe.AltHunter:
      return t`${share} of your volume was altcoins`;
    case WrappedTribe.MemeLord:
      return t`${share} of your volume was memecoins`;
    case WrappedTribe.GoldBug:
      return t`${share} of your volume was gold`;
    case WrappedTribe.RwaExplorer:
      return t`${share} of your volume was real-world assets`;
    case WrappedTribe.BlueChipper:
      return t`${share} of your volume was BTC and ETH`;
  }
}

function getToolCountLabel(tool: WrappedOrderTool, count: number) {
  switch (tool) {
    case WrappedOrderTool.StopLoss:
      return plural(count, { one: "# stop-loss", other: "# stop-losses" });
    case WrappedOrderTool.TakeProfit:
      return plural(count, { one: "# take-profit", other: "# take-profits" });
    case WrappedOrderTool.Limit:
      return plural(count, { one: "# limit", other: "# limits" });
    case WrappedOrderTool.Twap:
      return plural(count, { one: "# TWAP", other: "# TWAPs" });
  }
}

function getOtherRankLine(by: WrappedOtherRankKey) {
  switch (by) {
    case WrappedOtherRankKey.DaysActive:
      return t`by days active`;
    case WrappedOtherRankKey.Markets:
      return t`by markets traded`;
    case WrappedOtherRankKey.Streak:
      return t`by longest streak`;
  }
}

export function getMonthLabel(month: string) {
  return new Date(`${month}-01T00:00:00Z`).toLocaleString(i18n.locale || undefined, { month: "long", timeZone: "UTC" });
}

function formatDuration(seconds: number) {
  if (seconds < 3600) {
    return plural(Math.max(1, Math.round(seconds / 60)), { one: "# minute", other: "# minutes" });
  }

  if (seconds < 2 * 86400) {
    return plural(Math.round(seconds / 3600), { one: "# hour", other: "# hours" });
  }

  return plural(Math.round(seconds / 86400), { one: "# day", other: "# days" });
}

function getTraderTypeLine(cards: WrappedCards, formatUsd: (usd: string) => string) {
  const { type, meetsRule, measures } = cards.traderType;

  if (type === WrappedTraderType.Tourist) {
    return t`You came, you looked around. 2027 is the year to stay.`;
  }

  // a type that is only the wallet's top score does not meet its rule, so its numbers would not read as the type
  if (!meetsRule) {
    return t`The trait that stood out most in your year`;
  }

  switch (type) {
    case WrappedTraderType.Whale:
      return measures.averagePositionSizeUsd
        ? t`Your average position was ${formatUsd(measures.averagePositionSizeUsd)}`
        : undefined;
    case WrappedTraderType.Sniper:
      return typeof measures.winRateBps === "number"
        ? t`${formatWrappedBps(measures.winRateBps, "floor")} of your trades closed green`
        : undefined;
    case WrappedTraderType.Scalper:
      return typeof measures.medianHoldSeconds === "number"
        ? t`Half your trades closed within ${formatDuration(measures.medianHoldSeconds)}`
        : undefined;
    case WrappedTraderType.DiamondHands:
      return typeof measures.medianHeldSeconds === "number"
        ? t`Half your positions stayed open for ${formatDuration(measures.medianHeldSeconds)} or more`
        : undefined;
    case WrappedTraderType.NightOwl:
      return typeof measures.nightShareBps === "number"
        ? t`${formatWrappedBps(measures.nightShareBps)} of your trades were between midnight and 6am UTC`
        : undefined;
    case WrappedTraderType.Contrarian:
      return typeof measures.balancingVolumeShareBps === "number"
        ? t`${formatWrappedBps(measures.balancingVolumeShareBps)} of your volume balanced the market`
        : undefined;
    case WrappedTraderType.Explorer:
      return typeof measures.markets === "number"
        ? plural(measures.markets, { one: "You traded # market", other: "You traded # markets" })
        : undefined;
    case WrappedTraderType.Phoenix:
      return measures.pnlLowMonth ? t`You rose again after ${getMonthLabel(measures.pnlLowMonth)}` : undefined;
  }
}

function getTradingAgeLine(age: number) {
  if (age < 30) {
    return t`You trade with young energy`;
  }

  if (age < 45) {
    return t`You trade like a seasoned pro`;
  }

  if (age < 60) {
    return t`You trade like an old hand`;
  }

  return t`You trade like a pension fund`;
}

export type WrappedSlideContent = {
  tag?: string;
  lead?: string;
  value: string;
  valueTone?: "positive";
  caption?: string;
  chip?: string;
  /** a second lead and amount under the value */
  secondary?: { lead: string; value: string };
};

export type WrappedContentContext = {
  document: WrappedDocument;
  cards: WrappedCards;
  /** formats a 30-decimal USD amount, or hides it on a share image */
  formatUsd: (usd: string, opts?: { isSigned?: boolean }) => string;
};

export function createWrappedUsdFormatter(isHidden: boolean): WrappedContentContext["formatUsd"] {
  return isHidden ? (_usd, opts) => (opts?.isSigned ? "+" : "") + WRAPPED_HIDDEN_USD : formatWrappedUsd;
}

/** The text of a slide as it reads once answered, or without a guess; the share images use it too */
export function getWrappedSlideContent(kind: WrappedSlideKind, ctx: WrappedContentContext): WrappedSlideContent {
  const { cards, formatUsd } = ctx;

  switch (kind) {
    case WrappedSlideKind.Volume: {
      const { volumeUsd, trades, showTrades, comparison } = cards.volume;
      const tradesPerDay = trades / getWrappedWindowDays(ctx.document);
      const perDay = tradesPerDay >= 10 ? Math.round(tradesPerDay) : Number(tradesPerDay.toFixed(1));

      return {
        lead: t`You traded`,
        value: formatUsd(volumeUsd),
        caption: showTrades
          ? perDay >= 1
            ? plural(trades, { one: `# trade, about ${perDay} a day`, other: `# trades, about ${perDay} a day` })
            : plural(trades, { one: "# trade", other: "# trades" })
          : undefined,
        chip:
          comparison.show && comparison.beatsBps !== null
            ? t`More volume than ${formatWrappedBps(comparison.beatsBps, "floor")} of GMX traders`
            : undefined,
      };
    }
    case WrappedSlideKind.DaysActive: {
      const { days, comparison } = cards.daysActive;

      return {
        lead: t`You traded on`,
        value: plural(days, { one: "# Day", other: "# Days" }),
        caption:
          comparison.show && comparison.beatsBps !== null
            ? t`More days than ${formatWrappedBps(comparison.beatsBps, "floor")} of GMX traders`
            : undefined,
      };
    }
    case WrappedSlideKind.Heatmap:
      return {
        value: plural(cards.heatmap.days.length, { one: "# square lit", other: "# squares lit" }),
        caption: t`Your ${ctx.document.year} in one grid`,
      };
    case WrappedSlideKind.Streak: {
      const { days, comparison } = cards.streak;

      return {
        tag: t`🔥 Longest streak`,
        value: plural(days, { one: "# Day", other: "# Days" }),
        caption: t`In a row, no days off`,
        chip:
          comparison.show && comparison.beatsBps !== null
            ? t`Longer than ${formatWrappedBps(comparison.beatsBps, "floor")} of GMX traders`
            : undefined,
      };
    }
    case WrappedSlideKind.WinRate: {
      const { winRateBps, comparison } = cards.winRate;

      return {
        lead: t`Your trades that closed green`,
        value: formatWrappedBps(winRateBps ?? 0, "floor"),
        chip:
          comparison.show && comparison.beatsBps !== null
            ? t`Higher than ${formatWrappedBps(comparison.beatsBps, "floor")} of GMX traders`
            : undefined,
      };
    }
    case WrappedSlideKind.LongShort: {
      const longShareBps = cards.longShort.longShareBps ?? 0;
      const isLong = longShareBps >= 5000;
      const percents = getWrappedLongShortPercents(longShareBps);
      const share = `${isLong ? percents.long : percents.short}%`;

      return {
        lead: t`Your positions were`,
        value: isLong ? t`${share} long` : t`${share} short`,
        caption: isLong ? t`A bull at heart` : t`A bear at heart`,
      };
    }
    case WrappedSlideKind.Funding:
      return {
        lead: t`Did funding pay you or cost you?`,
        value: formatUsd(cards.funding.netUsd ?? "0", { isSigned: true }),
        valueTone: "positive",
        caption: t`Earned by being on the right side`,
      };
    case WrappedSlideKind.MarketBalancer:
      return {
        lead: t`You balanced the market`,
        value: plural(cards.marketBalancer.trades ?? 0, { one: "# time", other: "# times" }),
        secondary: { lead: t`and earned`, value: formatUsd(cards.marketBalancer.earnedUsd ?? "0") },
      };
    case WrappedSlideKind.Toolkit: {
      const { tool, shareBps, orders, options } = cards.toolkit;
      const others = options
        .filter((option) => option !== tool && orders[option] > 0)
        .map((option) => getToolCountLabel(option, orders[option]));

      return {
        lead: t`Your go-to tool`,
        value: tool ? getToolLabel(tool) : "",
        caption: shareBps !== null ? t`On ${formatWrappedBps(shareBps)} of your trades` : undefined,
        chip: others.length > 0 ? t`Plus ${others.join(", ")}` : undefined,
      };
    }
    case WrappedSlideKind.ReferralSavings:
      return {
        value: formatUsd(cards.referralSavings.savedUsd ?? "0", { isSigned: true }),
        valueTone: "positive",
        caption: t`Saved in fees with a referral code`,
      };
    case WrappedSlideKind.VolumeRank:
      return {
        value: t`Top ${formatWrappedBps(cards.volumeRank.topBps ?? 0, "ceil")}`,
        caption: t`of GMX traders by volume`,
      };
    case WrappedSlideKind.OtherRank:
      return {
        value: t`Top ${formatWrappedBps(cards.otherRank.topBps ?? 0, "ceil")}`,
        caption: cards.otherRank.by ? getOtherRankLine(cards.otherRank.by) : undefined,
      };
    case WrappedSlideKind.GmxShare: {
      const { month, shareBps } = cards.gmxShare;

      return {
        lead: month ? t`In ${getMonthLabel(month)}, you alone were` : undefined,
        value: formatWrappedBps(shareBps ?? 0),
        caption: t`of GMX volume`,
      };
    }
    case WrappedSlideKind.TraderType: {
      const { type, rarityBps } = cards.traderType;

      return {
        value: getTraderTypeLabel(type),
        caption: getTraderTypeLine(cards, (usd) => formatUsd(usd)),
        chip:
          type === WrappedTraderType.Tourist
            ? t`1 of 9 trader types`
            : rarityBps !== null
              ? getTraderTypeRarityLine(type, formatWrappedBps(rarityBps))
              : undefined,
      };
    }
    case WrappedSlideKind.TradingAge: {
      const age = cards.tradingAge.age ?? 0;

      return {
        lead: t`Your trading age`,
        value: String(age),
        caption: getTradingAgeLine(age),
      };
    }
    case WrappedSlideKind.Tribe: {
      const { tribe, shareBps } = cards.tribe;

      return {
        value: tribe ? getTribeLabel(tribe) : "",
        caption: tribe && shareBps !== null ? getTribeShareLine(tribe, formatWrappedBps(shareBps)) : undefined,
      };
    }
    // the wish has no content of its own: its Share opens the summary
    case WrappedSlideKind.Wish:
    case WrappedSlideKind.Closing:
      return {
        lead: t`My ${ctx.document.year} on GMX`,
        value: getTraderTypeLabel(cards.summary.traderType),
        caption: t`Volume ${formatUsd(cards.summary.volumeUsd)}`,
      };
  }
}

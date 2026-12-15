import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/macro";

import type { Token } from "domain/tokens";

const GOLD = msg`Gold, per troy ounce`;
const SILVER = msg`Silver, per troy ounce`;
const PLATINUM = msg`Platinum, per troy ounce`;
const PALLADIUM = msg`Palladium, per troy ounce`;
const TETHER_GOLD = msg`Tether Gold`;

// Short line shown under a TradFi market name in the market selector.
// Keyed by token symbol; tokens that track the same asset on different networks share a line.
// A TradFi token without an entry shows no subtitle.
const TRADFI_SUBTITLES: Record<string, MessageDescriptor> = {
  GOLD,
  XAU: GOLD,
  SILVER,
  XAG: SILVER,
  PLATINUM,
  XPT: PLATINUM,
  PALLADIUM,
  XPD: PALLADIUM,
  COPPER: msg`Copper, per pound`,
  XAUT: TETHER_GOLD,
  XAUt0: TETHER_GOLD,
  WTIOIL: msg`WTI crude oil, per barrel`,
  BRENTOIL: msg`Brent crude oil, per barrel`,
  NATGAS: msg`Natural gas, per MMBtu`,
  SPY: msg`SPDR S&P 500 ETF`,
  QQQ: msg`Invesco QQQ, Nasdaq-100 ETF`,
  US100: msg`Nasdaq-100 index`,
  EWY: msg`iShares MSCI South Korea ETF`,
  DRAM: msg`Roundhill Memory ETF`,
  ANT: msg`Anthropic`,
  SPCX: msg`SpaceX`,
};

export function getTradfiSubtitle(token: Pick<Token, "symbol" | "categories">): MessageDescriptor | undefined {
  if (!token.categories?.includes("tradfi")) return undefined;

  return TRADFI_SUBTITLES[token.symbol];
}

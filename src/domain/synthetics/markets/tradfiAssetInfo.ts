import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/macro";

import type { Token } from "domain/tokens";

export type TradfiAssetInfo = {
  title: MessageDescriptor;
  text: MessageDescriptor;
};

const GOLD: TradfiAssetInfo = {
  title: msg`Gold`,
  text: msg`Tracks the price of gold per troy ounce, in US dollars.`,
};
const SILVER: TradfiAssetInfo = {
  title: msg`Silver`,
  text: msg`Tracks the price of silver per troy ounce, in US dollars.`,
};
const PLATINUM: TradfiAssetInfo = {
  title: msg`Platinum`,
  text: msg`Tracks the price of platinum per troy ounce, in US dollars.`,
};
const PALLADIUM: TradfiAssetInfo = {
  title: msg`Palladium`,
  text: msg`Tracks the price of palladium per troy ounce, in US dollars.`,
};
const TETHER_GOLD: TradfiAssetInfo = {
  title: msg`Tether Gold`,
  text: msg`A token backed by physical gold. One token equals one troy ounce.`,
};

// Asset info shown in the (i) tooltip next to a TradFi market name in the market selector.
// Keyed by token symbol; tokens that track the same asset on different networks share an entry.
// A TradFi token without an entry shows no icon.
const TRADFI_ASSET_INFO: Record<string, TradfiAssetInfo> = {
  GOLD,
  XAU: GOLD,
  SILVER,
  XAG: SILVER,
  PLATINUM,
  XPT: PLATINUM,
  PALLADIUM,
  XPD: PALLADIUM,
  COPPER: {
    title: msg`Copper`,
    text: msg`Tracks the price of copper per pound, in US dollars.`,
  },
  XAUT: TETHER_GOLD,
  XAUt0: TETHER_GOLD,
  WTIOIL: {
    title: msg`WTI crude oil`,
    text: msg`Tracks the US oil benchmark, per barrel.`,
  },
  BRENTOIL: {
    title: msg`Brent crude oil`,
    text: msg`Tracks Brent crude, the international oil benchmark, per barrel.`,
  },
  NATGAS: {
    title: msg`Natural gas`,
    text: msg`Tracks the price of US natural gas, per MMBtu.`,
  },
  SPY: {
    title: msg`SPDR S&P 500 ETF`,
    text: msg`An ETF that tracks the S&P 500, the 500 largest US companies.`,
  },
  QQQ: {
    title: msg`Invesco QQQ`,
    text: msg`An ETF that tracks the Nasdaq-100, the 100 largest non-financial companies on Nasdaq.`,
  },
  US100: {
    title: msg`Nasdaq-100 index`,
    text: msg`Tracks the index itself, not an ETF: the 100 largest non-financial companies on Nasdaq.`,
  },
  EWY: {
    title: msg`iShares MSCI South Korea ETF`,
    text: msg`An ETF that tracks large South Korean companies, such as Samsung and SK Hynix.`,
  },
  DRAM: {
    title: msg`Roundhill Memory ETF`,
    text: msg`An ETF that tracks companies that make memory chips.`,
  },
  ANT: {
    title: msg`Anthropic`,
    text: msg`Tracks the share price of Anthropic.`,
  },
  SPCX: {
    title: msg`SpaceX`,
    text: msg`Tracks the share price of SpaceX.`,
  },
};

export function getTradfiAssetInfo(token: Pick<Token, "symbol" | "categories">): TradfiAssetInfo | undefined {
  if (!token.categories?.includes("tradfi")) return undefined;

  return TRADFI_ASSET_INFO[token.symbol];
}

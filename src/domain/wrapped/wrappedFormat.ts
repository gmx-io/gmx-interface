import { USD_DECIMALS } from "config/factors";
import { formatAmount, formatAmountHuman } from "lib/numbers";

/** How a $ amount reads when the share image hides amounts */
export const WRAPPED_HIDDEN_USD = "$••••";

const COMPACT_FROM_USD = 10_000n * 10n ** BigInt(USD_DECIMALS);
const MILLION_USD = 1_000_000n * 10n ** BigInt(USD_DECIMALS);

/**
 * $640, $4,210, $24.5k, $1.24m: whole dollars under $10k, a short form above. No space after "$" (unlike formatUsd),
 * as in the campaign art and the hidden $••••
 */
export function formatWrappedUsd(usd: string | bigint, { isSigned = false }: { isSigned?: boolean } = {}) {
  const value = BigInt(usd);
  const abs = value < 0n ? -value : value;
  const sign = isSigned && value > 0n ? "+" : value < 0n ? "-" : "";
  const formatted =
    abs < COMPACT_FROM_USD
      ? formatAmount(abs, USD_DECIMALS, 0, true)
      : formatAmountHuman(abs, USD_DECIMALS, false, abs < MILLION_USD ? 1 : 2);

  return `${sign}$${formatted}`;
}

export type WrappedBpsRounding = "round" | "floor" | "ceil";

/**
 * 5806 → 58%, 80 → 0.8%: a decimal only under 1%. "Top" ranks round up and "more than" comparisons round down,
 * so a rank never reads better than it is and 9950 beaten never reads as 100%. Plain shares never round to 0% or
 * 100% unless they are exactly that
 */
export function formatWrappedBps(bps: number, rounding: WrappedBpsRounding = "round") {
  const percent = bps < 100 ? Math[rounding](bps / 10) / 10 : Math[rounding](bps / 100);

  if (rounding === "round" && bps > 0 && percent === 0) {
    return "0.1%";
  }

  if (rounding === "round" && bps < 10000 && percent === 100) {
    return "99%";
  }

  return `${percent}%`;
}

/** Whole percents that add up to 100; a mixed book never reads as 100% one way */
export function getWrappedLongShortPercents(longShareBps: number) {
  const minLong = longShareBps > 0 ? 1 : 0;
  const maxLong = longShareBps < 10000 ? 99 : 100;
  const long = Math.min(maxLong, Math.max(minLong, Math.round(longShareBps / 100)));

  return { long, short: 100 - long };
}

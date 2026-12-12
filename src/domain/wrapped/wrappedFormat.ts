import { USD_DECIMALS } from "config/factors";
import { formatAmountHuman, formatUsd } from "lib/numbers";

/** How a $ amount reads when the share image hides amounts */
export const WRAPPED_HIDDEN_USD = "$••••";

const COMPACT_FROM_USD = 10_000n * 10n ** BigInt(USD_DECIMALS);
const MILLION_USD = 1_000_000n * 10n ** BigInt(USD_DECIMALS);

/** $640, $4,210, $24.5k, $1.24m: whole dollars under $10k, a short form above */
export function formatWrappedUsd(usd: string | bigint, { isSigned = false }: { isSigned?: boolean } = {}) {
  const value = BigInt(usd);
  const abs = value < 0n ? -value : value;
  const sign = isSigned && value > 0n ? "+" : value < 0n ? "-" : "";
  const formatted =
    abs < COMPACT_FROM_USD
      ? formatUsd(abs, { displayDecimals: 0 })
      : formatAmountHuman(abs, USD_DECIMALS, true, abs < MILLION_USD ? 1 : 2);

  return `${sign}${formatted}`;
}

/** 5806 → 58%, 80 → 0.8%: a decimal only under 1% */
export function formatWrappedBps(bps: number) {
  if (bps < 100) {
    return `${Number((bps / 100).toFixed(1))}%`;
  }

  return `${Math.round(bps / 100)}%`;
}

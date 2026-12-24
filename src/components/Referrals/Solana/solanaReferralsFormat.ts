import { format } from "date-fns";

import { shortenSolanaAddress } from "domain/referrals/solana/solanaAddress";
import { formatAmount } from "lib/numbers";

import { SOLANA_GT_DECIMALS } from "./solanaReferralsTypes";

const ONE_GT = 10n ** BigInt(SOLANA_GT_DECIMALS);

// Same rule as the GT Points page: 2 decimals from 1 GT up, 4 below (small rewards like 0.0003 GT), with separators.
export function formatGt(amount: bigint, { signed = false }: { signed?: boolean } = {}) {
  const abs = amount < 0n ? -amount : amount;
  const decimals = abs !== 0n && abs < ONE_GT ? 4 : 2;
  const sign = amount < 0n ? "−" : signed && amount > 0n ? "+" : "";
  return `${sign}${formatAmount(abs, SOLANA_GT_DECIMALS, decimals, true)} GT`;
}


// Date and time with leading zeros, as asked in the PM review: "08 Nov 2026, 07:23 PM" (dates alone use formatDate)
export function formatReferralDateTime(seconds: number) {
  return format(seconds * 1000, "dd MMM yyyy, hh:mm a");
}

export { shortenSolanaAddress };

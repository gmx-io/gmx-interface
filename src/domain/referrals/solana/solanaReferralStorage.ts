import { getIsSolanaNetworkEnabled } from "config/ab";
import { SOLANA_REFERRAL_CODE_KEY } from "config/localStorage";

import { isValidSolanaReferralCode } from "./solanaReferralCode";

export function getStoredSolanaReferralCode(): string | undefined {
  if (!getIsSolanaNetworkEnabled()) {
    return undefined;
  }

  try {
    const raw = window.localStorage.getItem(SOLANA_REFERRAL_CODE_KEY);
    if (!raw) {
      return undefined;
    }
    const trimmed = raw.trim();
    return isValidSolanaReferralCode(trimmed) ? trimmed : undefined;
  } catch {
    return undefined;
  }
}

export function setStoredSolanaReferralCode(code: string): boolean {
  if (!getIsSolanaNetworkEnabled()) {
    return false;
  }

  const trimmed = code.trim();
  if (!isValidSolanaReferralCode(trimmed)) {
    return false;
  }

  try {
    window.localStorage.setItem(SOLANA_REFERRAL_CODE_KEY, trimmed);
    return true;
  } catch {
    return false;
  }
}

/**
 * Clears the stored Solana referral code only when it still matches `expectedCode`
 * (or unconditionally when `expectedCode` is omitted), avoiding races where another
 * link replaced the stored code while a transaction was in flight.
 */
export function clearStoredSolanaReferralCode(expectedCode?: string): void {
  try {
    if (expectedCode !== undefined) {
      const current = window.localStorage.getItem(SOLANA_REFERRAL_CODE_KEY)?.trim();
      if (current !== expectedCode.trim()) {
        return;
      }
    }
    window.localStorage.removeItem(SOLANA_REFERRAL_CODE_KEY);
  } catch {
    // Ignore storage access errors in restricted browsing modes
  }
}

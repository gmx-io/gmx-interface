import useSWR from "swr";

import { REFERRAL_CODE_KEY } from "config/localStorage";
import { getReferralCodeOwner } from "domain/referrals/hooks";
import { isReferralCodeQueryParam } from "domain/referrals/utils/referralCode";
import { isAddressZero } from "lib/legacy";
import type { ContractsChainId } from "sdk/configs/chains";
import { decodeReferralCode, encodeReferralCode, isReferralCodeHex } from "sdk/utils/referrals";

/**
 * The referral code a visitor's first trade would use: the stored `?ref=` code (AppRoutes stores it and strips it from
 * the address bar before this lazy page renders), shown once ReferralStorage gives it an owner. Unlike
 * `useUserReferralCode` it needs no account, so a visitor who hasn't connected sees it too.
 */
export function useWrappedSharerReferralCode(chainId: ContractsChainId, isEnabled: boolean) {
  const storedCode = window.localStorage.getItem(REFERRAL_CODE_KEY);
  const codeHex =
    isReferralCodeHex(storedCode) && isReferralCodeQueryParam(storedCode) ? encodeReferralCode(storedCode) : undefined;
  const { data: owner } = useSWR(
    isEnabled && codeHex ? ["wrappedSharerReferralCode", chainId, codeHex] : null,
    ([, chainId, code]) => getReferralCodeOwner(chainId, code),
    { refreshInterval: 0, revalidateOnFocus: false, revalidateIfStale: false }
  );

  return codeHex && owner && !isAddressZero(owner) ? decodeReferralCode(codeHex) : undefined;
}

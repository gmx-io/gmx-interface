import { useCallback, useEffect, useMemo, useState } from "react";
import { usePrevious } from "react-use";

import { useAffiliateCodes, useUserReferralCode } from "domain/referrals";
import { getProtocolReferralCodeType } from "domain/referrals/utils/referralCode";
import { useLocalStorageSerializeKey } from "lib/localStorage";
import { userAnalytics } from "lib/userAnalytics";
import { SharePositionActionEvent, SharePositionActionSource } from "lib/userAnalytics/types";
import type { ContractsChainId } from "sdk/configs/chains";

// a lookup that takes longer counts as failed, so an indexer that never answers can't keep sharing disabled
const REFERRAL_CODE_LOOKUP_TIMEOUT_MS = 10_000;

type Params = {
  chainId: ContractsChainId;
  account: string | undefined;
  isOpen: boolean;
  /** null: the caller sends its own analytics events */
  source: SharePositionActionSource | null;
  createdReferralCode?: string | null;
  setCreatedReferralCode?: (code: string | null) => void;
};

export function useShareReferralCodeState({
  chainId,
  account,
  isOpen,
  source,
  createdReferralCode: controlledCreatedReferralCode,
  setCreatedReferralCode: setControlledCreatedReferralCode,
}: Params) {
  const userAffiliateCode = useAffiliateCodes(chainId, account, isOpen);
  const { userReferralCodeString: usedReferralCode, isLoading: isUsedReferralCodeLoading } = useUserReferralCode(
    chainId,
    account
  );
  const [internalCreatedReferralCode, setInternalCreatedReferralCode] = useState<string | null>(null);
  const isCreatedReferralCodeControlled = controlledCreatedReferralCode !== undefined;
  const createdReferralCode = isCreatedReferralCodeControlled
    ? controlledCreatedReferralCode
    : internalCreatedReferralCode;
  const setCreatedReferralCode = setControlledCreatedReferralCode ?? setInternalCreatedReferralCode;
  const [promptedToCreateReferralCode, setPromptedToCreateReferralCode] = useState(false);
  const [isCreateReferralCodeInfoMessageClosed, setIsCreateReferralCodeInfoMessageClosed] = useLocalStorageSerializeKey(
    "is-create-referral-code-info-message-closed",
    false
  );
  const prevIsOpen = usePrevious(isOpen);

  const ownedAffiliateCode = useMemo(() => {
    if (createdReferralCode) {
      return { code: createdReferralCode, success: true };
    }
    return userAffiliateCode;
  }, [createdReferralCode, userAffiliateCode]);
  const hasReferralCode = Boolean(ownedAffiliateCode.code);

  const shareAffiliateCode = useMemo(() => {
    if (!ownedAffiliateCode.success || ownedAffiliateCode.code) {
      return ownedAffiliateCode;
    }

    if (usedReferralCode && !getProtocolReferralCodeType(usedReferralCode)) {
      return { code: usedReferralCode, success: true };
    }

    return { code: null, success: true };
  }, [ownedAffiliateCode, usedReferralCode]);

  const { referralCodeOwnerKind, code } = useMemo(() => {
    if (ownedAffiliateCode.code) {
      return { referralCodeOwnerKind: "created" as const, code: ownedAffiliateCode.code };
    }
    if (shareAffiliateCode.code) {
      return { referralCodeOwnerKind: "used" as const, code: shareAffiliateCode.code };
    }
    return { referralCodeOwnerKind: undefined, code: undefined };
  }, [ownedAffiliateCode.code, shareAffiliateCode.code]);

  const isLookupPending =
    isOpen &&
    !hasReferralCode &&
    (userAffiliateCode.isLoading || (userAffiliateCode.success && isUsedReferralCodeLoading));
  const [isLookupTimedOut, setIsLookupTimedOut] = useState(false);

  useEffect(() => {
    setIsLookupTimedOut(false);
    if (!isLookupPending) return;
    const timer = setTimeout(() => setIsLookupTimedOut(true), REFERRAL_CODE_LOOKUP_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [account, chainId, isLookupPending]);

  // until it ends, a shared link or image would silently miss the code
  const isReferralCodeLoading = isLookupPending && !isLookupTimedOut;
  const isReferralCodeFailed = !hasReferralCode && (userAffiliateCode.isError || (isLookupPending && isLookupTimedOut));

  useEffect(() => {
    if (!isCreatedReferralCodeControlled) {
      setInternalCreatedReferralCode(null);
    }
  }, [account, chainId, isCreatedReferralCodeControlled]);

  useEffect(() => {
    if (userAffiliateCode.code) {
      setCreatedReferralCode(null);
    }
  }, [setCreatedReferralCode, userAffiliateCode.code]);

  useEffect(() => {
    if (prevIsOpen && !isOpen) {
      setPromptedToCreateReferralCode(false);
    }
  }, [prevIsOpen, isOpen]);

  const handleReferralCodeSuccess = useCallback(
    (code: string) => {
      setCreatedReferralCode(code);

      if (source === null) return;

      userAnalytics.pushEvent<SharePositionActionEvent>({
        event: "SharePositionAction",
        data: {
          action: "ReferralCodeCreated",
          source,
          hasReferralCode: true,
        },
      });
    },
    [setCreatedReferralCode, source]
  );

  const handlePromptToCreateReferralCode = useCallback((e: React.MouseEvent<unknown>) => {
    e.preventDefault();
    setPromptedToCreateReferralCode(true);
  }, []);

  const closeCreateReferralCodeInfoMessage = useCallback(() => {
    setIsCreateReferralCodeInfoMessageClosed(true);
  }, [setIsCreateReferralCodeInfoMessageClosed]);

  const shouldShowCreateReferralCard = userAffiliateCode.success && !userAffiliateCode.code && !createdReferralCode;
  const shouldPromptToCreateReferralCode =
    userAffiliateCode.success &&
    !hasReferralCode &&
    !promptedToCreateReferralCode &&
    !isCreateReferralCodeInfoMessageClosed;
  const shouldShowSkipReferralCodeBanner = promptedToCreateReferralCode && !isCreateReferralCodeInfoMessageClosed;

  return {
    shareAffiliateCode,
    hasReferralCode,
    referralCodeOwnerKind,
    code,
    isReferralCodeLoading,
    isReferralCodeFailed,
    shouldShowCreateReferralCard,
    shouldPromptToCreateReferralCode,
    shouldShowSkipReferralCodeBanner,
    closeCreateReferralCodeInfoMessage,
    handleReferralCodeSuccess,
    handlePromptToCreateReferralCode,
  };
}

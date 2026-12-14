import { t, Trans } from "@lingui/macro";
import { useCallback, useMemo, useState } from "react";

import { isSolanaNetwork } from "config/chains";
import { selectClaimsFundingFeesAccruedTotal } from "context/SyntheticsStateContext/selectors/claimsSelectors";
import {
  selectAccount,
  selectChainId,
  selectIsPositionsLoading,
  selectPositionsInfoError,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { useClaimCollateralHistory } from "domain/synthetics/claimHistory";
import { useGmsolFundingClaimedUsd } from "domain/synthetics/claimHistory/useGmsolFundingHistory";
import { useChainId } from "lib/chains";

import { ClaimableCard } from "./ClaimableCard";
import { ClaimableCardUI } from "./ClaimableCardUI";
import { ClaimsHistory } from "./ClaimsHistory";
import { SettleAccruedCard } from "./SettleAccruedCard";
import { AccruedPositionPriceImpactRebateModal } from "../AccruedPositionPriceImpactRebateModal/AccruedPositionPriceImpactRebateModal";
import { ClaimablePositionPriceImpactRebateModal } from "../ClaimablePositionPriceImpactRebateModal/ClaimablePositionPriceImpactRebateModal";
import { ClaimModal } from "../ClaimModal/ClaimModal";
import { SettleAccruedFundingFeeModal } from "../SettleAccruedFundingFeeModal/SettleAccruedFundingFeeModal";

import "./Claims.scss";

const CLAIMS_HISTORY_PREFETCH_SIZE = 100;
const CLAIMS_CARDS_CLASS_NAME = "flex w-full max-lg:flex-col lg:[&>*:not(:last-child)]:border-r-1/2";

type ClaimsProps = {
  isSettling: boolean;
  setIsSettling: (v: boolean) => void;
  setPendingTxns: (txns: any) => void;
  allowedSlippage: number;
};

export function Claims(props: ClaimsProps) {
  const { networkId } = useChainId();
  return isSolanaNetwork(networkId) ? <SolanaFundingClaims /> : <EvmClaims {...props} />;
}

function SolanaFundingClaims() {
  const account = useSelector(selectAccount);
  const fundingFees = useSelector(selectClaimsFundingFeesAccruedTotal);
  const isLoading = useSelector(selectIsPositionsLoading);
  const isSyncing = useSelector((state) => state.globals.positionsInfo.isSyncing);
  const positionsError = useSelector(selectPositionsInfoError);

  const { data: claimedUsd, error: claimedError } = useGmsolFundingClaimedUsd(account);

  const accruedUsd = isLoading || isSyncing || positionsError ? undefined : fundingFees;
  const accruedSections = useMemo(
    () =>
      [
        {
          usd: accruedUsd,
          tooltipText: (
            <Trans>
              Positive funding fees are automatically claimed when you change your position size or adjust collateral.
            </Trans>
          ),
        },
      ] as const,
    [accruedUsd]
  );

  const claimedSections = useMemo(
    () =>
      [
        {
          usd: claimedError ? undefined : claimedUsd,
          showUsdWithoutSign: true,
          tooltipText: (
            <Trans>
              Automatically claimed funding fees in the short token, including markets outside this history.
            </Trans>
          ),
        },
      ] as const,
    [claimedError, claimedUsd]
  );

  return (
    <div className="flex grow flex-col">
      {account && (
        <div className={CLAIMS_CARDS_CLASS_NAME}>
          <ClaimableCardUI title={t`Accrued`} sections={accruedSections} />
          <ClaimableCardUI title={t`Auto Claimed`} sections={claimedSections} />
        </div>
      )}
      <ClaimsHistory isSolana />
    </div>
  );
}

function EvmClaims({ isSettling, setIsSettling, setPendingTxns, allowedSlippage }: ClaimsProps) {
  const chainId = useSelector(selectChainId);
  const account = useSelector(selectAccount);
  const [isClaiming, setIsClaiming] = useState(false);

  const [isAccruedPositionPriceImpactRebateModalVisible, setIsAccruedPositionPriceImpactRebateModalVisible] =
    useState(false);
  const [isClaimablePositionPriceImpactFeesModalVisible, setIsClaimablePositionPriceImpactFeesModalVisible] =
    useState(false);

  const { isLoading } = useClaimCollateralHistory(chainId, {
    pageSize: CLAIMS_HISTORY_PREFETCH_SIZE,
  });

  const handleClaimClick = useCallback(() => setIsClaiming(true), [setIsClaiming]);
  const handleSettleClick = useCallback(() => setIsSettling(true), [setIsSettling]);
  const handleAccruedPositionPriceImpactRebateClick = useCallback(
    () => setIsAccruedPositionPriceImpactRebateModalVisible(true),
    [setIsAccruedPositionPriceImpactRebateModalVisible]
  );
  const handleClaimablePositionPriceImpactFeesClick = useCallback(
    () => setIsClaimablePositionPriceImpactFeesModalVisible(true),
    [setIsClaimablePositionPriceImpactFeesModalVisible]
  );

  const handleSettleCloseClick = useCallback(() => {
    setIsSettling(false);
  }, [setIsSettling]);

  const handleAccruedPositionPriceImpactRebateCloseClick = useCallback(() => {
    setIsAccruedPositionPriceImpactRebateModalVisible(false);
  }, []);

  const handleClaimablePositionPriceImpactFeesCloseClick = useCallback(() => {
    setIsClaimablePositionPriceImpactFeesModalVisible(false);
  }, []);

  const handleClaimModalClose = useCallback(() => {
    setIsClaiming(false);
  }, []);

  return (
    <>
      <ClaimModal isVisible={isClaiming} onClose={handleClaimModalClose} setPendingTxns={setPendingTxns} />
      <SettleAccruedFundingFeeModal
        isVisible={isSettling}
        allowedSlippage={allowedSlippage}
        onClose={handleSettleCloseClick}
      />
      <AccruedPositionPriceImpactRebateModal
        isVisible={isAccruedPositionPriceImpactRebateModalVisible}
        onClose={handleAccruedPositionPriceImpactRebateCloseClick}
      />

      <ClaimablePositionPriceImpactRebateModal
        isVisible={isClaimablePositionPriceImpactFeesModalVisible}
        onClose={handleClaimablePositionPriceImpactFeesCloseClick}
      />

      <div className="flex grow flex-col">
        {account && isLoading && (
          <div className="Claims-loading bg-slate-900">
            <Trans>Loading...</Trans>
          </div>
        )}
        <div className={CLAIMS_CARDS_CLASS_NAME}>
          {account && !isLoading && (
            <SettleAccruedCard
              onSettleClick={handleSettleClick}
              onAccruedPositionPriceImpactRebateClick={handleAccruedPositionPriceImpactRebateClick}
            />
          )}
          {account && !isLoading && (
            <ClaimableCard
              onClaimClick={handleClaimClick}
              onClaimablePositionPriceImpactFeesClick={handleClaimablePositionPriceImpactFeesClick}
            />
          )}
        </div>

        <ClaimsHistory />
      </div>
    </>
  );
}

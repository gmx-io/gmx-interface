import { plural, Plural, t, Trans } from "@lingui/macro";
import { useEffect, useState } from "react";

import { useGtPointsActions } from "domain/gtPoints";
import { helperToast } from "lib/helperToast";

import { AlertInfoCard } from "components/AlertInfo/AlertInfoCard";
import Button from "components/Button/Button";
import Modal from "components/Modal/Modal";
import { SyntheticsInfoRow } from "components/SyntheticsInfoRow";

import { formatGt } from "../gtPointsFormat";
import type { GtStakePosition } from "../gtPointsTypes";
import type { StakeAction } from "./StakePositionsCard";
import { formatLpAmount, formatUsdValue, StakeTokenLabel } from "./StakeTokenLabel";

// Review before confirming: which positions, which amounts, how much GT.
export function StakeReviewModal({ action, onClose }: { action: StakeAction | undefined; onClose: () => void }) {
  const { claimStakingGt, unstakeLp, isSubmitting, actionError, clearError } = useGtPointsActions();
  const [remainingPositions, setRemainingPositions] = useState<GtStakePosition[]>([]);

  useEffect(() => {
    setRemainingPositions(action?.positions ?? []);
    clearError();
  }, [action, clearError]);

  const positions = remainingPositions;
  const totalGt = positions.reduce((sum, position) => sum + position.unclaimedGt, 0n);
  const isClaim = action?.kind === "claim";
  const count = positions.length;

  const confirm = async () => {
    if (!action || isSubmitting || positions.length === 0) return;
    const snapshot = [...positions];
    const ids = snapshot.map((position) => position.id);
    const outcome = isClaim ? await claimStakingGt(ids) : await unstakeLp(ids);

    const confirmedIds = new Set(
      outcome.results.filter((result) => result.status === "confirmed").map((result) => result.itemId)
    );

    if (confirmedIds.size > 0) {
      const confirmedPositions = snapshot.filter((position) => confirmedIds.has(position.id));
      const confirmedGt = confirmedPositions.reduce((sum, position) => sum + position.unclaimedGt, 0n);
      helperToast.success(
        isClaim
          ? t`Claimed ${formatGt(confirmedGt)}`
          : t`Unstaked ${plural(confirmedPositions.length, { one: "# position", other: "# positions" })}`
      );
    }

    if (!outcome.error && confirmedIds.size > 0) {
      onClose();
      return;
    }

    if (confirmedIds.size > 0) {
      setRemainingPositions(snapshot.filter((position) => !confirmedIds.has(position.id)));
    }
  };

  return (
    <Modal
      isVisible={action !== undefined}
      setIsVisible={(isVisible) => {
        if (!isVisible && !isSubmitting) {
          onClose();
        }
      }}
      label={isClaim ? <Trans>Claim GT</Trans> : <Trans>Unstake</Trans>}
    >
      <div className="flex w-[440px] max-w-full flex-col gap-16">
        <div className="flex flex-col gap-12 max-h-[280px] overflow-y-auto">
          {positions.map((position) => (
            <div key={position.id} className="flex items-center justify-between gap-12">
              <StakeTokenLabel token={position.token} size={28} />
              <span className="flex flex-col items-end">
                {isClaim ? (
                  <span className="text-body-medium numbers">{formatGt(position.unclaimedGt)}</span>
                ) : (
                  <>
                    <span className="text-body-medium numbers">{formatLpAmount(position.amount, position.token)}</span>
                    <span className="text-body-small text-typography-secondary numbers">
                      {formatUsdValue(position.initialValueUsd)}
                    </span>
                  </>
                )}
              </span>
            </div>
          ))}
        </div>

        <div className="border-t-1/2 border-slate-600" />

        <SyntheticsInfoRow
          label={isClaim ? <Trans>Total GT</Trans> : <Trans>Unclaimed GT, claimed with the unstake</Trans>}
          value={<span className="font-medium text-typography-primary numbers">{formatGt(totalGt)}</span>}
        />

        {/* Pop-up note in the info box, as in EVM Earn's Claim pop-up */}
        <AlertInfoCard type="info" hideClose>
          {isClaim ? (
            <Trans>Claiming early may reduce your total GT rewards. For maximum rewards, claim when you unstake.</Trans>
          ) : (
            <Trans>
              The tokens go back to your wallet. If you stake them again, the new position starts at 0% APR.
            </Trans>
          )}
        </AlertInfoCard>

        {actionError ? (
          <AlertInfoCard type={actionError.kind === "error" ? "error" : "warning"} hideClose>
            {actionError.message}
          </AlertInfoCard>
        ) : null}

        <Button
          variant="primary-action"
          className="w-full"
          disabled={isSubmitting || count === 0}
          onClick={confirm}
        >
          {isSubmitting ? (
            isClaim ? (
              <Trans>Claiming...</Trans>
            ) : (
              <Trans>Unstaking...</Trans>
            )
          ) : isClaim ? (
            <Trans>Claim {formatGt(totalGt)}</Trans>
          ) : (
            <Plural value={count} one="Unstake # position" other="Unstake # positions" />
          )}
        </Button>
      </div>
    </Modal>
  );
}

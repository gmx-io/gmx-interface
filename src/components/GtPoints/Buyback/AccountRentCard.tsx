import { Plural, t, Trans } from "@lingui/macro";
import { useEffect, useState } from "react";

import { useGtPointsActions } from "domain/gtPoints";
import { formatDate } from "lib/dates";
import { helperToast } from "lib/helperToast";
import { EMPTY_ARRAY } from "lib/objects";

import { AlertInfoCard } from "components/AlertInfo/AlertInfoCard";
import Button from "components/Button/Button";
import Modal from "components/Modal/Modal";
import { SyntheticsInfoRow } from "components/SyntheticsInfoRow";
import StandardTooltip from "components/Tooltip/StandardTooltip";

import { formatSol } from "../gtPointsFormat";
import type { GtRentAccount } from "../gtPointsTypes";

export function AccountRentCard({
  accounts,
  isConnected,
}: {
  accounts: GtRentAccount[] | undefined;
  isConnected: boolean;
}) {
  const [isOpen, setIsOpen] = useState(false);

  if (!isConnected) return null;

  const total = (accounts ?? []).reduce((sum, account) => sum + account.sol, 0n);
  const count = accounts?.length ?? 0;
  const totalSol = formatSol(total);

  return (
    <div className="flex flex-wrap items-center justify-between gap-12 rounded-8 bg-slate-900 p-20">
      <div className="flex flex-col gap-4">
        <StandardTooltip
          variant="iconStroke"
          handle={
            <span className="text-body-medium font-medium text-typography-primary">
              <Trans>Account rent</Trans>
            </span>
          }
          content={t`Each GT sale opens a small Solana account that holds SOL as rent. After the buyback, you can close these accounts and get the SOL back.`}
        />
        <span className="text-body-small text-typography-secondary numbers">
          {accounts === undefined ? (
            <Trans>Not available yet</Trans>
          ) : count === 0 ? (
            <Trans>No rent to claim</Trans>
          ) : (
            <Trans>
              {totalSol} to claim from <Plural value={count} one="# account" other="# accounts" />
            </Trans>
          )}
        </span>
      </div>

      <Button variant="secondary" disabled={count === 0} onClick={() => setIsOpen(true)}>
        <Trans>Claim rent</Trans>
      </Button>

      <ClaimRentModal isVisible={isOpen} setIsVisible={setIsOpen} accounts={accounts ?? EMPTY_ARRAY} total={total} />
    </div>
  );
}

function ClaimRentModal({
  isVisible,
  setIsVisible,
  accounts,
  total,
}: {
  isVisible: boolean;
  setIsVisible: (isVisible: boolean) => void;
  accounts: GtRentAccount[];
  total: bigint;
}) {
  const { claimAccountRent, isSubmitting, actionError, clearError } = useGtPointsActions();

  useEffect(() => {
    if (!isVisible) {
      clearError();
    }
  }, [clearError, isVisible]);

  const claim = async () => {
    if (isSubmitting || accounts.length === 0) return;
    const snapshot = [...accounts];
    const outcome = await claimAccountRent(snapshot.map((account) => account.id));
    const confirmedIds = new Set(
      outcome.results.filter((result) => result.status === "confirmed").map((result) => result.itemId)
    );
    // An account found already closed has no signature: its rent was returned earlier, not by this claim.
    const claimedIds = new Set(
      outcome.results
        .filter((result) => result.status === "confirmed" && result.signature)
        .map((result) => result.itemId)
    );
    if (claimedIds.size > 0) {
      const claimedSol = snapshot
        .filter((account) => claimedIds.has(account.id))
        .reduce((sum, account) => sum + account.sol, 0n);
      helperToast.success(t`Claimed ${formatSol(claimedSol)} of account rent`);
    }
    if (!outcome.error && confirmedIds.size > 0) {
      setIsVisible(false);
    }
  };

  return (
    <Modal
      isVisible={isVisible}
      setIsVisible={(next) => {
        if (!isSubmitting) {
          setIsVisible(next);
        }
      }}
      label={<Trans>Claim account rent</Trans>}
    >
      <div className="flex w-[400px] max-w-full flex-col gap-16">
        <span className="text-body-small text-typography-secondary">
          <Trans>These accounts held your past GT sales. Closing them returns their rent to your wallet.</Trans>
        </span>

        <div className="flex flex-col gap-10 max-h-[260px] overflow-y-auto">
          {accounts.map((account) => (
            <SyntheticsInfoRow
              key={account.id}
              label={t`Sale request · ${formatDate(account.createdAt)}`}
              value={<span className="numbers">{formatSol(account.sol)}</span>}
            />
          ))}
        </div>

        <div className="border-t-1/2 border-slate-600" />

        <SyntheticsInfoRow
          label={<Trans>Total</Trans>}
          value={<span className="font-medium text-typography-primary numbers">{formatSol(total)}</span>}
        />

        {actionError ? (
          <AlertInfoCard type={actionError.kind === "error" ? "error" : "warning"} hideClose>
            {actionError.message}
          </AlertInfoCard>
        ) : null}

        <Button
          variant="primary-action"
          className="w-full"
          disabled={accounts.length === 0 || isSubmitting}
          onClick={claim}
        >
          {isSubmitting ? <Trans>Claiming...</Trans> : <Trans>Claim {formatSol(total)}</Trans>}
        </Button>
      </div>
    </Modal>
  );
}

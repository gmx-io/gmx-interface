import { Trans } from "@lingui/macro";
import { useCallback } from "react";

import { getChainName, type SourceChainId } from "config/chains";
import { useGmxAccountModalOpen, useGmxAccountWithdrawalViewChain } from "context/GmxAccountContext/hooks";
import { useChainId } from "lib/chains";

import { AlertInfoCard } from "components/AlertInfo/AlertInfoCard";
import { ColorfulButtonLink } from "components/ColorfulBanner/ColorfulBanner";
import { useAvailableToTradeAssetSettlementChain } from "components/GmxAccountModal/hooks";

export function GmxAccountTradingPausedNotice({
  className,
  hasWithdrawLink = true,
  onBeforeNavigation,
}: {
  className?: string;
  hasWithdrawLink?: boolean;
  onBeforeNavigation?: () => void;
}) {
  return (
    <AlertInfoCard type="error" className={className} hideClose>
      <Trans>GMX Account trading is paused. This is temporary, and our team is working on it.</Trans>
      {hasWithdrawLink && <WithdrawLink onBeforeNavigation={onBeforeNavigation} />}
    </AlertInfoCard>
  );
}

function WithdrawLink({ onBeforeNavigation }: { onBeforeNavigation?: () => void }) {
  const { chainId } = useChainId();
  const [, setGmxAccountModalOpen] = useGmxAccountModalOpen();
  const [, setWithdrawalViewChain] = useGmxAccountWithdrawalViewChain();
  const { gmxAccountUsd } = useAvailableToTradeAssetSettlementChain();

  const handleWithdraw = useCallback(() => {
    onBeforeNavigation?.();
    // withdrawals to other networks go through the paused relay; the settlement chain one is a wallet transaction
    setWithdrawalViewChain(chainId as SourceChainId);
    setGmxAccountModalOpen("withdraw");
  }, [chainId, onBeforeNavigation, setGmxAccountModalOpen, setWithdrawalViewChain]);

  if (gmxAccountUsd === undefined || gmxAccountUsd <= 0n) {
    return null;
  }

  return (
    <ColorfulButtonLink onClick={handleWithdraw}>
      <Trans>Withdraw to {getChainName(chainId)}</Trans>
    </ColorfulButtonLink>
  );
}

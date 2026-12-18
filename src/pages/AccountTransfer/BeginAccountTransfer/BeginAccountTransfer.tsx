import { Trans, t } from "@lingui/macro";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import useSWR from "swr";
import { getAddress, isAddress, zeroAddress } from "viem";

import { getContract } from "config/contracts";
import { usePendingTxns } from "context/PendingTxnsContext/PendingTxnsContext";
import { getRewardRouterContract } from "domain/stake/rewardRouter";
import { getNeedTokenApprove, useTokensAllowanceData } from "domain/synthetics/tokens";
import { approveTokens } from "domain/tokens";
import { useOrphanTransferState } from "domain/vesting/useOrphanTransferState";
import { useChainId } from "lib/chains";
import { callContract, contractFetcher } from "lib/contracts";
import useWallet from "lib/wallets/useWallet";

import AppPageLayout from "components/AppPageLayout/AppPageLayout";
import Button from "components/Button/Button";
import Checkbox from "components/Checkbox/Checkbox";
import { ColorfulBanner } from "components/ColorfulBanner/ColorfulBanner";
import { getAccountTransfersPausedMessage } from "components/Errors/getContractErrorMessage";
import { showStakingErrorToast } from "components/Errors/stakingToasts";
import Modal from "components/Modal/Modal";
import PageTitle from "components/PageTitle/PageTitle";
import { SwitchToSettlementChainButtons } from "components/SwitchToSettlementChain/SwitchToSettlementChainButtons";

import CheckIcon from "img/ic_check.svg?react";
import CloseIcon from "img/ic_close.svg?react";

function ValidationRow({ isValid, children }: { isValid: boolean; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-4">
      {isValid ? <CheckIcon className="size-16 text-green-text" /> : <CloseIcon className="size-16 text-red-text" />}

      <div>{children}</div>
    </div>
  );
}

export default function BeginAccountTransfer() {
  const { active, signer, account } = useWallet();
  const { chainId } = useChainId();
  const { setPendingTxns } = usePendingTxns();
  const [receiver, setReceiver] = useState("");
  const [isTransferring, setIsTransferring] = useState(false);
  const [isApproving, setIsApproving] = useState(false);
  const [isTransferSubmittedModalVisible, setIsTransferSubmittedModalVisible] = useState(false);
  const [isAffiliateVesterSkipValidation, setIsAffiliateVesterSkipValidation] = useState(false);
  const [isStakingPowerResetAcknowledged, setIsStakingPowerResetAcknowledged] = useState(false);
  let parsedReceiver: string = zeroAddress;
  if (isAddress(receiver)) {
    parsedReceiver = getAddress(receiver);
  }
  const hasValidReceiver = parsedReceiver !== zeroAddress;

  const gmxAddress = getContract(chainId, "GMX");
  const gmxVesterAddress = getContract(chainId, "GmxVester");
  const glpVesterAddress = getContract(chainId, "GlpVester");
  const affiliateVesterAddress = getContract(chainId, "AffiliateVester");
  const rewardRouterAddress = getContract(chainId, "RewardRouterV3");

  const { data: gmxVesterBalance } = useSWR(active && [active, chainId, gmxVesterAddress, "balanceOf", account], {
    fetcher: contractFetcher(signer, "Token"),
  });

  const { data: glpVesterBalance } = useSWR(active && [active, chainId, glpVesterAddress, "balanceOf", account], {
    fetcher: contractFetcher(signer, "Token"),
  });

  const { data: affiliateVesterBalance } = useSWR(
    active && [active, chainId, affiliateVesterAddress, "balanceOf", account],
    {
      fetcher: contractFetcher(signer, "Token"),
    }
  );

  const stakedGmxTrackerAddress = getContract(chainId, "StakedGmxTracker");
  const { data: cumulativeGmxRewards } = useSWR(
    [active, chainId, stakedGmxTrackerAddress, "cumulativeRewards", parsedReceiver],
    {
      fetcher: contractFetcher(signer, "RewardTracker"),
    }
  );

  const bonusGmxTrackerAddress = getContract(chainId, "BonusGmxTracker");
  const { data: cumulativeBonusGmxTrackerRewards } = useSWR(
    [active, chainId, bonusGmxTrackerAddress, "cumulativeRewards", parsedReceiver],
    {
      fetcher: contractFetcher(signer, "RewardTracker"),
    }
  );

  const extendedGmxTrackerAddress = getContract(chainId, "ExtendedGmxTracker");
  const { data: cumulativeExtendedGmxTrackerRewards } = useSWR(
    [active, chainId, extendedGmxTrackerAddress, "cumulativeRewards", parsedReceiver],
    {
      fetcher: contractFetcher(signer, "RewardTracker"),
    }
  );

  const feeGmxTrackerAddress = getContract(chainId, "FeeGmxTracker");
  const { data: cumulativeFeeGmxTrackerRewards } = useSWR(
    [active, chainId, feeGmxTrackerAddress, "cumulativeRewards", parsedReceiver],
    {
      fetcher: contractFetcher(signer, "RewardTracker"),
    }
  );

  const feeGlpTrackerAddress = getContract(chainId, "FeeGlpTracker");
  const { data: cumulativeFeeGlpTrackerRewards } = useSWR(
    [active, chainId, feeGlpTrackerAddress, "cumulativeRewards", parsedReceiver],
    {
      fetcher: contractFetcher(signer, "RewardTracker"),
    }
  );

  const stakedGlpTrackerAddress = getContract(chainId, "StakedGlpTracker");
  const { data: cumulativeGlpRewards } = useSWR(
    [active, chainId, stakedGlpTrackerAddress, "cumulativeRewards", parsedReceiver],
    {
      fetcher: contractFetcher(signer, "RewardTracker"),
    }
  );

  const { data: transferredCumulativeGmxRewards } = useSWR(
    [active, chainId, gmxVesterAddress, "transferredCumulativeRewards", parsedReceiver],
    {
      fetcher: contractFetcher(signer, "Vester"),
    }
  );

  const { data: transferredCumulativeGlpRewards } = useSWR(
    [active, chainId, glpVesterAddress, "transferredCumulativeRewards", parsedReceiver],
    {
      fetcher: contractFetcher(signer, "Vester"),
    }
  );

  const { data: transferredAverageStakedGmx } = useSWR(
    [active, chainId, gmxVesterAddress, "transferredAverageStakedAmounts", parsedReceiver],
    {
      fetcher: contractFetcher(signer, "Vester"),
    }
  );

  const { data: transferredAverageStakedGlp } = useSWR(
    [active, chainId, glpVesterAddress, "transferredAverageStakedAmounts", parsedReceiver],
    {
      fetcher: contractFetcher(signer, "Vester"),
    }
  );

  const { data: receiverGmxVesterBalance } = useSWR([active, chainId, gmxVesterAddress, "balanceOf", parsedReceiver], {
    fetcher: contractFetcher(signer, "Token"),
  });

  const { data: receiverGlpVesterBalance } = useSWR([active, chainId, glpVesterAddress, "balanceOf", parsedReceiver], {
    fetcher: contractFetcher(signer, "Token"),
  });

  const { data: pendingReceiver } = useSWR(
    active && [active, chainId, rewardRouterAddress, "pendingReceivers", account],
    {
      fetcher: contractFetcher(signer, "RewardRouterV3"),
    }
  );

  const orphanTransferState = useOrphanTransferState({
    chainId,
    sender: account,
    receiver: hasValidReceiver ? parsedReceiver : undefined,
  });
  const isTransferPaused = orphanTransferState?.isTransferPaused === true;
  const hasOrphanVaultSession = orphanTransferState?.hasSenderOpenSession === true;
  const isSenderFrozen = orphanTransferState?.isSenderFrozen === true;
  const isReceiverFrozen = orphanTransferState?.isReceiverFrozen === true;
  const hasReceiverUsedOrphanVault = orphanTransferState?.isReceiverFresh === false && !isReceiverFrozen;

  const { tokensAllowanceData: gmxAllowanceData } = useTokensAllowanceData(chainId, {
    spenderAddress: stakedGmxTrackerAddress,
    tokenAddresses: [gmxAddress],
  });
  const gmxAllowance = gmxAllowanceData?.[gmxAddress];

  const { tokensAllowanceData: feeGmxAllowanceData } = useTokensAllowanceData(chainId, {
    spenderAddress: parsedReceiver,
    tokenAddresses: [feeGmxTrackerAddress],
  });

  // the Legacy vault also holds sbfGMX, so the GMX vault reserve is read directly instead of from the sbfGMX balance
  const { data: gmxVesterPairAmount } = useSWR(active && [active, chainId, gmxVesterAddress, "pairAmounts", account], {
    fetcher: contractFetcher(signer, "Vester"),
  });

  const { data: feeGmxTrackerStakedAmount } = useSWR(
    active && [active, chainId, feeGmxTrackerAddress, "stakedAmounts", account],
    {
      fetcher: contractFetcher(signer, "RewardTracker"),
      refreshInterval: 1000,
    }
  );

  const { data: stakedGlpTrackerBalance } = useSWR(
    active && [active, chainId, stakedGlpTrackerAddress, "balanceOf", account],
    {
      fetcher: contractFetcher(signer, "Token"),
    }
  );

  const { data: stakedGlpTrackerStakedAmount } = useSWR(
    active && [active, chainId, stakedGlpTrackerAddress, "stakedAmounts", account],
    {
      fetcher: contractFetcher(signer, "RewardTracker"),
    }
  );

  const needFeeGmxTrackerApproval = useMemo(
    () =>
      Boolean(
        hasValidReceiver &&
          feeGmxTrackerStakedAmount !== undefined &&
          feeGmxAllowanceData &&
          getNeedTokenApprove(feeGmxAllowanceData, feeGmxTrackerAddress, feeGmxTrackerStakedAmount, [])
      ),
    [feeGmxTrackerAddress, feeGmxTrackerStakedAmount, hasValidReceiver, feeGmxAllowanceData]
  );

  const { data: gmxStaked } = useSWR(
    active && [active, chainId, stakedGmxTrackerAddress, "depositBalances", account, gmxAddress],
    {
      fetcher: contractFetcher(signer, "RewardTracker"),
    }
  );

  const { data: claimableGmxRewards } = useSWR(
    active && [active, chainId, extendedGmxTrackerAddress, "claimable", account],
    {
      fetcher: contractFetcher(signer, "RewardTracker"),
    }
  );

  const gmxSpentOnAccept =
    gmxStaked !== undefined && claimableGmxRewards !== undefined ? gmxStaked + 2n * claimableGmxRewards : undefined;
  const needApproval = gmxAllowance !== undefined && gmxSpentOnAccept !== undefined && gmxSpentOnAccept > gmxAllowance;

  const hasVestedGmx = gmxVesterBalance > 0 || gmxVesterPairAmount > 0;
  const hasVestedGlp = glpVesterBalance > 0 || stakedGlpTrackerBalance < stakedGlpTrackerStakedAmount;
  const hasVestedAffiliate = affiliateVesterBalance > 0;
  const receiverGmxStakingValues = [
    cumulativeGmxRewards,
    cumulativeBonusGmxTrackerRewards,
    cumulativeExtendedGmxTrackerRewards,
    cumulativeFeeGmxTrackerRewards,
    transferredCumulativeGmxRewards,
    transferredAverageStakedGmx,
    receiverGmxVesterBalance,
  ];
  const receiverGlpStakingValues = [
    cumulativeGlpRewards,
    cumulativeFeeGlpTrackerRewards,
    transferredCumulativeGlpRewards,
    transferredAverageStakedGlp,
    receiverGlpVesterBalance,
  ];
  const hasStakedGmx = receiverGmxStakingValues.some((value) => value > 0);
  const hasStakedGlp = receiverGlpStakingValues.some((value) => value > 0);
  const isSenderCheckLoading = [
    gmxVesterBalance,
    glpVesterBalance,
    affiliateVesterBalance,
    gmxVesterPairAmount,
    feeGmxTrackerStakedAmount,
    stakedGlpTrackerBalance,
    stakedGlpTrackerStakedAmount,
    gmxStaked,
    claimableGmxRewards,
    gmxAllowance,
    pendingReceiver,
  ].some((value) => value === undefined);
  const isTransferPauseLoading = orphanTransferState === undefined;
  const isReceiverCheckLoading =
    hasValidReceiver &&
    (!feeGmxAllowanceData ||
      orphanTransferState?.isReceiverFresh === undefined ||
      [...receiverGmxStakingValues, ...receiverGlpStakingValues].some((value) => value === undefined));
  const isCheckLoading = isSenderCheckLoading || isReceiverCheckLoading || isTransferPauseLoading;
  const hasPendingReceiver = pendingReceiver && pendingReceiver !== zeroAddress;

  const getError = () => {
    if (!account) {
      return t`Wallet not connected`;
    }
    if (hasVestedGmx) {
      return t`Vested GMX not withdrawn`;
    }
    if (hasVestedGlp) {
      return t`Vested GLP not withdrawn`;
    }
    // validateSender reverts on a frozen sender before an open session
    if (isSenderFrozen) {
      return t`Account restricted`;
    }
    if (hasOrphanVaultSession) {
      return t`Legacy vault not withdrawn`;
    }
    if (!receiver || receiver.length === 0) {
      return t`Enter receiver address`;
    }
    if (!hasValidReceiver) {
      return t`Invalid receiver address`;
    }

    if (hasVestedAffiliate && !isAffiliateVesterSkipValidation) {
      return t`Vested GMX not withdrawn`;
    }

    if (hasStakedGmx || hasStakedGlp) {
      return t`Receiver has staked GMX/GLP`;
    }

    if (isReceiverFrozen) {
      return t`Receiver account is restricted`;
    }

    if (hasReceiverUsedOrphanVault) {
      return t`Receiver has used the Legacy vault`;
    }

    if (parsedReceiver === account) {
      return t`Self-transfer not supported`;
    }

    if (parsedReceiver === pendingReceiver) {
      return t`Transfer already initiated`;
    }
  };

  const isReadyForSbfGmxTokenApproval = !(
    hasVestedGlp ||
    hasVestedGmx ||
    hasOrphanVaultSession ||
    isSenderFrozen ||
    (hasVestedAffiliate && !isAffiliateVesterSkipValidation) ||
    hasStakedGmx ||
    hasStakedGlp ||
    isReceiverFrozen ||
    hasReceiverUsedOrphanVault
  );

  const isPrimaryEnabled = () => {
    const error = getError();
    if (error) {
      return false;
    }
    if (isTransferPaused) {
      return false;
    }
    if (isApproving) {
      return false;
    }
    if (isTransferring) {
      return false;
    }
    if (isCheckLoading) {
      return false;
    }
    if (!isStakingPowerResetAcknowledged) {
      return false;
    }
    return true;
  };

  const getPrimaryText = () => {
    const error = getError();
    if (error) {
      return error;
    }
    if (isTransferPaused) {
      return t`Begin transfer`;
    }
    if (isApproving) {
      return t`Approving...`;
    }
    if (isCheckLoading) {
      return t`Loading...`;
    }
    if (needApproval) {
      return t`Approve GMX`;
    }
    if (needFeeGmxTrackerApproval) {
      if (!isReadyForSbfGmxTokenApproval) {
        return t`Pending transfer approval...`;
      }
      return t`Allow all tokens to transfer to the new account`;
    }
    if (isTransferring) {
      return t`Transferring...`;
    }

    return t`Begin transfer`;
  };

  const onClickPrimary = () => {
    if (needApproval) {
      approveTokens({
        setIsApproving,
        signer,
        tokenAddress: gmxAddress,
        spender: stakedGmxTrackerAddress,
        chainId,
        permitParams: undefined,
        approveAmount: undefined,
        metric: { flow: "accountTransfer" },
      });
      return;
    }

    if (needFeeGmxTrackerApproval && isReadyForSbfGmxTokenApproval) {
      approveTokens({
        setIsApproving,
        signer,
        tokenAddress: feeGmxTrackerAddress,
        spender: parsedReceiver,
        chainId,
        permitParams: undefined,
        approveAmount: feeGmxTrackerStakedAmount,
        metric: { flow: "accountTransfer", hideSpender: true },
      });
      return;
    }

    signalTransfer();
  };

  const signalTransfer = async () => {
    setIsTransferring(true);

    try {
      await callContract(chainId, getRewardRouterContract(chainId, signer), "signalTransfer", [parsedReceiver], {
        sentMsg: t`Transfer submitted`,
        failMsg: t`Transfer failed`,
        setPendingTxns,
        hideErrorMsg: true,
      });
      setIsTransferSubmittedModalVisible(true);
    } catch (error) {
      showStakingErrorToast({ chainId, error, failMsg: t`Transfer failed`, action: "transfer" });
    } finally {
      setIsTransferring(false);
    }
  };

  const completeTransferLink = `/complete_account_transfer/${account}/${parsedReceiver}`;
  const pendingTransferLink = `/complete_account_transfer/${account}/${pendingReceiver}`;

  return (
    <AppPageLayout title={t`Transfer account`}>
      <Modal
        isVisible={isTransferSubmittedModalVisible}
        setIsVisible={setIsTransferSubmittedModalVisible}
        label={t`Transfer submitted`}
      >
        <Trans>Transfer initiated</Trans>
        <br />
        <br />
        <Link className="App-cta" to={completeTransferLink}>
          <Trans>Continue</Trans>
        </Link>
      </Modal>

      <div className="pb-16">
        <PageTitle
          className="md:pl-8"
          title={t`Transfer account`}
          subtitle={
            <Trans>
              Only use this for full account transfers.
              <br />
              This will transfer all your GMX, esGMX, GLP, Multiplier Points and voting power to your new account.
              <br />
              Transfers are only supported if the receiving account has not staked GMX or GLP tokens before.
              <br />
              Transfers are one-way. You cannot transfer staked tokens back to the sending account.
            </Trans>
          }
        />

        {hasPendingReceiver && (
          <div className="Page-description">
            <Trans>
              You have a <Link to={pendingTransferLink}>pending transfer</Link> to {pendingReceiver}
            </Trans>
          </div>
        )}
      </div>

      <div className="mx-auto flex max-w-[700px] flex-col gap-20 rounded-8 bg-slate-900 p-20 md:w-[620px]">
        {isTransferPaused && <ColorfulBanner color="yellow">{getAccountTransfersPausedMessage()}</ColorfulBanner>}
        <div className="flex flex-col gap-8">
          <label className="text-16 font-medium">
            <Trans>Receiver address</Trans>
          </label>
          <div>
            <input type="text" value={receiver} onChange={(e) => setReceiver(e.target.value)} className="text-input" />
          </div>
        </div>
        <div className="flex flex-col gap-8 text-14 font-medium">
          <ValidationRow isValid={!hasVestedGmx}>
            <Trans>Sender has withdrawn all tokens from the GMX vesting vault</Trans>
          </ValidationRow>
          <ValidationRow isValid={!hasVestedGlp}>
            <Trans>Sender has withdrawn all tokens from the GLP vesting vault</Trans>
          </ValidationRow>
          <ValidationRow isValid={!hasVestedAffiliate}>
            <Trans>Sender has withdrawn all tokens from the Affiliate vesting vault</Trans>
          </ValidationRow>
          {orphanTransferState?.isOrphanDesignated && (
            <>
              <ValidationRow isValid={!hasOrphanVaultSession}>
                <Trans>Sender has withdrawn all tokens from the Legacy vesting vault</Trans>
              </ValidationRow>
              <ValidationRow isValid={!isSenderFrozen}>
                <Trans>Sender account is not restricted in the Legacy vesting vault</Trans>
              </ValidationRow>
            </>
          )}
          {hasVestedAffiliate && (
            <>
              <p className="soft-error">
                <Trans>
                  You have esGMX tokens in the Affiliate vault. Withdraw them to transfer to the new account.
                </Trans>
              </p>
              <Checkbox
                className="VestedAffiliate-checkbox"
                isChecked={isAffiliateVesterSkipValidation}
                setIsChecked={setIsAffiliateVesterSkipValidation}
              >
                <span className="text-body-small text-warning-text">
                  <Trans>I do not want to transfer the Affiliate esGMX tokens</Trans>
                </span>
              </Checkbox>
            </>
          )}

          <ValidationRow isValid={!hasStakedGmx}>
            <Trans>Receiver has not staked GMX tokens before</Trans>
          </ValidationRow>
          <ValidationRow isValid={!hasStakedGlp}>
            <Trans>Receiver has not staked GLP tokens before</Trans>
          </ValidationRow>
          {orphanTransferState?.isOrphanDesignated && (
            <>
              <ValidationRow isValid={!hasReceiverUsedOrphanVault}>
                <Trans>Receiver has not used the Legacy vesting vault</Trans>
              </ValidationRow>
              <ValidationRow isValid={!isReceiverFrozen}>
                <Trans>Receiver account is not restricted in the Legacy vesting vault</Trans>
              </ValidationRow>
            </>
          )}

          <Checkbox isChecked={isStakingPowerResetAcknowledged} setIsChecked={setIsStakingPowerResetAcknowledged}>
            <span className="text-body-small text-warning-text">
              <Trans>
                I understand that staking power does not transfer. The receiving wallet will start with zero staking
                power and a fresh historical max.
              </Trans>
            </span>
          </Checkbox>
        </div>

        <SwitchToSettlementChainButtons>
          <Button
            variant="primary-action"
            className="w-full"
            disabled={!isPrimaryEnabled()}
            onClick={() => onClickPrimary()}
          >
            {getPrimaryText()}
          </Button>
        </SwitchToSettlementChainButtons>
      </div>
    </AppPageLayout>
  );
}

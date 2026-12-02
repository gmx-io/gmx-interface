import { autoUpdate, flip, FloatingPortal, offset, shift, useFloating } from "@floating-ui/react";
import { Menu } from "@headlessui/react";
import { t, Trans } from "@lingui/macro";
import cx from "classnames";
import { useMemo, useState } from "react";
import Skeleton from "react-loading-skeleton";
import { Link } from "react-router-dom";
import { zeroAddress } from "viem";

import { getContract } from "config/contracts";
import { usePendingTxns } from "context/PendingTxnsContext/PendingTxnsContext";
import { getRecentAvgWeeklyBuybackGmx } from "domain/buyback/useBuybackChartData";
import { useBuybackWeeklyStats } from "domain/buyback/useBuybackWeeklyStats";
import { useGmxPrice } from "domain/legacy";
import { getRequestableUnstakeAmount, getReservedForVestingAmount } from "domain/stake/unstakeRequests";
import { useSbfGmxBalance } from "domain/stake/useSbfGmxBalance";
import { getUserEstimatedApr, isLoyaltyTrackingActive } from "domain/stake/useStakingPowerData";
import { useTreasuryProjection } from "domain/stake/useTreasuryProjection";
import { useUnstakeRequests } from "domain/stake/useUnstakeRequests";
import { useOrphanVestingData } from "domain/vesting/useOrphanVestingData";
import useVestingData from "domain/vesting/useVestingData";
import type { VestVault } from "domain/vesting/vestingVaults";
import { useChainId } from "lib/chains";
import { StakingProcessedData } from "lib/legacy";
import { formatAmount } from "lib/numbers";
import { sendEarnPortfolioItemClickEvent } from "lib/userAnalytics/earnEvents";
import useWallet from "lib/wallets/useWallet";
import type { StakingPowerResponse } from "sdk/utils/staking/types";

import { AlertInfoCard } from "components/AlertInfo/AlertInfoCard";
import { AmountWithUsdBalance } from "components/AmountWithUsd/AmountWithUsd";
import Button from "components/Button/Button";
import { BuyGmxModal } from "components/BuyGmxModal/BuyGmxModal";
import { VestModal } from "components/Earn/Portfolio/AssetsList/GmxAssetCard/VestModal";
import { UsdValue } from "components/NumericValue/UsdValue";
import { SyntheticsInfoRow } from "components/SyntheticsInfoRow";
import StandardTooltip from "components/Tooltip/StandardTooltip";
import { TooltipContent, TooltipFootnote, TooltipText } from "components/Tooltip/TooltipBlocks";

import ArrowRightIcon from "img/ic_arrow_right.svg?react";
import DownloadIcon from "img/ic_download2.svg?react";
import IncreaseMarketIcon from "img/ic_increasemarket_16.svg?react";
import MenuDotsIcon from "img/ic_menu_dots.svg?react";
import PlusCircleIcon from "img/ic_plus_circle.svg?react";
import ShareIcon from "img/ic_share.svg?react";
import gmxIcon from "img/tokens/ic_gmx.svg";

import { GMX_DAO_LINKS } from "./constants";
import { StakeModal, type StakeModalTab, StakeModalTabConfig } from "./StakeModal";

export function GmxAssetCard({ processedData, hasEsGmx }: { processedData: StakingProcessedData; hasEsGmx: boolean }) {
  const { chainId } = useChainId();
  const { signer, account } = useWallet();
  const { setPendingTxns } = usePendingTxns();
  const { gmxPrice } = useGmxPrice();
  const {
    stakingPowerData,
    projectedRewardGmx: displayProjectedRewardGmx,
    projectedRewardUsd: accumulatedGmxUsd,
    isLoading: isStakingPowerLoading,
  } = useTreasuryProjection(chainId);
  const { data: buybackWeeklyStatsData, isLoading: isBuybackStatsLoading } = useBuybackWeeklyStats(chainId);

  const [isGmxStakeModalVisible, setIsGmxStakeModalVisible] = useState(false);
  const [gmxStakeValue, setGmxStakeValue] = useState("");
  const [gmxUnstakeValue, setGmxUnstakeValue] = useState("");

  const [isEsGmxStakeModalVisible, setIsEsGmxStakeModalVisible] = useState(false);
  const [esGmxStakeModalTab, setEsGmxStakeModalTab] = useState<StakeModalTab>("stake");
  const [esGmxStakeValue, setEsGmxStakeValue] = useState("");
  const [esGmxUnstakeValue, setEsGmxUnstakeValue] = useState("");

  const [isVestModalVisible, setIsVestModalVisible] = useState(false);
  const [vestModalVault, setVestModalVault] = useState<VestVault>();
  const [isBuyModalVisible, setIsBuyModalVisible] = useState(false);

  const { unstakeRequestsData } = useUnstakeRequests(chainId, account);
  const stakedGmxTrackerAddress = getContract(chainId, "StakedGmxTracker");
  const gmxAddress = getContract(chainId, "GMX");
  const esGmxAddress = getContract(chainId, "ES_GMX");

  const sbfGmxBalance = useSbfGmxBalance(chainId, account);
  const { orphanVaultData } = useOrphanVestingData(chainId, account);
  const vestingData = useVestingData(account);

  const reservedAmount = useMemo(
    () =>
      getReservedForVestingAmount({
        stakedAmount: (processedData?.gmxInStakedGmx ?? 0n) + (processedData?.esGmxInStakedGmx ?? 0n),
        sbfGmxBalance,
        vaultPairAmount: (vestingData?.gmxVesterPairAmount ?? 0n) + (orphanVaultData?.reservedAmount ?? 0n),
      }),
    [
      processedData?.esGmxInStakedGmx,
      processedData?.gmxInStakedGmx,
      sbfGmxBalance,
      vestingData?.gmxVesterPairAmount,
      orphanVaultData?.reservedAmount,
    ]
  );

  const requestableUnstakeAmount = useMemo(() => {
    if (
      unstakeRequestsData === undefined ||
      processedData?.gmxInStakedGmx === undefined ||
      processedData?.esGmxInStakedGmx === undefined
    ) {
      return undefined;
    }

    return getRequestableUnstakeAmount({
      stakedAmount: processedData.gmxInStakedGmx + processedData.esGmxInStakedGmx,
      pendingAmount: unstakeRequestsData.pendingAmount,
    });
  }, [processedData?.esGmxInStakedGmx, processedData?.gmxInStakedGmx, unstakeRequestsData]);

  const priceRowValue = gmxPrice === undefined ? "..." : <UsdValue usd={gmxPrice} />;

  const avgWeeklyBuybackGmx = useMemo(
    () => getRecentAvgWeeklyBuybackGmx(buybackWeeklyStatsData),
    [buybackWeeklyStatsData]
  );

  const userEstimatedApr = useMemo(
    () =>
      getUserEstimatedApr({
        avgWeeklyBuybackGmx,
        userStakingPower: stakingPowerData?.cumulativePower,
        totalNetworkStakingPower: stakingPowerData?.totalNetworkPower,
        userStakedGmxAndEsGmx: stakingPowerData?.currentStaked,
      }),
    [
      avgWeeklyBuybackGmx,
      stakingPowerData?.cumulativePower,
      stakingPowerData?.totalNetworkPower,
      stakingPowerData?.currentStaked,
    ]
  );

  const isUserEstimatedAprLoading = Boolean(account) && (isStakingPowerLoading || isBuybackStatsLoading);

  const handleOpenGmxStakeModal = () => {
    sendEarnPortfolioItemClickEvent({ item: "GMX", type: "stake" });
    setIsGmxStakeModalVisible(true);
    setGmxStakeValue("");
  };

  const handleOpenEsGmxStakeModal = () => {
    sendEarnPortfolioItemClickEvent({ item: "esGMX", type: "stake" });
    setEsGmxStakeModalTab("stake");
    setIsEsGmxStakeModalVisible(true);
    setEsGmxStakeValue("");
  };

  const handleUnstakeEsGmx = () => {
    setEsGmxStakeModalTab("unstake");
    setIsEsGmxStakeModalVisible(true);
  };

  const handleOpenVestModal = () => {
    sendEarnPortfolioItemClickEvent({ item: "esGMX", type: "vest" });
    setVestModalVault(undefined);
    setIsVestModalVisible(true);
  };

  // only the GMX vault and the Legacy vault reserve staked tokens; the GMX vault goes first because
  // stopping the Legacy vault restarts its 1-year vesting
  const handleWithdrawVesting = () => {
    const hasGmxVaultReserve = (vestingData?.gmxVesterPairAmount ?? 0n) > 0n;
    const hasOrphanReserve = (orphanVaultData?.reservedAmount ?? 0n) > 0n;

    setIsGmxStakeModalVisible(false);
    setIsEsGmxStakeModalVisible(false);
    setVestModalVault(hasOrphanReserve && !hasGmxVaultReserve ? "orphan" : "gmx");
    setIsVestModalVisible(true);
  };

  const handleOpenBuyModal = () => {
    sendEarnPortfolioItemClickEvent({ item: "GMX", type: "buy" });
    setIsBuyModalVisible(true);
  };

  const gmxStakeConfig: StakeModalTabConfig = useMemo(
    () => ({ maxAmount: processedData?.gmxBalance, value: gmxStakeValue, setValue: setGmxStakeValue }),
    [processedData?.gmxBalance, gmxStakeValue]
  );

  const gmxUnstakeConfig: StakeModalTabConfig = useMemo(
    () => ({ maxAmount: requestableUnstakeAmount, value: gmxUnstakeValue, setValue: setGmxUnstakeValue }),
    [requestableUnstakeAmount, gmxUnstakeValue]
  );

  const esGmxStakeConfig: StakeModalTabConfig = useMemo(
    () => ({ maxAmount: processedData?.esGmxBalance, value: esGmxStakeValue, setValue: setEsGmxStakeValue }),
    [processedData?.esGmxBalance, esGmxStakeValue]
  );

  const esGmxUnstakeConfig: StakeModalTabConfig = useMemo(
    () => ({ maxAmount: requestableUnstakeAmount, value: esGmxUnstakeValue, setValue: setEsGmxUnstakeValue }),
    [requestableUnstakeAmount, esGmxUnstakeValue]
  );

  return (
    <div className="h-full">
      <div className="flex h-full flex-col rounded-8 border-1/2 border-slate-600 bg-slate-950/50 p-16">
        <div className="flex items-start justify-between gap-12">
          <div className="flex items-center gap-12">
            <img src={gmxIcon} alt="GMX" className="size-40" />
            <span className="text-body-large font-medium text-typography-primary">GMX</span>
          </div>
          <GmxAssetCardOptionsDropdown />
        </div>

        <div className="mt-12">
          <span className="text-body-small text-typography-secondary">
            <StandardTooltip
              variant="iconStroke"
              handle={<Trans>Accumulated rewards</Trans>}
              content={
                <TooltipContent>
                  <TooltipText>
                    <Trans>
                      27% of protocol fees are accumulating in the Treasury and will be distributed proportionally to
                      staking power when GMX reaches $90.
                    </Trans>
                  </TooltipText>
                  <TooltipFootnote>
                    <Trans>
                      All projected rewards and estimated distributions are best-effort estimations only. Actual
                      distribution is subject to DAO governance.
                    </Trans>
                  </TooltipFootnote>
                </TooltipContent>
              }
            />
          </span>
          <div className="mt-2">
            {isStakingPowerLoading ? (
              <Skeleton
                baseColor="#B4BBFF1A"
                highlightColor="#B4BBFF1A"
                width={220}
                height={28}
                className="leading-base"
              />
            ) : !stakingPowerData ? (
              <span className="text-h3 font-bold text-typography-secondary">—</span>
            ) : stakingPowerData.treasuryGmxBalance === null ? (
              <span className="text-h3 font-bold text-typography-secondary">
                <Trans>Accumulating...</Trans>
              </span>
            ) : displayProjectedRewardGmx !== undefined ? (
              <span className="text-h3 block font-bold numbers">
                {formatAmount(displayProjectedRewardGmx, 18, 2, true)} GMX{" "}
                {accumulatedGmxUsd !== undefined && (
                  <span className="text-body-medium relative -top-2 whitespace-nowrap font-normal text-typography-secondary">
                    (<UsdValue usd={accumulatedGmxUsd} />)
                  </span>
                )}
              </span>
            ) : (
              <span className="text-h3 font-bold text-typography-secondary">—</span>
            )}
          </div>
          <div className="mt-8">
            <SyntheticsInfoRow
              label={
                <StandardTooltip
                  handle={<Trans>Est. APR</Trans>}
                  content={t`Estimated wallet-specific annualized rate based on the recent GMX buyback pace, your staking power share, and your current staked GMX + esGMX. Actual distribution is subject to DAO governance.`}
                />
              }
              value={
                isUserEstimatedAprLoading ? (
                  <Skeleton
                    baseColor="#B4BBFF1A"
                    highlightColor="#B4BBFF1A"
                    width={50}
                    height={16}
                    className="leading-base"
                  />
                ) : userEstimatedApr !== undefined ? (
                  <span className="numbers">{(userEstimatedApr * 100).toFixed(2)}%</span>
                ) : (
                  "—"
                )
              }
            />
          </div>
        </div>

        <div className="mt-12 border-t-1/2 border-slate-600" />

        <div className="mt-12 flex flex-col gap-8">
          <SyntheticsInfoRow label={<Trans>Price</Trans>} value={priceRowValue} />
        </div>

        <StakingPowerAlerts stakingPowerData={stakingPowerData} />

        <div className="mt-12 border-t-1/2 border-slate-600" />

        <div className="mt-12 flex grow flex-col gap-8">
          <SyntheticsInfoRow
            label={<Trans>Staked GMX</Trans>}
            qa="staked-gmx"
            value={
              <AmountWithUsdBalance
                amount={processedData?.gmxInStakedGmx}
                decimals={18}
                usd={processedData?.gmxInStakedGmxUsd}
                symbol="GMX"
              />
            }
          />
          <SyntheticsInfoRow
            label={<Trans>Wallet GMX</Trans>}
            value={
              <AmountWithUsdBalance
                amount={processedData?.gmxBalance}
                decimals={18}
                usd={processedData?.gmxBalanceUsd}
                symbol="GMX"
              />
            }
          />
          <div className="grow" />
          {stakingPowerData && stakingPowerData.powerResetCount > 0 && (requestableUnstakeAmount ?? 0n) > 0n && (
            <AlertInfoCard type="info">
              <Trans>
                Your staking power was reset{" "}
                {stakingPowerData.powerResetCount === 1 ? "once" : `${stakingPowerData.powerResetCount} times`} due to
                dropping below the 80% loyalty threshold. Power is now accruing again from your current balance.
              </Trans>
            </AlertInfoCard>
          )}
          <div className="grid grid-cols-2 gap-8">
            <Button variant="secondary" onClick={handleOpenGmxStakeModal} className="whitespace-nowrap">
              <DownloadIcon className="size-16 shrink-0" />
              <Trans>Stake GMX</Trans>
            </Button>
            <Button variant="secondary" onClick={handleOpenBuyModal}>
              <PlusCircleIcon className="size-16 shrink-0" />
              <Trans>Buy</Trans>
            </Button>
          </div>
        </div>

        {hasEsGmx && (
          <>
            <div className="mt-12 border-t-1/2 border-slate-600" />
            <div className="mt-12 flex flex-col gap-8">
              <SyntheticsInfoRow
                label={<Trans>Staked esGMX</Trans>}
                value={
                  <AmountWithUsdBalance
                    amount={processedData?.esGmxInStakedGmx}
                    decimals={18}
                    usd={processedData?.esGmxInStakedGmxUsd}
                    symbol="esGMX"
                  />
                }
              />
              <SyntheticsInfoRow
                label={<Trans>Wallet esGMX</Trans>}
                value={
                  <AmountWithUsdBalance
                    amount={processedData?.esGmxBalance}
                    decimals={18}
                    usd={processedData?.esGmxBalanceUsd}
                    symbol="esGMX"
                  />
                }
              />
              <div className="mt-4 grid grid-cols-2 gap-8">
                <Button variant="secondary" onClick={handleOpenEsGmxStakeModal} className="whitespace-nowrap">
                  <DownloadIcon className="size-16 shrink-0" />
                  <Trans>Stake esGMX</Trans>
                </Button>
                <Button variant="secondary" onClick={handleOpenVestModal}>
                  <IncreaseMarketIcon className="size-16 shrink-0" />
                  <Trans>Vest</Trans>
                </Button>
              </div>
            </div>
          </>
        )}
      </div>

      <StakeModal
        isVisible={isGmxStakeModalVisible}
        setIsVisible={setIsGmxStakeModalVisible}
        chainId={chainId}
        signer={signer}
        tokenSymbol="GMX"
        unstakeRequestsData={unstakeRequestsData}
        stakeTokenAddress={gmxAddress}
        stakeFarmAddress={stakedGmxTrackerAddress}
        reservedAmount={reservedAmount}
        initialTab="stake"
        onWithdrawVesting={hasEsGmx ? handleWithdrawVesting : undefined}
        stake={gmxStakeConfig}
        unstake={gmxUnstakeConfig}
        setPendingTxns={setPendingTxns}
        processedData={processedData}
        stakingPowerData={stakingPowerData}
        stakingPowerProjectedRewardsUsd={accumulatedGmxUsd}
      />

      {hasEsGmx && (
        <>
          <StakeModal
            isVisible={isEsGmxStakeModalVisible}
            setIsVisible={setIsEsGmxStakeModalVisible}
            chainId={chainId}
            signer={signer}
            tokenSymbol="esGMX"
            unstakeRequestsData={unstakeRequestsData}
            stakeTokenAddress={esGmxAddress}
            stakeFarmAddress={zeroAddress}
            reservedAmount={reservedAmount}
            initialTab={esGmxStakeModalTab}
            onWithdrawVesting={handleWithdrawVesting}
            stake={esGmxStakeConfig}
            unstake={esGmxUnstakeConfig}
            setPendingTxns={setPendingTxns}
            processedData={processedData}
            stakingPowerData={stakingPowerData}
            stakingPowerProjectedRewardsUsd={accumulatedGmxUsd}
          />
          <VestModal
            isVisible={isVestModalVisible}
            setIsVisible={setIsVestModalVisible}
            processedData={processedData}
            unstakeRequestsData={unstakeRequestsData}
            initialVault={vestModalVault}
            onStakeGmx={handleOpenGmxStakeModal}
            onUnstakeEsGmx={handleUnstakeEsGmx}
          />
        </>
      )}

      <BuyGmxModal isVisible={isBuyModalVisible} setIsVisible={setIsBuyModalVisible} />
    </div>
  );
}

function StakingPowerAlerts({ stakingPowerData }: { stakingPowerData: StakingPowerResponse | undefined }) {
  if (!stakingPowerData) return null;

  const loyaltyActive = isLoyaltyTrackingActive(stakingPowerData.loyaltyTrackingStart);
  const hasPower = stakingPowerData.cumulativePower > 0n;
  const showLoyalty = loyaltyActive && stakingPowerData.loyaltyRatio !== null;

  if (!showLoyalty && !hasPower) return null;

  return (
    <div className="mt-8 flex flex-col gap-8">
      {showLoyalty && (
        <SyntheticsInfoRow
          label={
            <StandardTooltip
              handle={<Trans>Loyalty</Trans>}
              content={t`Your current staked balance relative to your historical max. Dropping below 80% resets your accumulated staking power to zero.`}
            />
          }
          value={
            <span className={cx("numbers", { "text-red-500": stakingPowerData.loyaltyRatio! < 0.85 })}>
              {(Math.min(stakingPowerData.loyaltyRatio!, 1) * 100).toFixed(1)}%
            </span>
          }
        />
      )}
      {hasPower && (
        <>
          <SyntheticsInfoRow
            label={
              <StandardTooltip
                handle={<Trans>Staking power</Trans>}
                content={t`Staking power accrues over time based on your staked GMX balance and determines your share of buyback rewards`}
              />
            }
            value={<span className="numbers">{formatAmount(stakingPowerData.cumulativePower, 18, 0, true)}</span>}
          />
          <SyntheticsInfoRow
            label={
              <StandardTooltip
                handle={<Trans>Staking power share</Trans>}
                content={t`Your share of the total network staking power. Treasury rewards will be distributed proportionally to staking power when GMX reaches $90. All projected rewards are best-effort estimations. Actual distribution is subject to DAO governance.`}
              />
            }
            value={<span className="numbers">{stakingPowerData.userSharePercent.toFixed(3)}%</span>}
          />
        </>
      )}
    </div>
  );
}

function GmxAssetCardOptionsDropdown() {
  const { refs, floatingStyles } = useFloating({
    middleware: [offset(8), flip(), shift()],
    placement: "bottom-end",
    whileElementsMounted: autoUpdate,
  });

  return (
    <Menu>
      <Menu.Button as="div" ref={refs.setReference}>
        <Button variant="secondary" className="w-32 !p-0">
          <MenuDotsIcon className="size-16" />
        </Button>
      </Menu.Button>
      <FloatingPortal>
        <Menu.Items
          as="div"
          ref={refs.setFloating}
          style={floatingStyles}
          className="menu-items max-w-[160px] rounded-8 border-1/2 border-slate-600 bg-slate-900 !pb-0"
        >
          <Menu.Item>
            {() => (
              <a href={GMX_DAO_LINKS.VOTING_POWER} target="_blank" rel="noopener noreferrer" className="menu-item">
                <ShareIcon className="size-16" />
                <p>
                  <Trans>Delegate</Trans>
                </p>
              </a>
            )}
          </Menu.Item>
          <Menu.Item>
            {() => (
              <Link to="/begin_account_transfer" className="menu-item">
                <ArrowRightIcon className="size-16" />
                <p>
                  <Trans>Transfer account</Trans>
                </p>
              </Link>
            )}
          </Menu.Item>
        </Menu.Items>
      </FloatingPortal>
    </Menu>
  );
}

import { t, Trans } from "@lingui/macro";
import { useCallback, useMemo } from "react";
import { useAccount } from "wagmi";

import { ARBITRUM, AVALANCHE, getChainName, getViemChain, type SourceChainId } from "config/chains";
import { DEFAULT_SLIPPAGE_AMOUNT, MAX_EXECUTION_FEE_BUFFER_BPS } from "config/factors";
import { getNetworkFeatures } from "config/features";
import { CHAIN_ID_TO_NETWORK_ICON } from "config/icons";
import { MULTICHAIN_SOURCE_TO_SETTLEMENTS_MAPPING } from "config/multichain";
import { DEFAULT_TIME_WEIGHTED_NUMBER_OF_PARTS } from "config/twap";
import { useGmxAccountSettlementChainId } from "context/GmxAccountContext/hooks";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import { useSubaccountContext } from "context/SubaccountContext/SubaccountContextProvider";
import { SettlementChainWarningContainer } from "domain/multichain/SettlementChainWarningContainer";
import { useEmptyGmxAccounts } from "domain/multichain/useEmptyGmxAccounts";
import { useIsGmxAccountTradingPaused } from "domain/multichain/useIsGmxAccountTradingPaused";
import { useIsOutOfGasPaymentBalance } from "domain/synthetics/express/useIsOutOfGasPaymentBalance";
import { getIsSubaccountActive } from "domain/synthetics/subaccount";
import { getBalanceByBalanceType } from "domain/synthetics/tokens";
import { useTokensDataRequest } from "domain/synthetics/tokens/useTokensDataRequest";
import { TokenBalanceType } from "domain/tokens";
import { useChainId } from "lib/chains";
import { useGasPaymentTokensText } from "lib/gas/useGasPaymentTokensText";
import { EMPTY_ARRAY, getByKey } from "lib/objects";
import { useConnectedEmbeddedWallet } from "lib/wallets/useConnectedEmbeddedWallet";
import { useIsContractAccount, useWalletCanSignTypedData } from "lib/wallets/useWalletSessionChains";
import { getGasPaymentTokens } from "sdk/configs/express";
import { getNativeToken, getWrappedToken } from "sdk/configs/tokens";

import { DropdownSelector } from "components/DropdownSelector/DropdownSelector";
import { ExpressTradingCannotSignBanner } from "components/ExpressTradingCannotSignBanner/ExpressTradingCannotSignBanner";
import { ExpressTradingOutOfGasBanner } from "components/ExpressTradingOutOfGasBanner/ExpressTradingOutOfGasBanner";
import { GasPaymentTokenSelector } from "components/GasPaymentTokenSelector/GasPaymentTokenSelector";
import { MarginDestinationSelector } from "components/MarginDestinationSelector/MarginDestinationSelector";
import { MarginDestinationTooltipContent } from "components/MarginDestinationSelector/MarginDestinationTooltipContent";
import { OldSubaccountWithdraw } from "components/OldSubaccountWithdraw/OldSubaccountWithdraw";
import { OneClickAdvancedSettings } from "components/OneClickAdvancedSettings/OneClickAdvancedSettings";
import { OneClickSessions } from "components/OneClickSessions/OneClickSessions";
import ToggleSwitch from "components/ToggleSwitch/ToggleSwitch";
import { LabelWithTooltip } from "components/Tooltip/LabelWithTooltip";
import { TooltipContent, TooltipReadMore, TooltipText } from "components/Tooltip/TooltipBlocks";

import ExpressIcon from "img/ic_express.svg?react";
import HourGlassIcon from "img/ic_hourglass.svg?react";
import OneClickIcon from "img/ic_one_click.svg?react";

import { Chip, InputSetting, SettingButton, SettingsSection, TradingMode } from "./shared";

interface TradingSettingsProps {
  tradingMode: TradingMode | undefined;
  handleTradingModeChange: (mode: TradingMode) => void;
  onChangeSlippage: (value: number) => void;
  onChangeExecutionFeeBufferBps: (value: number) => void;
  onChangeTwapNumberOfParts: (value: number) => void;
  onBlurTwapNumberOfParts: () => void;
  numberOfParts: number | undefined;
  onClose: () => void;
}

function ExpressTradingSection({
  tradingMode,
  handleTradingModeChange,
  onClose,
}: Pick<TradingSettingsProps, "tradingMode" | "handleTradingModeChange" | "onClose">) {
  const { chainId, srcChainId } = useChainId();
  const { isConnected } = useAccount();
  const settings = useSettings();
  const subaccountState = useSubaccountContext();
  const { isWalletOutOfGasPaymentBalance, isGmxAccountOutOfGasPaymentBalance } = useIsOutOfGasPaymentBalance();
  const { canSignTypedData } = useWalletCanSignTypedData();
  const { isContractAccount } = useIsContractAccount();
  const isEmbeddedWallet = useConnectedEmbeddedWallet() !== undefined;
  // on other networks a One-Click session can only trade from the GMX Account
  const isOneClickPaused = useIsGmxAccountTradingPaused() && srcChainId !== undefined;
  const isOutOfGasPaymentBalance =
    srcChainId === undefined
      ? isWalletOutOfGasPaymentBalance && isGmxAccountOutOfGasPaymentBalance
      : isGmxAccountOutOfGasPaymentBalance;
  const isExpressTradingDisabled = !canSignTypedData || (isOutOfGasPaymentBalance && srcChainId === undefined);
  const nativeTokenSymbol = getNativeToken(chainId).symbol;
  const srcChainNativeTokenSymbol =
    srcChainId === undefined ? undefined : getViemChain(srcChainId).nativeCurrency.symbol;
  const srcChainName = srcChainId === undefined ? undefined : getChainName(srcChainId);
  const { gasPaymentTokensText } = useGasPaymentTokensText(chainId);
  const { tokensData } = useTokensDataRequest(chainId, srcChainId);
  const gasPaymentTokens = getGasPaymentTokens(chainId);
  const wrappedNativeToken = getWrappedToken(chainId);
  const wrappedNativeTokenSymbol = wrappedNativeToken.symbol;
  const isWrappedNativeTokenGasPaymentToken = gasPaymentTokens.includes(wrappedNativeToken.address);

  const hasWalletGasPaymentTokenBalance = useMemo(
    () =>
      gasPaymentTokens.some(
        (tokenAddress) =>
          (getBalanceByBalanceType(getByKey(tokensData, tokenAddress), TokenBalanceType.Wallet) ?? 0n) > 0n
      ),
    [gasPaymentTokens, tokensData]
  );
  const hasGmxAccountGasPaymentTokenBalance = useMemo(
    () =>
      gasPaymentTokens.some(
        (tokenAddress) =>
          (getBalanceByBalanceType(getByKey(tokensData, tokenAddress), TokenBalanceType.GmxAccount) ?? 0n) > 0n
      ),
    [gasPaymentTokens, tokensData]
  );
  const showWalletGasPaymentTokenSelector = srcChainId === undefined || hasWalletGasPaymentTokenBalance;
  const showGmxAccountGasPaymentTokenSelector = srcChainId !== undefined || hasGmxAccountGasPaymentTokenBalance;

  const expressDisabledTooltip = !canSignTypedData ? (
    srcChainId !== undefined ? (
      t`Your wallet cannot sign messages. Connect a different wallet to trade.`
    ) : (
      t`Your wallet cannot sign messages. Use Classic mode to trade.`
    )
  ) : isExpressTradingDisabled ? (
    <TooltipContent>
      <TooltipText>
        {isWrappedNativeTokenGasPaymentToken ? (
          <Trans>
            Express needs {gasPaymentTokensText} in your Wallet. Wrap {nativeTokenSymbol} to {wrappedNativeTokenSymbol},
            or swap or bridge one of them.
          </Trans>
        ) : (
          <Trans>Express needs {gasPaymentTokensText} in your Wallet. Swap or bridge one of them.</Trans>
        )}
      </TooltipText>
      {showGmxAccountGasPaymentTokenSelector && (
        <TooltipText>
          <Trans>Express needs {gasPaymentTokensText} in your GMX Account. Deposit one of them.</Trans>
        </TooltipText>
      )}
    </TooltipContent>
  ) : undefined;

  const pausedTooltip = t`GMX Account trading is paused. This is temporary, and our team is working on it.`;
  const oneClickDisabledTooltip =
    expressDisabledTooltip ??
    (isContractAccount
      ? t`One-Click Trading is unavailable for smart wallets`
      : isOneClickPaused
        ? pausedTooltip
        : undefined);

  const handleSelectGasPaymentToken = useCallback(
    (tokenAddress: string) => {
      settings.setGasPaymentTokenAddress(tokenAddress);
      window.dispatchEvent(new CustomEvent("gasPaymentTokenChanged"));
    },
    [settings]
  );
  const handleSelectGmxAccountGasPaymentToken = useCallback(
    (tokenAddress: string) => {
      settings.setGmxAccountGasPaymentTokenAddress(tokenAddress);
      window.dispatchEvent(new CustomEvent("gasPaymentTokenChanged"));
    },
    [settings]
  );

  return (
    <SettingsSection>
      <div className="text-14 font-medium text-typography-primary">
        <Trans>Trading mode</Trans>
      </div>
      {!srcChainId && (
        <SettingButton
          title={<Trans>Classic</Trans>}
          description={<Trans>On-chain signing for every transaction</Trans>}
          info={
            <Trans>
              Sign each transaction on-chain using your own RPC, typically provided by your wallet.
              <br />
              <br />
              Gas payments in {nativeTokenSymbol}.
            </Trans>
          }
          icon={<HourGlassIcon className="size-28" />}
          active={tradingMode === TradingMode.Classic}
          onClick={() => handleTradingModeChange(TradingMode.Classic)}
        />
      )}

      <SettingButton
        title={<Trans>Express</Trans>}
        description={<Trans>High execution reliability using premium RPCs</Trans>}
        info={
          <Trans>
            Sign transactions off-chain. Premium RPCs ensure reliability during network congestion.
            <br />
            <br />
            Fees are paid in your gas payment token from the balance the action uses.
          </Trans>
        }
        icon={<ExpressIcon className="size-28" />}
        // from an active One-Click session this ends it, which other networks can't do while paused
        disabled={isExpressTradingDisabled || (isOneClickPaused && tradingMode === TradingMode.Express1CT)}
        disabledTooltip={expressDisabledTooltip ?? (isOneClickPaused ? pausedTooltip : undefined)}
        chip={
          <Chip variant="outline">
            <Trans>Optimal</Trans>
          </Chip>
        }
        active={tradingMode === TradingMode.Express}
        onClick={() => handleTradingModeChange(TradingMode.Express)}
      />

      <SettingButton
        title={<Trans>Express + One-Click</Trans>}
        description={<Trans>Seamless trading with Express reliability</Trans>}
        icon={<OneClickIcon className="size-28" />}
        disabled={isExpressTradingDisabled || isContractAccount || isOneClickPaused}
        disabledTooltip={oneClickDisabledTooltip}
        info={
          <Trans>
            GMX executes transactions without individual signing. Trades use GMX-sponsored premium RPCs for reliability,
            even during network congestion.
            <br />
            <br />
            Fees are paid in your gas payment token from the balance the action uses.
          </Trans>
        }
        chip={
          <Chip variant="blue">
            <Trans>Fastest</Trans>
          </Chip>
        }
        active={tradingMode === TradingMode.Express1CT}
        onClick={() => handleTradingModeChange(TradingMode.Express1CT)}
      />

      {canSignTypedData ? (
        isOutOfGasPaymentBalance && <ExpressTradingOutOfGasBanner onClose={onClose} />
      ) : (
        <ExpressTradingCannotSignBanner />
      )}

      <OldSubaccountWithdraw />

      {/* An active session keeps its limits visible even when express trading is unavailable. */}
      {(Boolean(subaccountState.subaccount && getIsSubaccountActive(subaccountState.subaccount)) ||
        (isConnected && !isExpressTradingDisabled && !isContractAccount)) && <OneClickAdvancedSettings />}

      <OneClickSessions />

      {isEmbeddedWallet && settings.expressOrdersEnabled && (
        <ToggleSwitch isChecked={settings.confirmOrderSignatures} setIsChecked={settings.setConfirmOrderSignatures}>
          <LabelWithTooltip
            className="font-medium"
            label={t`Confirm order signatures`}
            tooltip={
              <Trans>
                Show the confirmation window when signing Express orders, including edits, cancellations and collateral
                changes. Other signatures, such as approvals, pool deposits and One-Click activation, always ask for
                confirmation.
              </Trans>
            }
          />
        </ToggleSwitch>
      )}

      {settings.expressOrdersEnabled && (
        <div className="flex flex-col gap-8">
          <div className="text-14 font-medium text-typography-secondary">
            <Trans>Gas payment token</Trans>
          </div>
          <div className="text-12 text-typography-secondary">
            {srcChainId === undefined ? (
              <Trans>
                Used for Express and One-Click fees only, paid from the balance the action uses. Classic transactions,
                same-chain GMX Account transfers, and bridges pay gas in {nativeTokenSymbol} from your Wallet.
              </Trans>
            ) : (
              <Trans>
                Used for Express and One-Click fees only, paid from the balance the action uses. Bridges pay gas in{" "}
                {srcChainNativeTokenSymbol} from your {srcChainName} wallet.
              </Trans>
            )}
          </div>
          {showWalletGasPaymentTokenSelector && (
            <GasPaymentTokenSelector
              balanceType={TokenBalanceType.Wallet}
              currentTokenAddress={settings.gasPaymentTokenAddress}
              label={<Trans>Wallet</Trans>}
              onSelectToken={handleSelectGasPaymentToken}
            />
          )}
          {showGmxAccountGasPaymentTokenSelector && (
            <GasPaymentTokenSelector
              balanceType={TokenBalanceType.GmxAccount}
              currentTokenAddress={settings.gmxAccountGasPaymentTokenAddress}
              label={<Trans>GMX Account</Trans>}
              onSelectToken={handleSelectGmxAccountGasPaymentToken}
            />
          )}
        </div>
      )}
    </SettingsSection>
  );
}

function SettlementChainSection({ srcChainId }: { srcChainId: SourceChainId }) {
  const { isConnected } = useAccount();
  const [settlementChainId, setSettlementChainId] = useGmxAccountSettlementChainId();
  const { emptyGmxAccounts } = useEmptyGmxAccounts([AVALANCHE]);
  const isAvalancheEmpty = emptyGmxAccounts?.[AVALANCHE] === true;

  if (isAvalancheEmpty || !isConnected) {
    return null;
  }

  return (
    <SettingsSection className="mt-2">
      <div className="flex items-center justify-between">
        <LabelWithTooltip
          className="font-medium"
          tooltip={t`Network for your GMX Account and positions. Balances and positions don't transfer between networks.`}
          label={t`Settlement chain`}
        />
        <DropdownSelector
          slim
          variant="ghost"
          value={settlementChainId}
          onChange={setSettlementChainId}
          options={MULTICHAIN_SOURCE_TO_SETTLEMENTS_MAPPING[srcChainId]}
          item={({ option }) => (
            <div className="flex items-center gap-8 text-typography-primary">
              <img src={CHAIN_ID_TO_NETWORK_ICON[option]} alt={getChainName(option)} className="size-20" />
              <span>{getChainName(option)}</span>
            </div>
          )}
          button={
            <div className="flex items-center gap-4 text-typography-primary">
              <img
                src={CHAIN_ID_TO_NETWORK_ICON[settlementChainId]}
                alt={getChainName(settlementChainId)}
                className="size-20"
              />
              <span>{getChainName(settlementChainId)}</span>
            </div>
          }
        />
      </div>
      <SettlementChainWarningContainer />
    </SettingsSection>
  );
}

export function TradingSettings({
  tradingMode,
  handleTradingModeChange,
  onChangeSlippage,
  onChangeExecutionFeeBufferBps,
  onChangeTwapNumberOfParts,
  onBlurTwapNumberOfParts,
  numberOfParts,
  onClose,
}: TradingSettingsProps) {
  const { srcChainId, networkId } = useChainId();
  const features = getNetworkFeatures(networkId);
  const settings = useSettings();

  return (
    <div>
      {features.express && (
        <ExpressTradingSection
          tradingMode={tradingMode}
          handleTradingModeChange={handleTradingModeChange}
          onClose={onClose}
        />
      )}

      {srcChainId !== undefined && <SettlementChainSection srcChainId={srcChainId} />}

      <SettingsSection className="mt-2">
        <InputSetting
          title={t`Default allowed slippage`}
          description={
            <TooltipContent>
              <TooltipText>
                <Trans>
                  The difference between expected and actual execution price due to volatility. Orders won't execute if
                  slippage exceeds your maximum.
                  <br />
                  <br />
                  Slippage differs from price impact, which is based on open interest imbalances.
                </Trans>
              </TooltipText>
              <TooltipReadMore href="https://docs.gmx.io/docs/trading/fees/#slippage" />
            </TooltipContent>
          }
          defaultValue={DEFAULT_SLIPPAGE_AMOUNT}
          value={parseFloat(String(settings.savedAllowedSlippage))}
          onChange={onChangeSlippage}
          suggestions={EMPTY_ARRAY}
        />

        {features.twap && (
          <InputSetting
            title={t`TWAP number of parts`}
            description={t`Default parts for TWAP orders`}
            defaultValue={DEFAULT_TIME_WEIGHTED_NUMBER_OF_PARTS}
            value={numberOfParts}
            onChange={onChangeTwapNumberOfParts}
            onBlur={onBlurTwapNumberOfParts}
            type="number"
          />
        )}

        {settings.shouldUseExecutionFeeBuffer && (
          <InputSetting
            title={t`Max network fee buffer`}
            description={
              <TooltipContent>
                <TooltipText>
                  <Trans>Max network fee includes a buffer for gas spikes. Unused fees refunded.</Trans>
                </TooltipText>
                <TooltipReadMore href="https://docs.gmx.io/docs/trading/fees/#network-fee" />
              </TooltipContent>
            }
            defaultValue={30}
            value={parseFloat(String(settings.executionFeeBufferBps))}
            onChange={onChangeExecutionFeeBufferBps}
            maxValue={MAX_EXECUTION_FEE_BUFFER_BPS}
            suggestions={EMPTY_ARRAY}
          />
        )}

        {features.express && networkId === ARBITRUM && srcChainId === undefined && settings.expressOrdersEnabled && (
          <div className="flex w-full items-center justify-between">
            <LabelWithTooltip
              className="font-medium"
              label={t`Send remaining margin to`}
              tooltip={<MarginDestinationTooltipContent />}
            />
            <MarginDestinationSelector
              isReceiveToGmxAccount={settings.receiveToGmxAccount ?? false}
              onChangeDestination={settings.setReceiveToGmxAccount}
              desktopPanelClassName="!z-[10000] w-[200px] !top-[10px]"
            />
          </div>
        )}

        {features.autoCancelTpsl && (
          <ToggleSwitch isChecked={settings.isAutoCancelTPSL} setIsChecked={settings.setIsAutoCancelTPSL}>
            <LabelWithTooltip
              tooltip={
                <TooltipContent>
                  <TooltipText>
                    <Trans>
                      TP/SL orders auto-cancel when the position closes. Applies only to orders created after enabling.
                    </Trans>
                  </TooltipText>
                  <TooltipReadMore href="https://docs.gmx.io/docs/trading/order-types/#auto-cancel-tpsl" />
                </TooltipContent>
              }
              label={t`Auto-cancel TP/SL`}
              className="font-medium"
            />
          </ToggleSwitch>
        )}

        {features.externalSwaps && (
          <ToggleSwitch
            isChecked={settings.externalSwapsEnabled}
            setIsChecked={settings.setExternalSwapsEnabled}
            className="font-medium"
          >
            <Trans>Enable external swaps</Trans>
          </ToggleSwitch>
        )}

        {features.acceptablePriceImpactSetting && (
          <ToggleSwitch
            isChecked={settings.isSetAcceptablePriceImpactEnabled}
            setIsChecked={settings.setIsSetAcceptablePriceImpactEnabled}
            className="font-medium"
          >
            <Trans>Set acceptable price impact</Trans>
          </ToggleSwitch>
        )}
      </SettingsSection>
    </div>
  );
}

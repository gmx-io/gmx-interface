import { msg, t, Trans } from "@lingui/macro";
import cx from "classnames";
import { useMemo, useState } from "react";

import { getExplorerUrl, SOLANA_NETWORK_ID } from "config/chains";
import { useConnectModal } from "context/ConnectModalContext/ConnectModalContext";
import type { PoolLiquidityFormState } from "domain/gmsol/pools/poolLiquidityForm";
import { WALLET_NETWORK_FEE_SOURCE } from "domain/synthetics/fees/networkFeeSource";
import { getGlvOrMarketAddress } from "domain/synthetics/markets";
import { Mode, Operation } from "domain/synthetics/markets/types";
import { convertToUsd, getMidPrice } from "domain/synthetics/tokens";
import { useLocalizedMap } from "lib/i18n";
import { formatAmount, formatAmountFree, formatBalanceAmount } from "lib/numbers";

import { AlertInfo } from "components/AlertInfo/AlertInfo";
import Button from "components/Button/Button";
import BuyInputSection from "components/BuyInputSection/BuyInputSection";
import Checkbox from "components/Checkbox/Checkbox";
import { DropdownSelector } from "components/DropdownSelector/DropdownSelector";
import ExchangeInfoRow from "components/ExchangeInfoRow/ExchangeInfoRow";
import ExternalLink from "components/ExternalLink/ExternalLink";
import { PoolSelector } from "components/MarketSelector/PoolSelector";
import Modal from "components/Modal/Modal";
import { NetworkFeeValue } from "components/NetworkFeeRow/NetworkFeeValue";
import { UsdValue } from "components/NumericValue/UsdValue";
import Tabs from "components/Tabs/Tabs";
import TokenWithIcon from "components/TokenIcon/TokenWithIcon";
import TokenSelector from "components/TokenSelector/TokenSelector";

import { InfoRows } from "./GmDepositWithdrawalBox/InfoRows";
import { GmSwapBoxContent } from "./GmSwapBoxContent";
import { GmSwapBoxPoolRowContent } from "./GmSwapBoxPoolRow";
import { GmSwapWarningsRow } from "./GmSwapWarningsRow";
import { SelectedPool } from "./SelectedPool";

const MODE_LABELS = { [Mode.Single]: msg`Single`, [Mode.Pair]: msg`Pair` };

export function PoolLiquidityForm({ state }: { state: PoolLiquidityFormState }) {
  const { openConnectModal } = useConnectModal();
  const [dismissal, setDismissal] = useState<{ signature: string; confirm: () => void }>();
  const unknownTransactionLink = state.unknownSignature ? (
    <ExternalLink href={`${getExplorerUrl(SOLANA_NETWORK_ID)}tx/${state.unknownSignature}`}>
      <Trans>View transaction</Trans>
    </ExternalLink>
  ) : undefined;
  const isFormDisabled = state.busy || state.isPoolAccountsSyncing;
  const isDeposit = state.operation === Operation.Deposit;
  const showPair = isDeposit && state.supportsPair;
  const labels = useLocalizedMap(MODE_LABELS);
  const modeOptions = useMemo(
    () =>
      (showPair ? [Mode.Single, Mode.Pair] : [Mode.Single]).map((mode) => ({
        value: mode,
        label: labels[mode],
      })),
    [labels, showPair]
  );
  const slippageOptions = useMemo(
    () => [...new Set([25, 50, 100, 200, state.slippageBps])].sort((a, b) => a - b),
    [state.slippageBps]
  );
  const isShift = state.operation === Operation.Shift;
  const amounts = (
    <>
      {state.outputs.map((output, index) => (
        <ExchangeInfoRow key={`${output.token.address}-${index}`} label={<Trans>Receive {output.token.symbol}</Trans>}>
          <span>{formatAmount(output.amount, output.token.decimals, output.token.decimals, true)}</span>
        </ExchangeInfoRow>
      ))}
      {state.outputs.map((output, index) => (
        <ExchangeInfoRow
          key={`min-${output.token.address}-${index}`}
          label={<Trans>Min. receive {output.token.symbol}</Trans>}
        >
          <span>{formatAmount(output.minimum, output.token.decimals, output.token.decimals, true)}</span>
        </ExchangeInfoRow>
      ))}
      {state.fees
        .filter((fee) => fee.amount > 0n)
        .map((fee, index) => (
          <ExchangeInfoRow key={`fee-${fee.token.address}-${index}`} label={<Trans>Fees ({fee.token.symbol})</Trans>}>
            <span>{formatAmount(fee.amount, fee.token.decimals, fee.token.decimals, true)}</span>
          </ExchangeInfoRow>
        ))}
    </>
  );
  const actionLabel = isShift
    ? t`Shift GM`
    : isDeposit
      ? t`Buy ${state.isGlv ? "GLV" : "GM"}`
      : t`Sell ${state.isGlv ? "GLV" : "GM"}`;
  let buttonLabel = actionLabel;
  if (state.stage === "signing") buttonLabel = t`Waiting for wallet...`;
  else if (state.stage === "confirming") buttonLabel = t`Confirming...`;
  else if (state.stage === "executionPending") buttonLabel = t`Pool request confirmed. Waiting for execution.`;
  else if (state.busy) buttonLabel = t`Preparing transaction...`;
  else if (state.isBalanceSyncing) buttonLabel = t`Updating wallet balances...`;
  else if (!state.hasAmount) buttonLabel = t`Enter an amount`;
  const isReceiveAmountPending = state.hasAmount || state.isPoolAccountsSyncing;
  const receiveOutputs = state.receiveTokens.map(
    (token) =>
      state.outputs.find((output) => output.token.address === token.address) ?? {
        token,
        amount: undefined,
        minimum: undefined,
      }
  );
  const poolLabel = (tokenAddress: string) => {
    const info =
      tokenAddress === getGlvOrMarketAddressSafe(state.poolInfo)
        ? state.poolInfo
        : tokenAddress === getGlvOrMarketAddressSafe(state.receivePoolInfo)
          ? state.receivePoolInfo
          : undefined;
    return info ? (
      <SelectedPool selectedGlvOrMarketAddress={tokenAddress} glvAndMarketsInfoData={{ [tokenAddress]: info }} />
    ) : undefined;
  };
  const networkFee = state.funding?.networkFee ?? state.estimatedNetworkFee;
  const networkFeeUsd = convertToUsd(
    networkFee,
    state.nativeToken?.decimals,
    state.nativeToken && getMidPrice(state.nativeToken.prices)
  );
  const nativeTokenSymbol = "SOL";
  const slippageRow = (
    <ExchangeInfoRow label={<Trans>Slippage tolerance</Trans>}>
      <DropdownSelector
        slim
        disabled={state.busy}
        value={state.slippageBps}
        button={<span>{state.slippageBps / 100}%</span>}
        item={({ option }) => <span>{option / 100}%</span>}
        options={slippageOptions}
        onChange={state.onSlippageChange}
      />
    </ExchangeInfoRow>
  );
  const warnings = (
    <GmSwapWarningsRow
      shouldShowWarning={state.highPriceImpact || state.highNetworkFee}
      shouldShowWarningForPosition={state.highPriceImpact}
      shouldShowWarningForExecutionFee={state.highNetworkFee}
      isSpotOnlyMarket={state.poolInfo && "isSpotOnly" in state.poolInfo ? state.poolInfo.isSpotOnly : undefined}
      bannerErrorContent={state.error}
    />
  );
  return (
    <div className="flex flex-col gap-8" data-qa="pool-liquidity-form">
      <GmSwapBoxContent
        submitButton={
          !state.connected ? (
            <Button variant="primary-action" className="w-full" onClick={openConnectModal} disabled={state.restoring}>
              {state.restoring ? <Trans>Restoring wallet...</Trans> : <Trans>Connect wallet</Trans>}
            </Button>
          ) : (
            <Button
              variant="primary-action"
              className="w-full"
              onClick={state.onReview}
              disabled={state.busy || !state.canReview}
              qa="pool-review"
            >
              {buttonLabel}
            </Button>
          )
        }
      >
        <Tabs
          type="inline"
          selectedValue={showPair ? state.mode : Mode.Single}
          onChange={showPair && !isFormDisabled ? state.onModeChange : undefined}
          options={modeOptions}
        />
        <div className="flex flex-col gap-4">
          <div>
            {state.fields.map((field, index) => (
              <div key={field.key} className={index > 0 ? "border-t-1/2 border-slate-600" : undefined}>
                <BuyInputSection
                  topLeftLabel={t`Pay`}
                  inputValue={field.value}
                  onInputValueChange={(event) => field.onChange?.(event.target.value)}
                  maxDecimals={field.token.decimals}
                  isDisabled={isFormDisabled}
                  bottomLeftValue={<UsdValue usd={field.usd} />}
                  isBottomLeftValueMuted={false}
                  bottomRightLabel={t`Balance`}
                  bottomRightValue={formatAmount(field.token.walletBalance, field.token.decimals, 4, true)}
                  onClickMax={isFormDisabled ? undefined : field.onMax}
                  className={cx({ "rounded-b-0": index < state.fields.length - 1, "rounded-t-0": index > 0 })}
                  qa={`pool-${field.key}`}
                >
                  {field.options && field.options.length > 1 ? (
                    <TokenSelector
                      chainId={SOLANA_NETWORK_ID}
                      tokenAddress={field.token.address}
                      tokenInfo={field.token}
                      tokens={field.options.map((token) => ({ ...token, isMarketToken: false }))}
                      showBalances={false}
                      showSymbolImage
                      onSelectToken={(token) => {
                        if (!isFormDisabled) field.onTokenChange?.(token.address);
                      }}
                    />
                  ) : (
                    poolLabel(field.token.address) ?? (
                      <div className="selected-token">
                        <TokenWithIcon symbol={field.token.symbol} displaySize={20} />
                      </div>
                    )
                  )}
                </BuyInputSection>
              </div>
            ))}
          </div>
          <div>
            {receiveOutputs.map((output, index) => (
              <div key={output.token.address} className={index > 0 ? "border-t-1/2 border-slate-600" : undefined}>
                <BuyInputSection
                  topLeftLabel={t`Receive`}
                  inputValue={output.amount === undefined ? "" : formatAmountFree(output.amount, output.token.decimals)}
                  readOnly
                  placeholder={isReceiveAmountPending ? "..." : "0.0"}
                  bottomLeftValue={
                    <UsdValue
                      usd={
                        convertToUsd(output.amount, output.token.decimals, output.token.prices?.maxPrice) ??
                        (isReceiveAmountPending ? undefined : 0n)
                      }
                    />
                  }
                  isBottomLeftValueMuted={false}
                  bottomRightLabel={t`Balance`}
                  bottomRightValue={
                    output.token.walletBalance === undefined
                      ? "..."
                      : formatBalanceAmount(output.token.walletBalance, output.token.decimals, undefined, {
                          isStable: output.token.isStable,
                        })
                  }
                  className={cx({ "rounded-b-0": index < receiveOutputs.length - 1, "rounded-t-0": index > 0 })}
                  qa={`pool-receive-${index}`}
                >
                  {poolLabel(output.token.address) ?? (
                    <div className="selected-token">
                      <TokenWithIcon symbol={output.token.symbol} displaySize={20} />
                    </div>
                  )}
                </BuyInputSection>
              </div>
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-14">
          {isShift && (
            <GmSwapBoxPoolRowContent label={<Trans>From GM pool</Trans>}>
              <SelectedPool
                selectedGlvOrMarketAddress={getGlvOrMarketAddressSafe(state.poolInfo)}
                glvAndMarketsInfoData={
                  state.poolInfo ? { [getGlvOrMarketAddress(state.poolInfo)]: state.poolInfo } : {}
                }
              />
            </GmSwapBoxPoolRowContent>
          )}
          <GmSwapBoxPoolRowContent label={isShift ? <Trans>To GM pool</Trans> : <Trans>Pool</Trans>}>
            {state.poolMarkets.length > 0 ? (
              <PoolSelector
                chainId={SOLANA_NETWORK_ID}
                label={t`Pool`}
                selectedMarketAddress={state.selectedMarket}
                markets={state.poolMarkets}
                marketTokensData={state.marketTokensData}
                isSideMenu
                showAllPools
                showBalances
                withFilters={false}
                favoriteKey="gm-pool-selector"
                getMarketState={() => ({ disabled: isFormDisabled })}
                onSelectMarket={(market) => {
                  if (!isFormDisabled) state.onMarketChange(getGlvOrMarketAddress(market));
                }}
              />
            ) : (
              "..."
            )}
          </GmSwapBoxPoolRowContent>
          {state.receiveNativeSol !== undefined && (
            <Checkbox
              isChecked={state.receiveNativeSol}
              disabled={isFormDisabled}
              setIsChecked={state.onReceiveNativeSolChange}
            >
              <Trans>Receive native SOL</Trans>
            </Checkbox>
          )}
          {warnings}
          {state.unknownSignature && (
            <AlertInfo type="warning">
              <Trans>
                Pool transaction result is unknown. Check the transaction before submitting another request.
              </Trans>
              <div>{unknownTransactionLink}</div>
            </AlertInfo>
          )}
          {state.onDismissUnknown && state.unknownSignature && (
            <Button
              variant="secondary"
              disabled={state.busy}
              onClick={() => setDismissal({ signature: state.unknownSignature!, confirm: state.onDismissUnknown! })}
            >
              <Trans>Stop tracking transaction</Trans>
            </Button>
          )}
          {state.recoveryWrappedLamports !== undefined && (
            <AlertInfo type="warning">
              <Trans>Account setup completed. Review your balances before retrying.</Trans>
              {state.recoveryWrappedLamports > 0n && (
                <div>
                  <Trans>{formatAmount(state.recoveryWrappedLamports, 9, 6)} SOL was wrapped to WSOL.</Trans>
                </div>
              )}
            </AlertInfo>
          )}
          {state.onAcknowledgePreparation && (
            <Button variant="secondary" onClick={state.onAcknowledgePreparation} disabled={state.busy}>
              <Trans>Review balances and start again</Trans>
            </Button>
          )}
          {state.onCheckStatus && (
            <Button variant="secondary" onClick={state.onCheckStatus} disabled={state.busy}>
              <Trans>Check transaction status</Trans>
            </Button>
          )}
        </div>
      </GmSwapBoxContent>
      <InfoRows
        isDeposit={isDeposit}
        operation={state.operation}
        fees={state.logicalFees}
        feesUnavailable={!state.logicalFees}
        isLoading={state.isQuoteLoading}
        networkFee={undefined}
        networkFeeContent={
          networkFee !== undefined && (
            <NetworkFeeValue
              amount={networkFee}
              usd={networkFeeUsd}
              usdOnlyDisplayDecimals={4}
              decimals={9}
              symbol={nativeTokenSymbol}
              source={WALLET_NETWORK_FEE_SOURCE}
              isExpress={false}
              tooltipContent={
                state.funding
                  ? t`Wallet transactions pay gas in ${nativeTokenSymbol} from your Wallet`
                  : t`Estimated network fee`
              }
            />
          )
        }
        executionDetails={
          <>
            {slippageRow}
            {state.outputs.map((output) => (
              <ExchangeInfoRow key={output.token.address} label={<Trans>Min. receive {output.token.symbol}</Trans>}>
                {formatAmount(output.minimum, output.token.decimals, output.token.decimals, true)}
              </ExchangeInfoRow>
            ))}
            <ExchangeInfoRow label={<Trans>Execution fee</Trans>}>
              {state.funding ? `${formatAmount(state.funding.executionLamports, 9, 9)} SOL` : "..."}
            </ExchangeInfoRow>
            <ExchangeInfoRow label={<Trans>Account rent</Trans>}>
              {state.funding ? `${formatAmount(state.funding.rentLamports, 9, 9)} SOL` : "..."}
            </ExchangeInfoRow>
          </>
        }
      />
      <Modal
        isVisible={Boolean(dismissal && dismissal.signature === state.unknownSignature)}
        setIsVisible={(visible) => {
          if (!visible && !state.busy) setDismissal(undefined);
        }}
        label={t`Stop tracking transaction`}
      >
        <div className="flex flex-col gap-16">
          <AlertInfo type="warning">
            <Trans>
              Stopping local tracking does not cancel the transaction. The original request may have executed or may
              complete later. Submitting again could repeat the operation. Check the transaction and your balances
              first.
            </Trans>
          </AlertInfo>
          {unknownTransactionLink}
          {state.error && <AlertInfo type="warning">{state.error}</AlertInfo>}
          <Button variant="primary-action" disabled={state.busy} onClick={dismissal?.confirm}>
            <Trans>Stop tracking and unlock Pools</Trans>
          </Button>
        </div>
      </Modal>
      <Modal
        isVisible={state.stage === "review" || (state.busy && Boolean(state.funding))}
        setIsVisible={(visible) => {
          if (!visible) state.onCloseReview();
        }}
        label={isShift ? t`Confirm shift` : isDeposit ? t`Confirm purchase` : t`Confirm sale`}
      >
        <div className="flex flex-col gap-16">
          {isShift && (
            <>
              <ExchangeInfoRow label={<Trans>From GM pool</Trans>}>{state.sourceMarketName}</ExchangeInfoRow>
              <ExchangeInfoRow label={<Trans>To GM pool</Trans>}>
                {state.markets.find((market) => market.address === state.selectedMarket)?.label}
              </ExchangeInfoRow>
            </>
          )}
          {state.fields.map((field) => (
            <ExchangeInfoRow key={field.key} label={<Trans>Pay {field.token.symbol}</Trans>}>
              {field.value}
            </ExchangeInfoRow>
          ))}
          {amounts}
          {state.funding && (
            <>
              <ExchangeInfoRow label={<Trans>Network fee</Trans>}>
                {formatAmount(state.funding.networkFee, 9, 9)} SOL
              </ExchangeInfoRow>
              <ExchangeInfoRow label={<Trans>Execution fee</Trans>}>
                {formatAmount(state.funding.executionLamports, 9, 9)} SOL
              </ExchangeInfoRow>
              <ExchangeInfoRow label={<Trans>Account rent</Trans>}>
                {formatAmount(state.funding.rentLamports, 9, 9)} SOL
              </ExchangeInfoRow>
            </>
          )}
          <AlertInfo type="info">
            <Trans>The request must be executed before the tokens are received.</Trans>
          </AlertInfo>
          {warnings}
          <Button variant="primary-action" onClick={state.onConfirm} disabled={state.busy || !state.canReview}>
            {buttonLabel}
          </Button>
        </div>
      </Modal>
    </div>
  );
}

function getGlvOrMarketAddressSafe(info: PoolLiquidityFormState["poolInfo"]) {
  return info ? getGlvOrMarketAddress(info) : undefined;
}

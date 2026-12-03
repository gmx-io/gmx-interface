import { msg, t, Trans } from "@lingui/macro";
import { useMemo } from "react";

import { SOLANA_NETWORK_ID } from "config/chains";
import { useConnectModal } from "context/ConnectModalContext/ConnectModalContext";
import type { PoolLiquidityFormState } from "domain/gmsol/pools/poolLiquidityForm";
import { Mode, Operation } from "domain/synthetics/markets/types";
import { useLocalizedMap } from "lib/i18n";
import { formatAmount } from "lib/numbers";
import { getExplorerUrl } from "sdk/configs/chains";

import { AlertInfo } from "components/AlertInfo/AlertInfo";
import Button from "components/Button/Button";
import BuyInputSection from "components/BuyInputSection/BuyInputSection";
import Checkbox from "components/Checkbox/Checkbox";
import { DropdownSelector } from "components/DropdownSelector/DropdownSelector";
import ExchangeInfoRow from "components/ExchangeInfoRow/ExchangeInfoRow";
import Modal from "components/Modal/Modal";
import Tabs from "components/Tabs/Tabs";
import TokenWithIcon from "components/TokenIcon/TokenWithIcon";
import TokenSelector from "components/TokenSelector/TokenSelector";

const MODE_LABELS = { [Mode.Single]: msg`Single`, [Mode.Pair]: msg`Pair` };

export function PoolLiquidityForm({ state }: { state: PoolLiquidityFormState }) {
  const { openConnectModal } = useConnectModal();
  const isDeposit = state.operation === Operation.Deposit;
  const labels = useLocalizedMap(MODE_LABELS);
  const modeOptions = useMemo(
    () => [
      { value: Mode.Single, label: labels[Mode.Single] },
      { value: Mode.Pair, label: labels[Mode.Pair] },
    ],
    [labels]
  );
  const slippageOptions = useMemo(
    () => [25, 50, 100, 200, ...(![25, 50, 100, 200].includes(state.slippageBps) ? [state.slippageBps] : [])],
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
  const buttonLabel = state.busy
    ? state.stage === "signing"
      ? t`Waiting for wallet...`
      : state.stage === "confirming"
        ? t`Confirming...`
        : t`Preparing transaction...`
    : isShift
      ? t`Shift GM`
      : isDeposit
        ? t`Buy ${state.isGlv ? "GLV" : "GM"}`
        : t`Sell ${state.isGlv ? "GLV" : "GM"}`;
  return (
    <div
      className="flex flex-col gap-16 rounded-b-8 border border-slate-800 bg-slate-900 p-16"
      data-qa="pool-liquidity-form"
    >
      {isShift && <ExchangeInfoRow label={<Trans>From GM pool</Trans>}>{state.sourceMarketName}</ExchangeInfoRow>}
      {state.markets.length > 0 && (
        <div className="flex items-center justify-between gap-8">
          <span>{isShift ? <Trans>To GM pool</Trans> : <Trans>GM pool</Trans>}</span>
          <DropdownSelector
            slim
            disabled={state.busy}
            value={state.selectedMarket}
            options={state.markets}
            itemKey={(market) => market.address}
            item={({ option }) => <span>{option.label}</span>}
            button={<span>{state.markets.find((market) => market.address === state.selectedMarket)?.label}</span>}
            onChange={state.onMarketChange}
          />
        </div>
      )}
      {isDeposit && (
        <Tabs
          type="inline"
          selectedValue={state.mode}
          onChange={state.busy ? undefined : state.onModeChange}
          options={modeOptions}
        />
      )}
      {state.fields.map((field) => (
        <BuyInputSection
          key={field.key}
          topLeftLabel={t`Pay`}
          inputValue={field.value}
          onInputValueChange={(event) => field.onChange?.(event.target.value)}
          maxDecimals={field.token.decimals}
          isDisabled={state.busy}
          topRightLabel={t`Balance`}
          topRightValue={
            <span>{formatAmount(field.token.walletBalance, field.token.decimals, field.token.decimals, true)}</span>
          }
          onClickMax={state.busy ? undefined : field.onMax}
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
                if (!state.busy) field.onTokenChange?.(token.address);
              }}
            />
          ) : (
            <TokenWithIcon symbol={field.token.symbol} displaySize={24} />
          )}
        </BuyInputSection>
      ))}
      {state.receiveNativeSol !== undefined && (
        <Checkbox
          isChecked={state.receiveNativeSol}
          disabled={state.busy}
          setIsChecked={state.onReceiveNativeSolChange}
        >
          <Trans>Receive native SOL</Trans>
        </Checkbox>
      )}
      <div className="flex flex-col gap-8">
        {amounts}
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
      </div>
      {state.error && <AlertInfo type="warning">{state.error}</AlertInfo>}
      {state.stage === "executionPending" && (
        <AlertInfo type="info">
          <Trans>Pool request confirmed. Waiting for execution.</Trans>
        </AlertInfo>
      )}
      {state.stage === "completed" && (
        <AlertInfo type="info">
          <Trans>Liquidity operation completed.</Trans>
        </AlertInfo>
      )}
      {state.stage === "cancelled" && (
        <AlertInfo type="warning">
          <Trans>Liquidity request was cancelled.</Trans>
        </AlertInfo>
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
      {state.signature && (
        <Button variant="link" to={`${getExplorerUrl(SOLANA_NETWORK_ID)}tx/${state.signature}`} newTab>
          {state.stage === "completed" ? (
            <Trans>View execution transaction</Trans>
          ) : state.stage === "cancelled" ? (
            <Trans>View cancellation transaction</Trans>
          ) : (
            <Trans>View transaction</Trans>
          )}
        </Button>
      )}
      {state.creationSignature && (
        <Button variant="link" to={`${getExplorerUrl(SOLANA_NETWORK_ID)}tx/${state.creationSignature}`} newTab>
          <Trans>View request transaction</Trans>
        </Button>
      )}
      {!state.connected ? (
        <Button variant="primary-action" onClick={openConnectModal} disabled={state.restoring}>
          {state.restoring ? <Trans>Restoring wallet...</Trans> : <Trans>Connect wallet</Trans>}
        </Button>
      ) : (
        <Button
          variant="primary-action"
          onClick={state.onReview}
          disabled={state.busy || !state.canReview}
          qa="pool-review"
        >
          {buttonLabel}
        </Button>
      )}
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
          {state.error && <AlertInfo type="warning">{state.error}</AlertInfo>}
          <Button variant="primary-action" onClick={state.onConfirm} disabled={state.busy || !state.canReview}>
            {buttonLabel}
          </Button>
        </div>
      </Modal>
    </div>
  );
}

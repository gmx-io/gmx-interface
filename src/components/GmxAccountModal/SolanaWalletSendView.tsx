import { Trans, t } from "@lingui/macro";
import { useLingui } from "@lingui/react";
import { useMemo, useState } from "react";
import { useMountedState } from "react-use";

import { useGmxAccountModalOpen } from "context/GmxAccountContext/hooks";
import type { SolanaWalletAsset } from "domain/solana/solanaWalletAssets";
import { useSolanaWalletAssets } from "domain/solana/SolanaWalletAssetsContext";
import { getSolanaTransferErrorMessage } from "domain/solana/transfers/errorMessages";
import type { SolanaTransferToken } from "domain/solana/transfers/types";
import {
  useSolanaAddressValidator,
  useSolanaTransferQuote,
  useSolanaTransferSender,
  useSolanaTransferStatus,
} from "domain/solana/transfers/useSolanaTransfer";
import {
  SOLANA_RENT_EXEMPT_MINIMUM_LAMPORTS,
  getSolanaTransferValidationError,
} from "domain/solana/transfers/validation";
import { WALLET_NETWORK_FEE_SOURCE } from "domain/synthetics/fees/networkFeeSource";
import type { MaxActionsState } from "domain/tokens/useMaxAvailableAmount";
import { isTransactionCancelledError } from "lib/errors/transactionCancelledError";
import { formatAmount, formatAmountFree, formatUsdParts, parseValue } from "lib/numbers";
import { useSolanaWalletSession } from "lib/wallets/solanaWalletSession";
import { NATIVE_TOKEN_ADDRESS } from "sdk/configs/tokens";
import { convertToUsd } from "sdk/utils/tokens";

import { AlertInfoCard } from "components/AlertInfo/AlertInfoCard";
import { Amount } from "components/Amount/Amount";
import Button from "components/Button/Button";
import { DropdownSelector } from "components/DropdownSelector/DropdownSelector";
import { MaxActions } from "components/MaxActions/MaxActions";
import { NetworkFeeValue } from "components/NetworkFeeRow/NetworkFeeValue";
import NumberInput from "components/NumberInput/NumberInput";
import { UsdValue } from "components/NumericValue/UsdValue";
import { SyntheticsInfoRow } from "components/SyntheticsInfoRow";
import TokenIcon from "components/TokenIcon/TokenIcon";
import { ValueTransition } from "components/ValueTransition/ValueTransition";

type SendAssetOption = SolanaWalletAsset;

const SOL_DECIMALS = 9;

/**
 * A plain wallet-to-wallet transfer of native SOL or an SPL token on Solana: no protocol call, no network
 * selector, and no token approvals. The reviewed recipient, token and amount are what the wallet signs.
 */
export function SolanaWalletSendView() {
  const session = useSolanaWalletSession();
  const owner = session.address;
  const [, setIsVisibleOrView] = useGmxAccountModalOpen();
  const { i18n } = useLingui();
  // Assets carry only non-zero balances: an asset the wallet does not hold cannot be sent.
  const { assets, nativePrice: solPrice } = useSolanaWalletAssets();
  const record = useSolanaTransferStatus(owner);
  const { send, isSending } = useSolanaTransferSender();
  const isValidSolanaAddress = useSolanaAddressValidator();

  const [selectedTokenAddress, setSelectedTokenAddress] = useState<string>(NATIVE_TOKEN_ADDRESS);
  const [recipient, setRecipient] = useState("");
  const [inputValue, setInputValue] = useState("");
  const [formError, setFormError] = useState<Error | undefined>(undefined);
  const isMounted = useMountedState();

  const assetOptions = useMemo<SendAssetOption[]>(() => assets ?? [], [assets]);

  const selectedAsset = assetOptions.find((option) => option.address === selectedTokenAddress);
  const selectedToken: SolanaTransferToken | undefined = selectedAsset
    ? {
        address: selectedAsset.address,
        symbol: selectedAsset.symbol,
        decimals: selectedAsset.decimals,
        isNative: Boolean(selectedAsset.isNative),
        tokenProgram: selectedAsset.tokenProgram,
      }
    : undefined;

  const amount = selectedAsset ? parseValue(inputValue, selectedAsset.decimals) : undefined;
  // Loaded assets without SOL mean a zero SOL balance; unknown while the balances load.
  const solBalance = assets ? assets.find((asset) => asset.isNative)?.balance ?? 0n : undefined;
  const isPending = record?.status === "awaiting-signature" || record?.status === "submitted" || isSending;

  const isRecipientValid = Boolean(recipient && isValidSolanaAddress?.(recipient));
  const quote = useSolanaTransferQuote({ owner, recipient, isRecipientValid, token: selectedToken, amount });

  const validationError = getSolanaTransferValidationError({
    owner,
    recipient,
    isRecipientValid,
    amount,
    token: selectedToken,
    tokenBalance: selectedAsset?.balance,
    solBalance,
    networkFee: quote.quote?.networkFee,
    rentLamports: quote.quote?.rentLamports,
    isPending,
  });
  // Validation and the quote block sending; a failed send only explains itself and leaves the form retryable.
  const blockingError = validationError ?? (quote.error ? getSolanaTransferErrorMessage(quote.error) : undefined);
  // Translated at render, so a stored failure follows a locale change too.
  const formErrorMessage = formError ? getSolanaTransferErrorMessage(formError) : undefined;

  // USD values as in the EVM send form: the typed amount, the wallet balance before and after, and the fee.
  const amountUsd =
    selectedAsset?.price !== undefined && amount !== undefined
      ? convertToUsd(amount, selectedAsset.decimals, selectedAsset.price)
      : undefined;
  const walletBalanceUsd = selectedAsset?.balanceUsd;
  const isInsufficientBalance = amount !== undefined && selectedAsset !== undefined && amount > selectedAsset.balance;
  const nextWalletBalanceUsd =
    !isInsufficientBalance && walletBalanceUsd !== undefined && amountUsd !== undefined
      ? walletBalanceUsd - amountUsd
      : undefined;
  const networkFee = quote.quote?.networkFee;
  const networkFeeUsd =
    networkFee !== undefined && solPrice !== undefined ? convertToUsd(networkFee, SOL_DECIMALS, solPrice) : undefined;
  const rentLamports = quote.quote?.createsTokenAccount ? quote.quote.rentLamports : undefined;
  const rentUsd =
    rentLamports !== undefined && solPrice !== undefined
      ? convertToUsd(rentLamports, SOL_DECIMALS, solPrice)
      : undefined;

  // Max for SOL reserves the quoted fee and the rent-exempt minimum, so a wallet with as little as the reserve
  // can still use Max. Once the recipient is valid, the quote estimates the native fee before an amount is typed,
  // then re-verifies the exact filled amount before signing.
  const isMaxFeeUnavailable = selectedAsset?.isNative === true && networkFee === undefined;
  const maxFeeHoldback =
    selectedAsset?.isNative === true && networkFee !== undefined
      ? networkFee + SOLANA_RENT_EXEMPT_MINIMUM_LAMPORTS
      : 0n;
  const maxAvailableAmount =
    selectedAsset !== undefined && !isMaxFeeUnavailable && selectedAsset.balance > maxFeeHoldback
      ? selectedAsset.balance - maxFeeHoldback
      : 0n;
  const formattedMaxAvailableAmount =
    selectedAsset !== undefined
      ? formatAmountFree(maxAvailableAmount, selectedAsset.decimals, selectedAsset.decimals)
      : "";
  const isMaxSelected = maxAvailableAmount > 0n && amount === maxAvailableAmount;
  const isNativeSelected = Boolean(selectedAsset?.isNative);
  const isMaxFeeLoading = isNativeSelected && quote.isLoading && networkFee === undefined;
  const isInsufficientForFee = isNativeSelected && !isMaxFeeUnavailable && maxAvailableAmount === 0n;
  const maxActions = useMemo<MaxActionsState>(
    () => ({
      selected: isMaxSelected ? "max" : undefined,
      isLoading: isMaxFeeLoading,
      isFeeUnavailable: isMaxFeeUnavailable,
      isInsufficientForFee,
      showKeepGas: false,
      maxTooltip: isNativeSelected
        ? t`Reserves the network fee and ${formatAmount(SOLANA_RENT_EXEMPT_MINIMUM_LAMPORTS, SOL_DECIMALS, 5)} SOL for your wallet`
        : undefined,
      keepGasTooltip: undefined,
    }),
    // The locale is a dependency so the translated tooltip follows a locale change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [i18n.locale, isMaxSelected, isMaxFeeLoading, isMaxFeeUnavailable, isInsufficientForFee, isNativeSelected]
  );

  const handleMaxClick = () => {
    if (maxAvailableAmount > 0n) {
      setInputValue(formattedMaxAvailableAmount);
      setFormError(undefined);
    }
  };

  const handleSend = async () => {
    if (!selectedToken || amount === undefined || blockingError || isPending) return;
    setFormError(undefined);
    try {
      await send({ recipient, token: selectedToken, amount });
      // As on EVM, the send view closes and the toast reports the transfer until it confirms. A closed modal
      // has already left this view, so it must not be reopened by a late response.
      if (isMounted()) setIsVisibleOrView("main");
    } catch (sendError) {
      // A replaced or closed form owns nothing to report, and a wallet rejection is not a failed transfer.
      if (!isMounted() || isTransactionCancelledError(sendError)) return;
      setFormError(sendError instanceof Error ? sendError : new Error(String(sendError)));
    }
  };

  // As on EVM: the button names the block in the way, and signing shows "Sending...".
  let submitText = t`Send`;
  if (isSending) submitText = t`Sending...`;
  else if (validationError) submitText = validationError;

  return (
    <div className="flex grow flex-col overflow-y-auto p-adaptive">
      <div className="flex flex-col gap-[--padding-adaptive]">
        <div className="flex flex-col gap-6">
          <div className="text-body-medium text-typography-secondary">
            <Trans>Asset</Trans>
          </div>
          <DropdownSelector
            value={selectedTokenAddress}
            onChange={(value) => {
              setSelectedTokenAddress(value);
              setFormError(undefined);
            }}
            placeholder={t`Select asset`}
            disabled={isPending}
            button={
              selectedAsset ? (
                <div className="flex items-center gap-8">
                  <TokenIcon symbol={selectedAsset.iconSymbol} displaySize={20} />
                  <span>{selectedAsset.symbol}</span>
                </div>
              ) : undefined
            }
            options={assetOptions}
            item={SendAssetItem}
            itemKey={sendAssetItemKey}
          />
        </div>

        <div className="flex flex-col gap-6">
          <div className="text-body-medium text-typography-secondary">
            <Trans>Solana recipient address</Trans>
          </div>
          <input
            type="text"
            value={recipient}
            onChange={(e) => {
              setRecipient(e.target.value.trim());
              setFormError(undefined);
            }}
            spellCheck={false}
            autoComplete="off"
            disabled={isPending}
            placeholder={t`Wallet address`}
            className="w-full rounded-8 border border-slate-800 bg-slate-800 px-14 py-13 text-16 leading-base
                       outline-none placeholder:text-typography-secondary focus-within:border-blue-300 hover:bg-fill-surfaceElevatedHover"
          />
        </div>

        <div className="flex flex-col gap-6">
          <div className="text-body-medium flex items-center justify-between text-typography-secondary">
            <Trans>Amount</Trans>
            {selectedAsset !== undefined && (
              <div className="flex items-center gap-8">
                {selectedAsset.balance > 0n && !isPending && (
                  <MaxActions qa="solana-send" state={maxActions} onMax={handleMaxClick} />
                )}
                <button type="button" onClick={handleMaxClick} disabled={isPending}>
                  <Trans>Available:</Trans>{" "}
                  <Amount
                    className="text-typography-primary"
                    amount={selectedAsset.balance}
                    decimals={selectedAsset.decimals}
                    isStable={selectedAsset.isStable}
                    symbol={selectedAsset.symbol}
                  />
                </button>
              </div>
            )}
          </div>
          <div className="relative text-16 leading-base">
            <NumberInput
              value={inputValue}
              onValueChange={(e) => {
                setInputValue(e.target.value);
                setFormError(undefined);
              }}
              isDisabled={isPending}
              className="w-full rounded-8 border border-slate-800 bg-slate-800 py-13 pl-14 pr-96 text-16 leading-base
                         focus-within:border-blue-300 hover:bg-fill-surfaceElevatedHover"
              placeholder="0.00"
              maxDecimals={selectedAsset?.decimals}
            />
            <div className="pointer-events-none absolute right-14 top-1/2 flex -translate-y-1/2 items-center gap-8">
              <span className="text-typography-secondary">{selectedAsset?.symbol}</span>
            </div>
          </div>
          <div className="text-body-medium text-typography-secondary numbers">
            <UsdValue usd={amountUsd ?? 0n} />
          </div>
        </div>
      </div>

      <div className="h-32 shrink-0 grow" />

      {selectedAsset && (
        <div className="mb-16 flex flex-col gap-10">
          <SyntheticsInfoRow
            label={<Trans>Estimated time</Trans>}
            valueClassName="numbers"
            value={<Trans>Instant</Trans>}
          />
          <SyntheticsInfoRow
            label={<Trans>Network fee</Trans>}
            labelClassName="whitespace-nowrap"
            value={
              quote.isLoading && !quote.quote ? (
                "..."
              ) : networkFee !== undefined ? (
                <NetworkFeeValue
                  amount={networkFee}
                  decimals={SOL_DECIMALS}
                  usd={networkFeeUsd}
                  symbol="SOL"
                  source={WALLET_NETWORK_FEE_SOURCE}
                  isExpress={false}
                  tooltipContent={t`Solana transactions pay the network fee in SOL from your Wallet`}
                />
              ) : (
                "-"
              )
            }
          />
          {rentLamports !== undefined && (
            <SyntheticsInfoRow
              label={<Trans>Token account rent</Trans>}
              labelClassName="whitespace-nowrap"
              value={
                <NetworkFeeValue
                  amount={rentLamports}
                  decimals={SOL_DECIMALS}
                  usd={rentUsd}
                  symbol="SOL"
                  source={WALLET_NETWORK_FEE_SOURCE}
                  isExpress={false}
                  tooltipContent={t`The recipient has no ${selectedAsset.symbol} account yet. This transfer creates it and pays its rent in SOL from your Wallet.`}
                />
              }
            />
          )}
          <SyntheticsInfoRow label={<Trans>Send fee</Trans>} value={<Trans>No fee</Trans>} />
          <SyntheticsInfoRow
            label={<Trans>Wallet balance</Trans>}
            value={
              <ValueTransition from={formatUsdParts(walletBalanceUsd)} to={formatUsdParts(nextWalletBalanceUsd)} />
            }
          />
        </div>
      )}

      {(formErrorMessage ?? (validationError ? undefined : blockingError)) && (
        <AlertInfoCard type="error" className="mb-16" hideClose>
          {formErrorMessage ?? blockingError}
        </AlertInfoCard>
      )}

      <Button
        variant="primary-action"
        className="w-full shrink-0"
        onClick={handleSend}
        disabled={Boolean(blockingError) || isPending || (quote.isLoading && !quote.quote)}
      >
        {submitText}
      </Button>
    </div>
  );
}

function SendAssetItem({ option }: { option: SendAssetOption }) {
  return (
    <div className="flex items-center justify-between gap-8">
      <div className="flex gap-8">
        <TokenIcon symbol={option.iconSymbol} displaySize={20} />
        <span>
          {option.symbol} <span className="text-body-small text-typography-secondary">{option.name}</span>
        </span>
      </div>
      {option.balance !== undefined && option.balance > 0n && (
        <span className="text-typography-primary numbers">
          {formatAmount(option.balance, option.decimals, 6, true)}
        </span>
      )}
    </div>
  );
}

function sendAssetItemKey(option: SendAssetOption) {
  return option.address;
}

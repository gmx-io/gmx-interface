import { Trans, msg, t } from "@lingui/macro";
import { useLingui } from "@lingui/react";
import { MutableRefObject, ReactNode, useCallback, useMemo, useState } from "react";

import { getContract } from "config/contracts";
import { USD_DECIMALS } from "config/factors";
import { getNetworkFeatures } from "config/features";
import { useConnectModal } from "context/ConnectModalContext/ConnectModalContext";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import {
  usePositionsConstants,
  useTokensData,
  useUserReferralInfo,
  useFeeDiscountFactor,
  useProDiscountFactor,
} from "context/SyntheticsStateContext/hooks/globalsHooks";
import {
  usePositionEditorPosition,
  usePositionEditorPositionState,
} from "context/SyntheticsStateContext/hooks/positionEditorHooks";
import { useSavedAllowedSlippage } from "context/SyntheticsStateContext/hooks/settingsHooks";
import {
  selectIsExpressTransactionAvailable,
  selectIsGmxAccountTradingPaused,
} from "context/SyntheticsStateContext/selectors/expressSelectors";
import {
  selectAccount,
  selectBlockTimestampData,
  selectMarketsInfoData,
  selectMaxAutoCancelOrders,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import { makeSelectOrdersByPositionKey } from "context/SyntheticsStateContext/selectors/orderSelectors";
import {
  selectPositionEditorCollateralInputAmountAndUsd,
  selectPositionEditorDepositMode,
  selectPositionEditorDepositSwapAmounts,
  selectPositionEditorIsBlockedByClosedMarket,
  selectPositionEditorIsCollateralTokenFromGmxAccount,
  selectPositionEditorIsDepositSwapPathMissing,
  selectPositionEditorIsDepositSwapUnfillable,
  selectPositionEditorMaxWithdrawAmount,
  selectPositionEditorMinDepositAmount,
  selectPositionEditorRawMaxWithdrawAmount,
  selectPositionEditorReplacingOrder,
  selectPositionEditorReplacingOrderKey,
  selectPositionEditorSelectedCollateralAddress,
  selectPositionEditorSelectedCollateralToken,
  selectPositionEditorSetCollateralInputValue,
  selectPositionEditorTriggerPrice,
} from "context/SyntheticsStateContext/selectors/positionEditorSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { useTokenPermitsContext } from "context/TokenPermitsContext/TokenPermitsContextProvider";
import { ExpressTxnParams } from "domain/synthetics/express/types";
import { useExpressOrdersParams } from "domain/synthetics/express/useRelayerFeeHandler";
import {
  getExpressParamsForSubmit,
  getExpressTokenPermitBlockReason,
  getGasPaymentTokenToApprove,
  reportMultichainExpressSubmitError,
} from "domain/synthetics/express/validateMultichainExpressSubmit";
import { OrderType } from "domain/synthetics/orders";
import { getIsOrderBatchSent, OrderTxnOrigin } from "domain/synthetics/orders/orderBatch";
import { getOrderTxnButtonOverride, type NativeFeeReserve } from "domain/synthetics/orders/orderTxnSender";
import { buildEditCollateralOrderBatch, orderBatchFromEvmParams } from "domain/synthetics/orders/positionOrderBatches";
import { useIsCurrentOrderTxnTarget, useOrderTxnSender } from "domain/synthetics/orders/useOrderTxnSender";
import {
  addMinDepositExecutionBuffer,
  addMinDepositSlippage,
  getIsPositionInfoLoaded,
} from "domain/synthetics/positions";
import { convertToTokenAmount, convertToUsd, getBalanceByBalanceType } from "domain/synthetics/tokens";
import { getMarkPrice, getMinRequiredCollateralUsdForPosition } from "domain/synthetics/trade";
import { Operation } from "domain/synthetics/trade/usePositionEditorState";
import {
  getCommonError,
  getConditionalDepositError,
  getDepositLeverageWarning,
  getEditCollateralError,
  getExpressError,
  getMarginDepositAutoCancelLimitMessage,
  takeValidationResult,
  ValidationBannerErrorName,
  ValidationButtonTooltipName,
  ValidationResult,
} from "domain/synthetics/trade/utils/validation";
import {
  getApproveButtonText,
  getGasPaymentTokenApprovalTooltip,
  getIsGasPaymentTokenApproval,
} from "domain/tokens/gasPaymentTokenApproval";
import { useTokenApproval } from "domain/tokens/useTokenApproval";
import { useChainId } from "lib/chains";
import { useMultipleWalletExtensionsChainError } from "lib/chains/getMultipleWalletExtensionsChainError";
import { helperToast } from "lib/helperToast";
import { useLocalizedMap } from "lib/i18n";
import { reportHandledRejection } from "lib/metrics/reportHandledRejection";
import {
  initEditCollateralMetricData,
  sendOrderSubmittedMetric,
  sendTxnValidationErrorMetric,
} from "lib/metrics/utils";
import { expandDecimals, formatAmountFree, roundUpDivision } from "lib/numbers";
import { EMPTY_ARRAY } from "lib/objects";
import { useHasOutdatedUi } from "lib/useHasOutdatedUi";
import { userAnalytics } from "lib/userAnalytics";
import type { TokenApproveClickEvent, TokenApproveResultEvent } from "lib/userAnalytics/types";
import { getToken } from "sdk/configs/tokens";
import { bigMath } from "sdk/utils/bigmath";
import { TokenBalanceType } from "sdk/utils/tokens/types";

import { EmbeddedActionButton } from "components/Button/EmbeddedActionButton";
import { MarginDepositInsufficientMessage } from "components/MarginRemediation/MarginRemediationActions";
import { TooltipAction, TooltipContent, TooltipReadMore, TooltipText } from "components/Tooltip/TooltipBlocks";

import SpinnerIcon from "img/ic_spinner.svg?react";

import { usePositionEditorData } from "./hooks/usePositionEditorData";
import { usePositionEditorFees } from "./hooks/usePositionEditorFees";
import { getIsAutoCancelLimitReached } from "./marginDepositAutoCancel";
import { buildMarginDepositBatchParams } from "./marginDepositBatchParams";
import { OPERATION_LABELS } from "./types";

type PositionEditorButtonState = {
  text: ReactNode;
  tooltipContent: ReactNode | null;
  errorBannerContent: ReactNode | null;
  disabled: boolean;
  onSubmit: () => void;
  expressParams: ExpressTxnParams | undefined;
  isExpressLoading: boolean;
  nativeDepositReserve: NativeFeeReserve | undefined;
  bannerErrorName: ValidationBannerErrorName | undefined;
  leverageWarning: string | undefined;
  isGmxAccountTradingPaused?: boolean;
};

export function usePositionEditorButtonState(
  operation: Operation,
  canSwitchGasPaymentToken: boolean,
  maxPayTokenAddress?: string,
  /** The "Max" deposit, undefined until its fee is known. It depends on this hook's fees, so the caller sets it later. */
  maxDepositAmountRef?: MutableRefObject<bigint | undefined>
): PositionEditorButtonState {
  const [editingPositionKey, setEditingPositionKey] = usePositionEditorPositionState();
  const allowedSlippage = useSavedAllowedSlippage();
  const { chainId, srcChainId, networkId } = useChainId();
  const { tokenApprovals, collateralDepositAtPrice, collateralDeposit, collateralWithdrawal } =
    getNetworkFeatures(networkId);
  const { shouldDisableValidationForTesting } = useSettings();
  const tokensData = useTokensData();
  const account = useSelector(selectAccount);
  const sender = useOrderTxnSender();
  const { isWalletReady } = sender;
  const { openConnectModal } = useConnectModal();
  const routerAddress = tokenApprovals ? getContract(chainId, "SyntheticsRouter") : undefined;
  const userReferralInfo = useUserReferralInfo();
  const feeDiscountFactor = useFeeDiscountFactor();
  const proDiscountFactor = useProDiscountFactor();
  const hasOutdatedUi = useHasOutdatedUi();
  const multipleWalletExtensionsChainError = useMultipleWalletExtensionsChainError();
  const position = usePositionEditorPosition();
  // On the account dashboard, selectAccount is the account being viewed, not necessarily the connected wallet.
  const isPositionOwner = sender.isWalletOwner(position?.account);
  const { minCollateralUsd } = usePositionsConstants(position?.marketAddress);
  const localizedOperationLabels = useLocalizedMap(OPERATION_LABELS);
  const blockTimestampData = useSelector(selectBlockTimestampData);
  const selectedCollateralAddress = useSelector(selectPositionEditorSelectedCollateralAddress);
  const isCollateralTokenFromGmxAccount = useSelector(selectPositionEditorIsCollateralTokenFromGmxAccount);
  const selectedCollateralToken = useSelector(selectPositionEditorSelectedCollateralToken);
  const setCollateralInputValue = useSelector(selectPositionEditorSetCollateralInputValue);
  const { collateralDeltaAmount, collateralDeltaUsd } = useSelector(selectPositionEditorCollateralInputAmountAndUsd);
  const { isClassicEnabled: isClassicTokenPermitsEnabled, classicTokenPermits } = useTokenPermitsContext();
  const isExpressTransactionAvailable = useSelector(selectIsExpressTransactionAvailable);
  const marketsInfoData = useSelector(selectMarketsInfoData);
  const depositMode = useSelector(selectPositionEditorDepositMode);
  const triggerPrice = useSelector(selectPositionEditorTriggerPrice);
  const replacingOrderKey = useSelector(selectPositionEditorReplacingOrderKey);
  const replacingOrder = useSelector(selectPositionEditorReplacingOrder);
  const positionOrders = useSelector(makeSelectOrdersByPositionKey(editingPositionKey));
  const maxAutoCancelOrders = useSelector(selectMaxAutoCancelOrders);
  const depositSwapAmounts = useSelector(selectPositionEditorDepositSwapAmounts);
  const isDepositSwapUnfillable = useSelector(selectPositionEditorIsDepositSwapUnfillable);
  const isDepositSwapPathMissing = useSelector(selectPositionEditorIsDepositSwapPathMissing);

  const isDeposit = operation === Operation.Deposit;
  const isAtPriceDeposit = isDeposit && depositMode === "atPrice";
  const isBlockedByClosedMarket = useSelector(selectPositionEditorIsBlockedByClosedMarket);

  const { executionFee } = usePositionEditorFees({
    operation,
  });

  const { nextCollateralUsd, nextLeverage, nextLeverageWithPnl, nextLeverageWithoutPnl, nextLiqPrice, receiveUsd } =
    usePositionEditorData({
      operation,
    });

  const markPrice = position
    ? getMarkPrice({
        prices: position.indexToken.prices,
        isLong: position.isLong,
        isIncrease: isDeposit,
      })
    : undefined;

  const referralCode = userReferralInfo?.referralCodeForTxn;
  const orderBatch = useMemo(() => {
    if (
      !account ||
      !position ||
      !isPositionOwner ||
      !selectedCollateralAddress ||
      !selectedCollateralToken ||
      collateralDeltaAmount === undefined
    ) {
      return undefined;
    }

    const isGmsolMarket = position.marketInfo?.tradeMath === "gmsol";
    if (
      !isGmsolMarket &&
      (!isWalletReady || !tokensData || !marketsInfoData || !executionFee || markPrice === undefined)
    ) {
      return undefined;
    }

    if (isAtPriceDeposit) {
      if (!collateralDepositAtPrice || isGmsolMarket || !executionFee || triggerPrice === undefined) return undefined;
      return orderBatchFromEvmParams({
        origin: OrderTxnOrigin.EditCollateral,
        target: { positionKey: position.key, orderKey: undefined },
        evmTxnParams: buildMarginDepositBatchParams({
          chainId,
          receiver: position.account,
          executionFeeAmount: executionFee.feeTokenAmount,
          executionGasLimit: executionFee.gasLimit,
          referralCode,
          collateralTokenAddress: selectedCollateralAddress,
          collateralDeltaAmount,
          triggerPrice,
          isLong: position.isLong,
          marketAddress: position.marketAddress,
          indexTokenAddress: position.indexToken.address,
          allowedSlippage,
          replacingOrderKey,
          replacingOrder,
        }),
      });
    }

    return buildEditCollateralOrderBatch({
      chainId,
      account: position.account,
      position,
      selectedCollateralToken,
      collateralDeltaAmount,
      isDeposit,
      depositSwapAmounts,
      receiveUsd,
      markPrice,
      executionFee,
      allowedSlippage,
      referralCode,
    });
  }, [
    account,
    allowedSlippage,
    chainId,
    collateralDeltaAmount,
    collateralDepositAtPrice,
    depositSwapAmounts,
    executionFee,
    isAtPriceDeposit,
    isDeposit,
    isPositionOwner,
    isWalletReady,
    markPrice,
    marketsInfoData,
    position,
    receiveUsd,
    referralCode,
    replacingOrder,
    replacingOrderKey,
    selectedCollateralAddress,
    selectedCollateralToken,
    tokensData,
    triggerPrice,
  ]);
  const batchParams = orderBatch?.evmTxnParams;

  const isGmxAccountActionPaused = useSelector(selectIsGmxAccountTradingPaused) && isCollateralTokenFromGmxAccount;

  const {
    expressParams,
    isLoading: isExpressLoading,
    isMultichainSubmitDisabled,
    fastExpressParams,
    asyncExpressParams,
    expressParamsPromise,
  } = useExpressOrdersParams({
    label: "Position Editor",
    maxPayTokenAddress,
    orderParams: batchParams,
    isGmxAccount: isCollateralTokenFromGmxAccount,
    canSwitchGasPaymentToken,
    gasPaymentTokenFallback: "skipApproval",
    classicTokenPermits: tokenApprovals ? classicTokenPermits : undefined,
  });

  const approvalTokens = useMemo(() => {
    const list: { tokenAddress: string; amount: bigint | undefined }[] = [];

    if (isDeposit && selectedCollateralAddress && collateralDeltaAmount !== undefined) {
      list.push({ tokenAddress: selectedCollateralAddress, amount: collateralDeltaAmount });
    }

    const gasPaymentTokenToApprove = getGasPaymentTokenToApprove(expressParams);
    if (gasPaymentTokenToApprove) {
      list.push(gasPaymentTokenToApprove);
    }

    return list;
  }, [isDeposit, selectedCollateralAddress, collateralDeltaAmount, expressParams]);

  const permitBlockReason = getExpressTokenPermitBlockReason(expressParams);

  const {
    tokensToApprove,
    isAllowanceLoaded: isAllowanceLoadedRaw,
    isApproving,
    handleApprove,
    approvalBatch,
  } = useTokenApproval({
    chainId,
    spenderAddress: routerAddress,
    tokens: approvalTokens,
    allowPermit: tokenApprovals && (permitBlockReason === undefined || isClassicTokenPermitsEnabled),
    allowBatch: tokenApprovals && !isExpressTransactionAvailable,
    skip: !isPositionOwner || isCollateralTokenFromGmxAccount || !tokenApprovals,
    metric: {
      flow: "editCollateral",
      isExpress: Boolean(expressParams),
      isExpress1CT: Boolean(expressParams?.subaccount),
      gasPaymentTokenAddress: expressParams?.gasPaymentParams?.gasPaymentTokenAddress,
      payTokenAddress: isDeposit ? selectedCollateralAddress : undefined,
      permitBlockReason,
    },
  });

  const isAllowanceLoaded =
    Boolean(selectedCollateralAddress && collateralDeltaAmount !== undefined) && isAllowanceLoadedRaw;
  const isApprovalStepRequired = isAllowanceLoaded && tokensToApprove.length > 0 && approvalBatch === undefined;

  const target = { positionKey: editingPositionKey, orderKey: undefined };
  const isCurrentTarget = useIsCurrentOrderTxnTarget({
    origin: OrderTxnOrigin.EditCollateral,
    target,
    isOpen: Boolean(position) && (collateralDeposit || collateralWithdrawal),
  });
  const [submittingTarget, setSubmittingTarget] = useState<() => boolean>();
  const isSubmitting = submittingTarget === isCurrentTarget;

  const isBalancesLoading = selectedCollateralToken?.balance === undefined;

  const onClose = useCallback(() => {
    setEditingPositionKey(undefined);
  }, [setEditingPositionKey]);
  const buttonOverride = getOrderTxnButtonOverride({
    sender,
    origin: OrderTxnOrigin.EditCollateral,
    target,
    isCurrentTarget,
    isSubmitting,
    onChecked: onClose,
  });

  const maxWithdrawAmount = useSelector(selectPositionEditorMaxWithdrawAmount);
  const rawMaxWithdrawAmount = useSelector(selectPositionEditorRawMaxWithdrawAmount);

  const setMaxWithdrawal = useCallback(() => {
    if (!selectedCollateralToken) return;

    setCollateralInputValue(formatAmountFree(maxWithdrawAmount, selectedCollateralToken.decimals));
  }, [selectedCollateralToken, maxWithdrawAmount, setCollateralInputValue]);

  const contractMinDepositAmount = useSelector(selectPositionEditorMinDepositAmount);
  // "At price" deposits run at another price, and GMX (Solana) keeps its own checks
  const isContractMinDeposit = isDeposit && !isAtPriceDeposit && position?.marketInfo?.tradeMath !== "gmsol";

  const minDepositUsd = useMemo(() => {
    if (!isDeposit || !getIsPositionInfoLoaded(position) || minCollateralUsd === undefined) {
      return undefined;
    }

    if (isContractMinDeposit) {
      return convertToUsd(
        contractMinDepositAmount,
        selectedCollateralToken?.decimals,
        selectedCollateralToken?.prices.minPrice
      );
    }

    const minRequiredCollateralUsd = getMinRequiredCollateralUsdForPosition({
      position,
      minCollateralUsd,
      userReferralInfo,
      proDiscountFactor,
      feeDiscountFactor,
    });

    const requiredDepositUsd = minRequiredCollateralUsd - position.collateralUsd;

    return requiredDepositUsd > 0 ? requiredDepositUsd : undefined;
  }, [
    contractMinDepositAmount,
    feeDiscountFactor,
    isContractMinDeposit,
    isDeposit,
    minCollateralUsd,
    position,
    proDiscountFactor,
    selectedCollateralToken,
    userReferralInfo,
  ]);

  const shownMinDeposit = useMemo(() => {
    if (!isContractMinDeposit || contractMinDepositAmount === undefined || !selectedCollateralToken) return undefined;

    // typing the shown number has to pass: round up, and read "$200" as 200 USDC when USDC trades below $1
    const { decimals, isStable, prices } = selectedCollateralToken;
    const price = isStable ? bigMath.max(prices.minPrice, expandDecimals(1, USD_DECIMALS)) : prices.minPrice;
    const cent = expandDecimals(1, USD_DECIMALS - 2);
    const usd = roundUpDivision(convertToUsd(contractMinDepositAmount, decimals, price)!, cent) * cent;

    return { usd, amount: roundUpDivision(usd * expandDecimals(1, decimals), price) };
  }, [contractMinDepositAmount, isContractMinDeposit, selectedCollateralToken]);

  const setMinDepositValue = useCallback(() => {
    if (minDepositUsd === undefined || !selectedCollateralToken || !position) return;

    const { decimals, prices } = selectedCollateralToken;

    if (!shownMinDeposit || contractMinDepositAmount === undefined) {
      const amount = convertToTokenAmount(addMinDepositSlippage(minDepositUsd), decimals, prices.minPrice)!;
      setCollateralInputValue(formatAmountFree(amount, decimals));
      return;
    }

    const bufferedAmount = convertToTokenAmount(
      addMinDepositExecutionBuffer(minDepositUsd, position.sizeInUsd),
      decimals,
      prices.minPrice
    )!;
    const balance =
      getBalanceByBalanceType(
        selectedCollateralToken,
        isCollateralTokenFromGmxAccount ? TokenBalanceType.GmxAccount : TokenBalanceType.Wallet
      ) ?? bufferedAmount;
    const maxAmount = maxDepositAmountRef?.current ?? (balance >= bufferedAmount ? balance : 0n);

    // "Max" holds back more than the fee costs, so the balance can cover the minimum when "Max" is below it
    let amount = bigMath.max(shownMinDeposit.amount, bigMath.min(bufferedAmount, maxAmount));
    if (amount > balance && maxAmount >= contractMinDepositAmount) {
      amount = maxAmount;
    }

    setCollateralInputValue(formatAmountFree(amount, decimals));
  }, [
    contractMinDepositAmount,
    isCollateralTokenFromGmxAccount,
    maxDepositAmountRef,
    minDepositUsd,
    position,
    selectedCollateralToken,
    setCollateralInputValue,
    shownMinDeposit,
  ]);

  // mandatory auto-cancel: the limit blocks instead of downgrading like TP/SL
  const isAutoCancelLimitReached = useMemo(
    () => getIsAutoCancelLimitReached({ positionOrders, replacingOrderKey, maxAutoCancelOrders }),
    [maxAutoCancelOrders, positionOrders, replacingOrderKey]
  );

  const validationResult: ValidationResult = useMemo(() => {
    const commonError = getCommonError({
      chainId,
      isConnected: Boolean(account),
      hasOutdatedUi,
    });

    const batchError = sender.getOrderBatchError({
      orderBatch,
      isGmxAccount: isCollateralTokenFromGmxAccount,
      requiresSettledTradeData: false,
    });

    const expressError = getExpressError({
      expressParams,
      tokensData,
    });

    if (isAtPriceDeposit) {
      const conditionalDepositError = getConditionalDepositError({
        collateralDeltaAmount,
        collateralDeltaUsd,
        depositToken: selectedCollateralToken,
        depositAmount: collateralDeltaAmount,
        minDepositUsd,
        isLong: Boolean(position?.isLong),
        markPrice,
        triggerPrice,
        currentLiqPrice: position?.liquidationPrice,
        nextLiqPrice,
        isAutoCancelLimitReached,
      });

      return takeValidationResult(
        commonError,
        sender.blockingError,
        multipleWalletExtensionsChainError,
        conditionalDepositError,
        batchError,
        expressError
      );
    }

    const editCollateralError = getEditCollateralError({
      collateralDeltaAmount,
      collateralDeltaUsd,
      nextLeverage: isDeposit ? nextLeverage : nextLeverageWithoutPnl,
      nextLiqPrice,
      isDeposit,
      position,
      depositToken: selectedCollateralToken,
      depositAmount: collateralDeltaAmount,
      minDepositUsd,
      shownMinDepositUsd: shownMinDeposit?.usd,
      marketInfo: position?.marketInfo,
      maxWithdrawAmount: rawMaxWithdrawAmount,
      isDepositSwapUnfillable,
      isDepositSwapPathMissing,
    });

    return takeValidationResult(
      commonError,
      sender.blockingError,
      multipleWalletExtensionsChainError,
      editCollateralError,
      batchError,
      expressError
    );
  }, [
    chainId,
    account,
    isCollateralTokenFromGmxAccount,
    orderBatch,
    sender,
    hasOutdatedUi,
    multipleWalletExtensionsChainError,
    expressParams,
    tokensData,
    collateralDeltaAmount,
    collateralDeltaUsd,
    isAtPriceDeposit,
    isAutoCancelLimitReached,
    markPrice,
    nextLeverage,
    nextLeverageWithoutPnl,
    nextLiqPrice,
    isDeposit,
    position,
    selectedCollateralToken,
    minDepositUsd,
    shownMinDeposit,
    rawMaxWithdrawAmount,
    triggerPrice,
    isDepositSwapUnfillable,
    isDepositSwapPathMissing,
  ]);

  const isPassingDeposit =
    isContractMinDeposit &&
    collateralDeltaAmount !== undefined &&
    collateralDeltaAmount > 0n &&
    nextCollateralUsd !== undefined &&
    !validationResult.buttonErrorMessage;
  const leverageWarning =
    isPassingDeposit && position?.marketInfo
      ? getDepositLeverageWarning({
          minCollateralFactor: position.marketInfo.minCollateralFactor,
          nextLeverageWithPnl,
          nextLeverageWithoutPnl,
        })
      : undefined;

  const { _ } = useLingui();
  const errorTooltipContent = useMemo(() => {
    if (validationResult.buttonTooltipMessage) {
      return validationResult.buttonTooltipMessage;
    }

    if (validationResult.buttonTooltipName === ValidationButtonTooltipName.liqPriceGtMarkPrice) {
      return _(msg`Position would be liquidated immediately. Reduce the withdrawal amount.`);
    }

    if (validationResult.buttonTooltipName === ValidationButtonTooltipName.maxLeverage) {
      return (
        <TooltipContent>
          <TooltipText>
            <Trans>Reduce withdrawal to match the max.</Trans>
          </TooltipText>
          <TooltipAction onClick={setMaxWithdrawal}>
            <Trans>Set max withdrawal</Trans>
          </TooltipAction>
          <TooltipReadMore href="https://docs.gmx.io/docs/trading/order-types/#max-leverage" />
        </TooltipContent>
      );
    }

    return null;
  }, [_, setMaxWithdrawal, validationResult.buttonTooltipMessage, validationResult.buttonTooltipName]);

  const errorBannerContent = useMemo(() => {
    if (validationResult.buttonTooltipName === ValidationButtonTooltipName.marginDepositAutoCancelLimit) {
      return getMarginDepositAutoCancelLimitMessage();
    }

    if (validationResult.buttonTooltipName === ValidationButtonTooltipName.marginDepositInsufficient) {
      // the deposit input is already on this screen
      return <MarginDepositInsufficientMessage />;
    }

    if (validationResult.buttonTooltipName !== ValidationButtonTooltipName.minDeposit) {
      return null;
    }

    return (
      <div>
        <Trans>
          Accrued borrow and funding fees are deducted from the deposit before it improves the position's margin, and
          any unrealized loss lowers that margin, so the deposit must cover the shortfall.
        </Trans>
        <div className="mt-4">
          <EmbeddedActionButton onClick={setMinDepositValue}>
            <Trans>Set min deposit</Trans>
          </EmbeddedActionButton>
        </div>
      </div>
    );
  }, [setMinDepositValue, validationResult.buttonTooltipName]);

  async function onSubmit() {
    if (buttonOverride) {
      if (!buttonOverride.disabled) await buttonOverride.onClick?.();
      return;
    }
    if (isSubmitting) return;

    if (!isWalletReady) {
      openConnectModal?.();
      return;
    }
    if (!isCurrentTarget() || !position || !sender.isWalletOwner(position.account)) return;

    if (isApprovalStepRequired && selectedCollateralToken) {
      if (!chainId || isApproving) return;

      userAnalytics.pushEvent<TokenApproveClickEvent>({
        event: "TokenApproveAction",
        data: { action: "ApproveClick" },
      });
      handleApprove({
        onApproveFail: () =>
          userAnalytics.pushEvent<TokenApproveResultEvent>({
            event: "TokenApproveAction",
            data: { action: "ApproveFail" },
          }),
      });

      return;
    }

    if (validationResult.buttonErrorMessage && !shouldDisableValidationForTesting) return;

    const orderType = isAtPriceDeposit
      ? OrderType.LimitIncrease
      : isDeposit
        ? OrderType.MarketIncrease
        : OrderType.MarketDecrease;

    const metricData = initEditCollateralMetricData({
      collateralToken: selectedCollateralToken,
      executionFee,
      selectedCollateralAddress,
      marketInfo: position?.marketInfo,
      collateralDeltaAmount,
      swapPath:
        batchParams?.createOrderParams[0]?.orderPayload.addresses.swapPath ??
        orderBatch?.createOrderParams[0]?.swapPath,
      subaccount: expressParams?.subaccount,
      isExpress: Boolean(expressParams),
      orderType,
      isLong: position?.isLong,
      expressParams,
      asyncExpressParams,
      fastExpressParams,
      chainId: srcChainId ?? networkId,
      isCollateralFromMultichain: isCollateralTokenFromGmxAccount,
      orderPayloads: batchParams?.createOrderParams.map((createOrderParams) => createOrderParams.orderPayload),
    });

    sendOrderSubmittedMetric(metricData.metricId);

    if (!orderBatch || !sender.getIsOrderBatchSendable(orderBatch) || !tokensData) {
      helperToast.error(t`Order failed`, {
        tradingErrorInfo: {
          actionName: "Edit Collateral",
          collateral: selectedCollateralToken?.symbol,
          requestId: metricData.requestId,
        },
      });
      sendTxnValidationErrorMetric(metricData.metricId);
      return;
    }

    setSubmittingTarget(() => isCurrentTarget);

    try {
      const fulfilledExpressParams = await expressParamsPromise;
      if (!isCurrentTarget() || !sender.isWalletOwner(position.account)) {
        sendTxnValidationErrorMetric(metricData.metricId);
        return;
      }
      if (
        reportMultichainExpressSubmitError({
          isGmxAccount: isCollateralTokenFromGmxAccount,
          expressParams: fulfilledExpressParams,
          tokensData,
          actionName: "Edit Collateral",
          collateral: selectedCollateralToken?.symbol,
          requestId: metricData.requestId,
          metricId: metricData.metricId,
        })
      ) {
        return;
      }

      const result = await sender.sendOrderTxn({
        orderBatch,
        expressParams: getExpressParamsForSubmit(fulfilledExpressParams),
        tokenPermits: tokenApprovals ? classicTokenPermits : undefined,
        walletCallsBatch: approvalBatch,
        batchFlow: batchParams && isDeposit ? "editCollateral" : undefined,
        isGmxAccount: isCollateralTokenFromGmxAccount,
        simulationParams: shouldDisableValidationForTesting ? undefined : { tokensData, blockTimestampData },
        callback: sender.makeOrderTxnCallback({
          metricId: metricData.metricId,
          requestId: metricData.requestId,
          slippageInputId: undefined,
          actionName: "Edit Collateral",
          collateralSymbol: selectedCollateralToken?.symbol,
        }),
      });

      if (isCurrentTarget() && getIsOrderBatchSent({ orderBatch, result })) onClose();
    } catch (error) {
      reportHandledRejection("positionEditor.submit")(error);
    } finally {
      setSubmittingTarget((pending) => (pending === isCurrentTarget ? undefined : pending));
    }
  }

  const commonParams: Omit<PositionEditorButtonState, "text" | "disabled"> = {
    nativeDepositReserve:
      isDeposit && selectedCollateralToken?.isNative && position?.marketInfo?.tradeMath === "gmsol"
        ? sender.getNativeFeeReserve({
            action: "increase",
            marketInfo: position.marketInfo,
            hasPosition: true,
            sidecarEntries: EMPTY_ARRAY,
          })
        : undefined,
    expressParams,
    isExpressLoading,
    onSubmit,
    tooltipContent: errorTooltipContent,
    errorBannerContent,
    bannerErrorName: validationResult.bannerErrorName,
    leverageWarning,
  };

  if (buttonOverride) return { ...commonParams, text: buttonOverride.text, disabled: buttonOverride.disabled };
  if (position && isWalletReady && !isPositionOwner) {
    return { ...commonParams, text: t`Connect the wallet that owns this position`, disabled: true };
  }

  if (isBlockedByClosedMarket) {
    return {
      ...commonParams,
      text: t`Market closed`,
      tooltipContent: null,
      errorBannerContent: null,
      bannerErrorName: undefined,
      leverageWarning: undefined,
      disabled: !shouldDisableValidationForTesting,
    };
  }

  if (isGmxAccountActionPaused) {
    return {
      ...commonParams,
      text: t`GMX Account trading paused`,
      tooltipContent: null,
      errorBannerContent: null,
      bannerErrorName: undefined,
      leverageWarning: undefined,
      disabled: true,
      isGmxAccountTradingPaused: true,
    };
  }

  if (multipleWalletExtensionsChainError.buttonErrorMessage) {
    return {
      text: multipleWalletExtensionsChainError.buttonErrorMessage,
      disabled: true,
      ...commonParams,
    };
  }

  const getApproveButtonState = (): Pick<PositionEditorButtonState, "text" | "tooltipContent"> => {
    const tokenToApprove = tokensToApprove[0];
    const tokenSymbol = getToken(chainId, tokenToApprove).symbol;
    const isGasPaymentTokenApproval = getIsGasPaymentTokenApproval({
      tokenAddress: tokenToApprove,
      gasPaymentTokenAddress: expressParams?.gasPaymentParams.gasPaymentTokenAddress,
      payTokenAddress: isDeposit ? selectedCollateralAddress : undefined,
    });

    return {
      text: getApproveButtonText({ tokenSymbol, isGasPaymentToken: isGasPaymentTokenApproval }),
      tooltipContent: isGasPaymentTokenApproval
        ? getGasPaymentTokenApprovalTooltip(tokenSymbol)
        : commonParams.tooltipContent,
    };
  };

  if (isApproving && tokensToApprove.length) {
    const { text, tooltipContent } = getApproveButtonState();
    return {
      text: (
        <>
          {text} <SpinnerIcon className="ml-4 animate-spin" />
        </>
      ),
      disabled: true,
      ...commonParams,
      tooltipContent,
    };
  }

  if (isExpressLoading || isMultichainSubmitDisabled) {
    return {
      text: (
        <>
          {t`Loading Express Trading params...`}
          <SpinnerIcon className="ml-4 animate-spin" />
        </>
      ),
      disabled: true,
      ...commonParams,
    };
  }

  if (isSubmitting) {
    return {
      text: (
        <>
          <Trans>Creating order...</Trans>
          <SpinnerIcon className="ml-4 animate-spin" />
        </>
      ),
      disabled: true,
      ...commonParams,
    };
  }

  if (!isAllowanceLoaded || isBalancesLoading) {
    return {
      text: (
        <>
          {t`Loading...`}
          <SpinnerIcon className="ml-4 animate-spin" />
        </>
      ),
      disabled: true,
      ...commonParams,
    };
  }

  if (isApprovalStepRequired && selectedCollateralToken) {
    const { text, tooltipContent } = getApproveButtonState();
    return {
      text,
      disabled: false,
      ...commonParams,
      tooltipContent,
    };
  }

  const submitLabel = isAtPriceDeposit
    ? replacingOrderKey !== undefined
      ? t`Replace margin deposit`
      : t`Create margin deposit`
    : localizedOperationLabels[operation];

  return {
    text: validationResult.buttonErrorMessage || submitLabel,
    disabled: Boolean(validationResult.buttonErrorMessage) && !shouldDisableValidationForTesting,
    ...commonParams,
  };
}

import type { Address } from "viem";

import { USD_DECIMALS } from "config/factors";
import { getUsdgConversionTokenAddress } from "config/usdgPools";
import { getIsMarketClosed } from "domain/synthetics/markets/utils";
import { getIsPositionInfoLoaded, parsePositionKey, substractMaxLeverageSlippage } from "domain/synthetics/positions";
import { convertToTokenAmount, convertToUsd, getBalanceByBalanceType } from "domain/synthetics/tokens";
import { getMaxWithdrawAmount, getMinDepositAmount } from "domain/synthetics/trade";
import { Operation } from "domain/synthetics/trade/usePositionEditorState";
import {
  getIsSwapTooLargeToFill,
  getMaxInstantSwapAmount,
  getShouldDefaultToUsdc,
} from "domain/synthetics/usdgPools/usdcConversion";
import { parseValue, roundUpDivision, truncateToBalanceDisplayDecimals } from "lib/numbers";
import { getSwapAmountsByFromValue } from "sdk/utils/swap/swapValues";
import { TokenBalanceType } from "sdk/utils/tokens/types";

import { SyntheticsState } from "../SyntheticsStateContextProvider";
import { createSelector } from "../utils";
import {
  selectChainId,
  selectClosedMarkets,
  selectMarketsInfoData,
  selectOrdersInfoData,
  makeSelectPositionConstants,
  selectPositionsInfoData,
  selectProDiscountFactor,
  selectFeeDiscountFactor,
  selectTokensData,
  selectUiFeeFactor,
  selectUserReferralInfo,
} from "./globalSelectors";
import { makeSelectFindSwapPath } from "./tradeSelectors";

export const selectPositionEditorEditingPositionKey = (state: SyntheticsState) =>
  state.positionEditor.editingPositionKey;
export const selectPositionEditorSetEditingPositionKey = (state: SyntheticsState) =>
  state.positionEditor.setEditingPositionKey;

export const selectPositionEditorPosition = createSelector((q) => {
  const positionKey = q(selectPositionEditorEditingPositionKey);
  if (!positionKey) return undefined;
  return q((s) => selectPositionsInfoData(s)?.[positionKey]);
});

export const selectPositionEditorCollateralInputValue = (state: SyntheticsState) =>
  state.positionEditor.collateralInputValue;
export const selectPositionEditorSetCollateralInputValue = (state: SyntheticsState) =>
  state.positionEditor.setCollateralInputValue;

const selectPositionEditorSelectedCollateralAddressMap = (state: SyntheticsState) =>
  state.positionEditor.selectedCollateralAddressMap;
export const selectPositionEditorSetSelectedCollateralAddress = (state: SyntheticsState) =>
  state.positionEditor.setSelectedCollateralAddress;

export const selectPositionEditorIsCollateralTokenFromGmxAccount = (state: SyntheticsState) =>
  state.positionEditor.isCollateralTokenFromGmxAccount;
export const selectPositionEditorSetIsCollateralTokenFromGmxAccount = (state: SyntheticsState) =>
  state.positionEditor.setIsCollateralTokenFromGmxAccount;

export const selectPositionEditorDepositPayTokenAddress = (state: SyntheticsState) =>
  state.positionEditor.depositPayTokenAddress;
export const selectPositionEditorSetDepositPayTokenAddress = (state: SyntheticsState) =>
  state.positionEditor.setDepositPayTokenAddress;

// "at price" deposits are limit orders, and a failed swap would freeze them, so only "now" deposits convert
export const selectPositionEditorDepositConversionTokenAddress = createSelector((q) => {
  const positionKey = q(selectPositionEditorEditingPositionKey);

  if (
    !positionKey ||
    q(selectPositionEditorOperation) !== Operation.Deposit ||
    q(selectPositionEditorDepositMode) !== "now"
  ) {
    return undefined;
  }

  return getUsdgConversionTokenAddress(q(selectChainId), parsePositionKey(positionKey).collateralAddress) as
    | Address
    | undefined;
});

export const selectPositionEditorSelectedCollateralAddress = createSelector((q) => {
  const positionKey = q(selectPositionEditorEditingPositionKey);

  if (!positionKey) {
    return;
  }

  const positionCollateralAddress = parsePositionKey(positionKey).collateralAddress as Address;

  const conversionTokenAddress = q(selectPositionEditorDepositConversionTokenAddress);

  if (conversionTokenAddress) {
    const depositPayTokenAddress = q(selectPositionEditorDepositPayTokenAddress);

    if (depositPayTokenAddress) {
      return depositPayTokenAddress;
    }

    const balanceType = q(selectPositionEditorIsCollateralTokenFromGmxAccount)
      ? TokenBalanceType.GmxAccount
      : TokenBalanceType.Wallet;
    const shouldDefaultToUsdc = getShouldDefaultToUsdc({
      usdgBalance: getBalanceByBalanceType(
        q((s) => selectTokensData(s)?.[positionCollateralAddress]),
        balanceType
      ),
      usdcBalance: getBalanceByBalanceType(
        q((s) => selectTokensData(s)?.[conversionTokenAddress]),
        balanceType
      ),
    });

    return shouldDefaultToUsdc ? conversionTokenAddress : positionCollateralAddress;
  }

  const savedAddress = q((s) => selectPositionEditorSelectedCollateralAddressMap(s)?.[positionCollateralAddress]);

  if (!savedAddress) {
    return positionCollateralAddress;
  }

  return savedAddress;
});

export const selectPositionEditorSelectedCollateralToken = createSelector((q) => {
  const tokenAddress = q(selectPositionEditorSelectedCollateralAddress);
  const isCollateralTokenFromGmxAccount = q(selectPositionEditorIsCollateralTokenFromGmxAccount);

  if (!tokenAddress) return;

  const token = q((s) => selectTokensData(s)?.[tokenAddress]);

  if (!token) {
    return;
  }

  if (isCollateralTokenFromGmxAccount) {
    return { ...token, balanceType: TokenBalanceType.GmxAccount, balance: token.gmxAccountBalance };
  }

  return { ...token, balanceType: TokenBalanceType.Wallet, balance: token.walletBalance };
});

export const selectPositionEditorOperation = (state: SyntheticsState) => state.positionEditor.operation;
export const selectPositionEditorSetOperation = (state: SyntheticsState) => state.positionEditor.setOperation;

export const selectPositionEditorDepositMode = (state: SyntheticsState) => state.positionEditor.depositMode;
export const selectPositionEditorSetDepositMode = (state: SyntheticsState) => state.positionEditor.setDepositMode;

export const selectPositionEditorTriggerPriceInputValue = (state: SyntheticsState) =>
  state.positionEditor.triggerPriceInputValue;
export const selectPositionEditorSetTriggerPriceInputValue = (state: SyntheticsState) =>
  state.positionEditor.setTriggerPriceInputValue;

export const selectPositionEditorReplacingOrderKey = (state: SyntheticsState) => state.positionEditor.replacingOrderKey;

export const selectPositionEditorIsMarketClosed = createSelector((q) =>
  getIsMarketClosed(q(selectClosedMarkets), q(selectPositionEditorPosition)?.marketAddress)
);

export const selectPositionEditorIsBlockedByClosedMarket = createSelector((q) => {
  if (!q(selectPositionEditorIsMarketClosed)) {
    return false;
  }

  return !(q(selectPositionEditorOperation) === Operation.Deposit && q(selectPositionEditorDepositMode) === "atPrice");
});
export const selectPositionEditorSetReplacingOrderKey = (state: SyntheticsState) =>
  state.positionEditor.setReplacingOrderKey;

export const selectPositionEditorAtPriceOpenRequest = (state: SyntheticsState) =>
  state.positionEditor.atPriceOpenRequest;
export const selectPositionEditorClearAtPriceOpenRequest = (state: SyntheticsState) =>
  state.positionEditor.clearAtPriceOpenRequest;

export const selectPositionEditorOpenAtPrice = (state: SyntheticsState) => state.positionEditor.openAtPrice;

export const selectPositionEditorOpenDepositNow = (state: SyntheticsState) => state.positionEditor.openDepositNow;

export const selectPositionEditorAddMarginReturnPositionKey = (state: SyntheticsState) =>
  state.positionEditor.addMarginReturnPositionKey;
export const selectPositionEditorSetAddMarginReturnPositionKey = (state: SyntheticsState) =>
  state.positionEditor.setAddMarginReturnPositionKey;

export const selectPositionEditorTriggerPrice = createSelector((q) => {
  const triggerPriceInputValue = q(selectPositionEditorTriggerPriceInputValue);
  const indexToken = q(selectPositionEditorPosition)?.indexToken;

  if (!triggerPriceInputValue || !indexToken) return undefined;

  let triggerPrice = parseValue(triggerPriceInputValue, USD_DECIMALS);

  if (triggerPrice === 0n) {
    triggerPrice = undefined;
  } else if (triggerPrice !== undefined && indexToken.visualMultiplier) {
    triggerPrice = triggerPrice / BigInt(indexToken.visualMultiplier);
  }

  return triggerPrice;
});

export const selectPositionEditorReplacingOrder = createSelector((q) => {
  const replacingOrderKey = q(selectPositionEditorReplacingOrderKey);

  if (!replacingOrderKey) return undefined;

  return q((s) => selectOrdersInfoData(s)?.[replacingOrderKey]);
});

export const selectPositionEditorCollateralInputAmountAndUsd = createSelector((q) => {
  const collateralInputValue = q(selectPositionEditorCollateralInputValue);
  const collateralToken = q(selectPositionEditorSelectedCollateralToken);

  const collateralPrice = collateralToken?.prices.minPrice;
  const collateralDeltaAmount = parseValue(collateralInputValue || "0", collateralToken?.decimals || 0);
  const collateralDeltaUsd = convertToUsd(collateralDeltaAmount, collateralToken?.decimals, collateralPrice);

  return {
    collateralDeltaAmount,
    collateralDeltaUsd,
  };
});

const selectPositionEditorDepositSwapFindSwapPath = createSelector((q) => {
  const position = q(selectPositionEditorPosition);
  const payToken = q(selectPositionEditorSelectedCollateralToken);
  const conversionTokenAddress = q(selectPositionEditorDepositConversionTokenAddress);

  if (!position || !payToken || conversionTokenAddress === undefined || payToken.address !== conversionTokenAddress) {
    return undefined;
  }

  return q(makeSelectFindSwapPath(payToken.address, position.collateralTokenAddress));
});

export const selectPositionEditorDepositSwapAmounts = createSelector((q) => {
  const position = q(selectPositionEditorPosition);
  const payToken = q(selectPositionEditorSelectedCollateralToken);
  const findSwapPath = q(selectPositionEditorDepositSwapFindSwapPath);
  const { collateralDeltaAmount } = q(selectPositionEditorCollateralInputAmountAndUsd);

  if (!position || !payToken || !findSwapPath || collateralDeltaAmount === undefined) {
    return undefined;
  }

  return getSwapAmountsByFromValue({
    tokenIn: payToken,
    tokenOut: position.collateralToken,
    amountIn: collateralDeltaAmount,
    isLimit: false,
    uiFeeFactor: q(selectUiFeeFactor),
    marketsInfoData: q(selectMarketsInfoData),
    chainId: q(selectChainId),
    externalSwapQuoteParams: undefined,
    findSwapPath,
    allowSameTokenSwap: false,
  });
});

export const selectPositionEditorIsDepositSwapUnfillable = createSelector((q) => {
  const swapAmounts = q(selectPositionEditorDepositSwapAmounts);
  const payToken = q(selectPositionEditorSelectedCollateralToken);

  // without market data the route finder returns nothing, which isn't the same as the pool being short
  return (
    q(selectMarketsInfoData) !== undefined &&
    swapAmounts !== undefined &&
    payToken !== undefined &&
    getIsSwapTooLargeToFill({
      tokenIn: payToken,
      amountIn: swapAmounts.amountIn,
      swapPathStats: swapAmounts.swapStrategy.swapPathStats,
    })
  );
});

// amounts below what the route finder converts have no path either, but aren't too large
export const selectPositionEditorIsDepositSwapPathMissing = createSelector((q) => {
  const swapAmounts = q(selectPositionEditorDepositSwapAmounts);

  return (
    q(selectMarketsInfoData) !== undefined &&
    !q(selectPositionEditorIsDepositSwapUnfillable) &&
    swapAmounts !== undefined &&
    swapAmounts.amountIn > 0n &&
    !swapAmounts.swapStrategy.swapPathStats?.swapPath.length
  );
});

export const selectPositionEditorDepositMaxInstantAmount = createSelector((q) => {
  if (!q(selectPositionEditorIsDepositSwapUnfillable)) {
    return undefined;
  }

  const payToken = q(selectPositionEditorSelectedCollateralToken);
  const findSwapPath = q(selectPositionEditorDepositSwapFindSwapPath);
  const { collateralDeltaAmount } = q(selectPositionEditorCollateralInputAmountAndUsd);

  if (!payToken || !findSwapPath || collateralDeltaAmount === undefined) {
    return undefined;
  }

  return getMaxInstantSwapAmount({ tokenIn: payToken, maxAmountIn: collateralDeltaAmount, findSwapPath });
});

// what the Swap tab's instant route pays out for the rest, which decides whether it offers the standard Paxos route
export const selectPositionEditorDepositRestInstantAmountOut = createSelector((q) => {
  const maxInstantAmount = q(selectPositionEditorDepositMaxInstantAmount);
  const position = q(selectPositionEditorPosition);
  const payToken = q(selectPositionEditorSelectedCollateralToken);
  const findSwapPath = q(selectPositionEditorDepositSwapFindSwapPath);
  const { collateralDeltaAmount } = q(selectPositionEditorCollateralInputAmountAndUsd);

  if (
    maxInstantAmount === undefined ||
    !position ||
    !payToken ||
    !findSwapPath ||
    collateralDeltaAmount === undefined ||
    collateralDeltaAmount <= maxInstantAmount
  ) {
    return undefined;
  }

  const swapAmounts = getSwapAmountsByFromValue({
    tokenIn: payToken,
    tokenOut: position.collateralToken,
    amountIn: collateralDeltaAmount - maxInstantAmount,
    isLimit: false,
    uiFeeFactor: q(selectUiFeeFactor),
    marketsInfoData: q(selectMarketsInfoData),
    chainId: q(selectChainId),
    externalSwapQuoteParams: undefined,
    findSwapPath,
    allowSameTokenSwap: false,
  });

  const isUnfillable = getIsSwapTooLargeToFill({
    tokenIn: payToken,
    amountIn: swapAmounts.amountIn,
    swapPathStats: swapAmounts.swapStrategy.swapPathStats,
  });

  return !isUnfillable && swapAmounts.amountOut > 0n ? swapAmounts.amountOut : undefined;
});

/** The smallest "Now" deposit the contract accepts, in the token the trader pays with */
export const selectPositionEditorMinDepositAmount = createSelector((q) => {
  const position = q(selectPositionEditorPosition);
  const payToken = q(selectPositionEditorSelectedCollateralToken);

  if (!getIsPositionInfoLoaded(position) || !payToken) return undefined;

  const { minCollateralUsd } = q(makeSelectPositionConstants(position.marketAddress));

  if (minCollateralUsd === undefined) return undefined;

  const minDepositAmount = getMinDepositAmount({
    position,
    minCollateralUsd,
    userReferralInfo: q(selectUserReferralInfo),
    proDiscountFactor: q(selectProDiscountFactor),
    feeDiscountFactor: q(selectFeeDiscountFactor),
  });
  const findSwapPath = q(selectPositionEditorDepositSwapFindSwapPath);

  if (minDepositAmount === 0n || !findSwapPath) return minDepositAmount;

  const { collateralToken } = position;
  const amountInWithoutFees = convertToTokenAmount(
    convertToUsd(minDepositAmount, collateralToken.decimals, collateralToken.prices.maxPrice),
    payToken.decimals,
    payToken.prices.minPrice
  )!;
  const { amountOut } = getSwapAmountsByFromValue({
    tokenIn: payToken,
    tokenOut: collateralToken,
    amountIn: amountInWithoutFees,
    isLimit: false,
    uiFeeFactor: q(selectUiFeeFactor),
    marketsInfoData: q(selectMarketsInfoData),
    chainId: q(selectChainId),
    externalSwapQuoteParams: undefined,
    findSwapPath,
    allowSameTokenSwap: false,
  });

  return amountOut > 0n ? roundUpDivision(amountInWithoutFees * minDepositAmount, amountOut) : amountInWithoutFees;
});

export const selectPositionEditorRawMaxWithdrawAmount = createSelector((q) => {
  const position = q(selectPositionEditorPosition);

  if (!getIsPositionInfoLoaded(position)) return 0n;

  const collateralToken = q(selectPositionEditorSelectedCollateralToken);
  const { minCollateralUsd } = q(makeSelectPositionConstants(position.marketAddress));

  return getMaxWithdrawAmount({
    position,
    minCollateralUsd,
    collateralPrice: collateralToken?.prices.minPrice,
    collateralDecimals: collateralToken?.decimals,
    userReferralInfo: q(selectUserReferralInfo),
    proDiscountFactor: q(selectProDiscountFactor),
    feeDiscountFactor: q(selectFeeDiscountFactor),
  });
});

export const selectPositionEditorMaxWithdrawAmount = createSelector((q) => {
  const maxWithdrawAmount = q(selectPositionEditorRawMaxWithdrawAmount);
  const collateralToken = q(selectPositionEditorSelectedCollateralToken);

  if (!collateralToken) return maxWithdrawAmount;

  return truncateToBalanceDisplayDecimals(
    substractMaxLeverageSlippage(maxWithdrawAmount),
    collateralToken.decimals,
    collateralToken.isStable
  );
});

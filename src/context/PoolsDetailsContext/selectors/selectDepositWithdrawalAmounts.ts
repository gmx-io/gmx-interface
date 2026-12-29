import {
  selectPoolsDetailsCollateralSwapTokens,
  selectPoolsDetailsDepositFindSwapPath,
  selectPoolsDetailsFirstTokenAddress,
  selectPoolsDetailsFirstTokenAmount,
  selectPoolsDetailsFlags,
  selectPoolsDetailsFocusedInput,
  selectPoolsDetailsGlvInfo,
  selectPoolsDetailsGlvTokenData,
  selectPoolsDetailsIsMarketTokenDeposit,
  selectPoolsDetailsIsTransitRoute,
  selectPoolsDetailsIsWithdrawalSwapEnabled,
  selectPoolsDetailsLongTokenAddress,
  selectPoolsDetailsLongTokenAmount,
  selectPoolsDetailsMarketInfo,
  selectPoolsDetailsMarketOrGlvTokenAmount,
  selectPoolsDetailsMarketTokenData,
  selectPoolsDetailsMarketTokensData,
  selectPoolsDetailsPaySource,
  selectPoolsDetailsSecondTokenAddress,
  selectPoolsDetailsSecondTokenAmount,
  selectPoolsDetailsShortTokenAddress,
  selectPoolsDetailsShortTokenAmount,
  selectPoolsDetailsTransitAmountOut,
  selectPoolsDetailsTransitFeeAmount,
  selectPoolsDetailsWithdrawalCreateFindSwapPath,
  selectPoolsDetailsWithdrawalFindSwapPath,
  selectPoolsDetailsWithdrawalReceiveTokenAddress,
} from "context/PoolsDetailsContext/selectors";
import {
  selectChainId,
  selectMarketsInfoData,
  selectSwapFeeReceiverFactor,
  selectUiFeeFactor,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import { makeSelectFindSwapPath } from "context/SyntheticsStateContext/selectors/tradeSelectors";
import { createSelector } from "context/SyntheticsStateContext/utils";
import { getPlatformTokenBridgeUnit, roundToPlatformTokenBridgeUnit } from "domain/multichain/platformTokenBridgeUnit";
import { convertToUsd, TokenData } from "domain/synthetics/tokens";
import { getDepositAmounts } from "domain/synthetics/trade/utils/deposit";
import { getCollateralAmountForReceive, getWithdrawalAmounts } from "domain/synthetics/trade/utils/withdrawal";
import { convertTokenAddress } from "sdk/configs/tokens";
import { bigMath } from "sdk/utils/bigmath";
import { SwapPricingType } from "sdk/utils/orders/types";
import { DepositAmounts, FindSwapPath, WithdrawalAmounts } from "sdk/utils/trade/types";

export const selectPoolsDetailsSourceChainBridgedToken = createSelector((q): TokenData | undefined => {
  if (q(selectPoolsDetailsPaySource) !== "sourceChain") {
    return undefined;
  }

  const { isDeposit, isWithdrawal } = q(selectPoolsDetailsFlags);
  const glvInfo = q(selectPoolsDetailsGlvInfo);

  if (isWithdrawal) {
    return glvInfo ? q(selectPoolsDetailsGlvTokenData) : q(selectPoolsDetailsMarketTokenData);
  }

  if (isDeposit && glvInfo && q(selectPoolsDetailsIsMarketTokenDeposit)) {
    return q(selectPoolsDetailsMarketTokenData);
  }

  return undefined;
});

// Typed on Pay it is the user's amount; typed on Receive it comes from the quote
const selectPoolsDetailsIsBridgedAmountTyped = createSelector((q) => {
  const { isDeposit } = q(selectPoolsDetailsFlags);
  const focusedInput = q(selectPoolsDetailsFocusedInput);

  return isDeposit ? focusedInput !== "market" : focusedInput === "market";
});

// Smallest amount the bridge delivers, set only while the typed amount is above zero but below it
export const selectPoolsDetailsBridgedAmountMinimum = createSelector((q): bigint | undefined => {
  const bridgedToken = q(selectPoolsDetailsSourceChainBridgedToken);

  if (!bridgedToken || !q(selectPoolsDetailsIsBridgedAmountTyped)) {
    return undefined;
  }

  const { isDeposit } = q(selectPoolsDetailsFlags);
  const typedAmount = isDeposit ? q(selectPoolsDetailsFirstTokenAmount) : q(selectPoolsDetailsMarketOrGlvTokenAmount);
  const unit = getPlatformTokenBridgeUnit(bridgedToken.decimals);

  return typedAmount > 0n && typedAmount < unit ? unit : undefined;
});

// A quote from a typed receive amount is repeated with the bridged amount rounded up to the next whole unit
function requoteWithDeliverableAmount<T>(
  amounts: T,
  bridgedAmount: bigint,
  bridgeDecimals: number | undefined,
  requote: (deliverableAmount: bigint) => T
): T {
  if (bridgeDecimals === undefined) {
    return amounts;
  }

  const deliverableAmount = roundToPlatformTokenBridgeUnit(bridgedAmount, bridgeDecimals, "up");

  return deliverableAmount === bridgedAmount ? amounts : requote(deliverableAmount);
}

export const selectDepositWithdrawalAmounts = createSelector((q): DepositAmounts | WithdrawalAmounts | undefined => {
  const chainId = q(selectChainId);
  const uiFeeFactor = q(selectUiFeeFactor);
  const swapFeeReceiverFactor = q(selectSwapFeeReceiverFactor);

  const { isDeposit, isWithdrawal } = q(selectPoolsDetailsFlags);
  const glvInfo = q(selectPoolsDetailsGlvInfo);
  const glvToken = q(selectPoolsDetailsGlvTokenData);
  const marketInfo = q(selectPoolsDetailsMarketInfo);
  const marketTokensData = q(selectPoolsDetailsMarketTokensData);
  const marketToken = q(selectPoolsDetailsMarketTokenData);
  const focusedInput = q(selectPoolsDetailsFocusedInput);

  const marketOrGlvTokenAmount = q(selectPoolsDetailsMarketOrGlvTokenAmount);

  const { isPair } = q(selectPoolsDetailsFlags);
  const longTokenAmount = q(selectPoolsDetailsLongTokenAmount);
  const shortTokenAmount = q(selectPoolsDetailsShortTokenAmount);
  const longTokenAddress = q(selectPoolsDetailsLongTokenAddress);
  const shortTokenAddress = q(selectPoolsDetailsShortTokenAddress);
  const firstTokenAddress = q(selectPoolsDetailsFirstTokenAddress);
  const secondTokenAddress = q(selectPoolsDetailsSecondTokenAddress);
  const firstTokenAmount = q(selectPoolsDetailsFirstTokenAmount);
  const secondTokenAmount = q(selectPoolsDetailsSecondTokenAmount);
  const isMarketTokenDeposit = q(selectPoolsDetailsIsMarketTokenDeposit);
  const collateralSwapTokens = q(selectPoolsDetailsCollateralSwapTokens);
  const depositFindSwapPath = q(selectPoolsDetailsDepositFindSwapPath);
  const isTransitRoute = q(selectPoolsDetailsIsTransitRoute);
  const transitAmountOut = q(selectPoolsDetailsTransitAmountOut);
  const transitFeeAmount = q(selectPoolsDetailsTransitFeeAmount) ?? 0n;

  const receiveTokenAddress = q(selectPoolsDetailsWithdrawalReceiveTokenAddress);
  const withdrawalFindSwapPath = q(selectPoolsDetailsWithdrawalFindSwapPath);
  const withdrawalCreateFindSwapPath = q(selectPoolsDetailsWithdrawalCreateFindSwapPath);

  const bridgedToken = q(selectPoolsDetailsSourceChainBridgedToken);
  const isBridgedAmountTyped = q(selectPoolsDetailsIsBridgedAmountTyped);

  if (!marketInfo || !marketToken || !marketTokensData || (glvInfo && !glvToken)) {
    return undefined;
  }

  let marketTokenAmount = 0n;
  if (isDeposit && isMarketTokenDeposit) {
    if (firstTokenAddress !== undefined && firstTokenAddress === marketInfo.marketTokenAddress) {
      marketTokenAmount += firstTokenAmount;
    }
    if (secondTokenAddress !== undefined && secondTokenAddress === marketInfo.marketTokenAddress) {
      marketTokenAmount += secondTokenAmount;
    }
  } else {
    marketTokenAmount = marketOrGlvTokenAmount;
  }

  let glvTokenAmount = 0n;
  if (glvInfo) {
    glvTokenAmount = marketOrGlvTokenAmount;
  }

  // The bridge delivers whole units only: a typed pay amount drops the rest, a typed receive amount pays the next unit
  const isBridgedGlv = bridgedToken !== undefined && bridgedToken.address === glvInfo?.glvTokenAddress;
  if (bridgedToken && isBridgedAmountTyped) {
    if (isBridgedGlv) {
      glvTokenAmount = roundToPlatformTokenBridgeUnit(glvTokenAmount, bridgedToken.decimals, "down");
    } else {
      marketTokenAmount = roundToPlatformTokenBridgeUnit(marketTokenAmount, bridgedToken.decimals, "down");
    }
  }

  const requoteBridgeDecimals = bridgedToken && !isBridgedAmountTyped ? bridgedToken.decimals : undefined;

  if (isDeposit) {
    const isPaidWithTransitAmountOut =
      collateralSwapTokens !== undefined && isTransitRoute && transitAmountOut !== undefined;
    const depositShortTokenAmount = isPaidWithTransitAmountOut ? transitAmountOut : shortTokenAmount;

    const includeLongToken = isPair
      ? true
      : firstTokenAddress !== undefined &&
        convertTokenAddress(chainId, firstTokenAddress, "wrapped") === longTokenAddress;
    const includeShortToken =
      isPair ||
      collateralSwapTokens !== undefined ||
      (firstTokenAddress !== undefined &&
        convertTokenAddress(chainId, firstTokenAddress, "wrapped") === shortTokenAddress);

    let adjustedLongTokenAmount = longTokenAmount;
    let adjustedShortTokenAmount = depositShortTokenAmount;

    // adjust for same collateral
    if (marketInfo.isSameCollaterals) {
      const positiveAmount = bigMath.max(longTokenAmount, depositShortTokenAmount);

      adjustedLongTokenAmount = positiveAmount / 2n;
      adjustedShortTokenAmount = positiveAmount - adjustedLongTokenAmount;
    }

    const depositParams: Parameters<typeof getDepositAmounts>[0] = {
      marketInfo,
      marketToken,
      longToken: marketInfo.longToken,
      shortToken: marketInfo.shortToken,
      longTokenAmount: adjustedLongTokenAmount,
      shortTokenAmount: adjustedShortTokenAmount,
      marketTokenAmount,
      glvTokenAmount,
      includeLongToken,
      includeShortToken,
      uiFeeFactor,
      swapFeeReceiverFactor,
      strategy: focusedInput === "market" ? "byMarketToken" : "byCollaterals",
      isMarketTokenDeposit,
      glvInfo,
      glvToken: glvToken!,
      initialShortToken: collateralSwapTokens?.token,
      initialShortTokenAmount: firstTokenAmount,
      findSwapPath: depositFindSwapPath,
    };
    const depositAmounts = getDepositAmounts(depositParams);

    return requoteWithDeliverableAmount(
      depositAmounts,
      depositAmounts.marketTokenAmount,
      requoteBridgeDecimals,
      (marketTokenAmount) => getDepositAmounts({ ...depositParams, marketTokenAmount, strategy: "byCollaterals" })
    );
  } else if (isWithdrawal) {
    let strategy: "byMarketToken" | "byLongCollateral" | "byShortCollateral" | "byCollaterals" = "byMarketToken";
    if (focusedInput === "market") {
      strategy = "byMarketToken";
    } else if (focusedInput === "first") {
      strategy = "byLongCollateral";
    } else {
      strategy = "byShortCollateral";
    }

    // Paxos converts 1:1 less its fee, so the sale has to pay the typed amount plus the fee
    const isPaidByTransit = collateralSwapTokens !== undefined && isTransitRoute;
    const transitOfferAmount = firstTokenAmount > 0n ? firstTokenAmount + transitFeeAmount : 0n;

    const withdrawalParams: Parameters<typeof getWithdrawalAmounts>[0] = {
      marketInfo,
      marketToken,
      marketTokenAmount,
      longTokenAmount: isPaidByTransit ? transitOfferAmount : longTokenAmount,
      shortTokenAmount,
      strategy,
      uiFeeFactor,
      glvInfo,
      glvTokenAmount,
      glvToken,
      findSwapPath: withdrawalFindSwapPath,
      createFindSwapPath: withdrawalCreateFindSwapPath,
      chainId,
      marketsInfoData: q(selectMarketsInfoData),
      swapFeeReceiverFactor,
      wrappedReceiveTokenAddress: receiveTokenAddress,
      receiveToken: isPaidByTransit ? undefined : collateralSwapTokens?.token,
      receiveTokenAmount: firstTokenAmount,
      isSameCollaterals: marketInfo.isSameCollaterals,
    };
    const withdrawalAmounts = getWithdrawalAmounts(withdrawalParams);

    return requoteWithDeliverableAmount(
      withdrawalAmounts,
      isBridgedGlv ? withdrawalAmounts.glvTokenAmount : withdrawalAmounts.marketTokenAmount,
      requoteBridgeDecimals,
      (deliverableAmount) =>
        getWithdrawalAmounts({
          ...withdrawalParams,
          ...(isBridgedGlv ? { glvTokenAmount: deliverableAmount } : { marketTokenAmount: deliverableAmount }),
          strategy: "byMarketToken",
        })
    );
  }

  return undefined;
});

// The GM or GLV amount a source chain bridges, as quoted and signed
export const selectPoolsDetailsSourceChainBridgedAmount = createSelector((q): bigint | undefined => {
  const bridgedToken = q(selectPoolsDetailsSourceChainBridgedToken);
  const amounts = q(selectDepositWithdrawalAmounts);

  if (!bridgedToken || !amounts) {
    return undefined;
  }

  return bridgedToken.address === q(selectPoolsDetailsGlvInfo)?.glvTokenAddress
    ? amounts.glvTokenAmount
    : amounts.marketTokenAmount;
});

// The USDG to sell for an amount typed into Receive depends on the route, so the route is chosen by the typed amount.
// Paxos converts 1:1, so it reads as USDG.
export const selectPoolsDetailsTypedReceiveRouteAmount = createSelector((q): bigint | undefined => {
  const { isWithdrawal } = q(selectPoolsDetailsFlags);
  const isReceiveTyped = q(selectPoolsDetailsFocusedInput) !== "market";
  const collateralSwapTokens = q(selectPoolsDetailsCollateralSwapTokens);

  if (!isWithdrawal || !isReceiveTyped || !collateralSwapTokens || !q(selectPoolsDetailsIsWithdrawalSwapEnabled)) {
    return undefined;
  }

  return q(selectPoolsDetailsFirstTokenAmount);
});

export const selectPoolsDetailsCollateralSwapTotalFeesDeltaUsd = createSelector((q): bigint | undefined => {
  const { isDeposit } = q(selectPoolsDetailsFlags);
  const collateralSwapTokens = q(selectPoolsDetailsCollateralSwapTokens);
  const amounts = q(selectDepositWithdrawalAmounts);
  const firstTokenAmount = q(selectPoolsDetailsFirstTokenAmount);

  if (!collateralSwapTokens || !amounts) {
    return undefined;
  }

  // the pool can't swap, so only a Paxos conversion after the sale can pay USDC
  if (!isDeposit && !q(selectPoolsDetailsIsWithdrawalSwapEnabled)) {
    return undefined;
  }

  const { token, collateralToken } = collateralSwapTokens;
  let usdIn: bigint;
  let findSwapPath: FindSwapPath;

  if (isDeposit) {
    usdIn = convertToUsd(firstTokenAmount, token.decimals, token.prices.minPrice)!;
    findSwapPath = q(makeSelectFindSwapPath(token.address, collateralToken.address, SwapPricingType.Swap));
  } else {
    const typedReceiveRouteAmount = q(selectPoolsDetailsTypedReceiveRouteAmount);

    usdIn = convertToUsd(
      typedReceiveRouteAmount ?? amounts.longTokenAmount + amounts.shortTokenAmount,
      collateralToken.decimals,
      collateralToken.prices.minPrice
    )!;
    findSwapPath = q(makeSelectFindSwapPath(collateralToken.address, token.address, SwapPricingType.Swap));

    if (typedReceiveRouteAmount !== undefined) {
      // The pool route sells more than the typed amount, and near the pool's limit only the typed amount fits
      const poolRouteAmount = getCollateralAmountForReceive({
        receiveToken: token,
        receiveTokenAmount: typedReceiveRouteAmount,
        collateralToken,
        findSwapPath,
      });

      if (!findSwapPath(convertToUsd(poolRouteAmount, collateralToken.decimals, collateralToken.prices.minPrice)!)) {
        return undefined;
      }
    }
  }

  if (usdIn <= 0n) {
    return undefined;
  }

  const swapPathStats = findSwapPath(usdIn);

  if (!swapPathStats) {
    return undefined;
  }

  return swapPathStats.totalFeesDeltaUsd;
});

export const selectPoolsDetailsDepositCollateralSwapAmountOut = createSelector((q): bigint | undefined => {
  const { isDeposit } = q(selectPoolsDetailsFlags);
  const collateralSwapTokens = q(selectPoolsDetailsCollateralSwapTokens);
  const isTransitRoute = q(selectPoolsDetailsIsTransitRoute);

  if (!isDeposit || !collateralSwapTokens) {
    return undefined;
  }

  if (isTransitRoute) {
    return q(selectPoolsDetailsTransitAmountOut);
  }

  const amounts = q(selectDepositWithdrawalAmounts) as DepositAmounts | undefined;

  return amounts?.shortTokenSwapPathStats?.amountOut;
});

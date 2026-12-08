import {
  selectPoolsDetailsCollateralSwapTokens,
  selectPoolsDetailsDepositFindSwapPath,
  selectPoolsDetailsFirstTokenAddress,
  selectPoolsDetailsFirstTokenAmount,
  selectPoolsDetailsFlags,
  selectPoolsDetailsFocusedInput,
  selectPoolsDetailsGlvInfo,
  selectPoolsDetailsIsMarketTokenDeposit,
  selectPoolsDetailsIsTransitRoute,
  selectPoolsDetailsLongTokenAddress,
  selectPoolsDetailsLongTokenAmount,
  selectPoolsDetailsMarketInfo,
  selectPoolsDetailsMarketOrGlvTokenAmount,
  selectPoolsDetailsMarketTokenData,
  selectPoolsDetailsMarketTokensData,
  selectPoolsDetailsSecondTokenAddress,
  selectPoolsDetailsSecondTokenAmount,
  selectPoolsDetailsShortTokenAddress,
  selectPoolsDetailsShortTokenAmount,
  selectPoolsDetailsTransitAmountOut,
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
import { convertToUsd } from "domain/synthetics/tokens";
import { getDepositAmounts } from "domain/synthetics/trade/utils/deposit";
import { getWithdrawalAmounts } from "domain/synthetics/trade/utils/withdrawal";
import { convertTokenAddress } from "sdk/configs/tokens";
import { bigMath } from "sdk/utils/bigmath";
import { SwapPricingType } from "sdk/utils/orders/types";
import { DepositAmounts, FindSwapPath, WithdrawalAmounts } from "sdk/utils/trade/types";

export const selectDepositWithdrawalAmounts = createSelector((q): DepositAmounts | WithdrawalAmounts | undefined => {
  const chainId = q(selectChainId);
  const uiFeeFactor = q(selectUiFeeFactor);
  const swapFeeReceiverFactor = q(selectSwapFeeReceiverFactor);

  const { isDeposit, isWithdrawal } = q(selectPoolsDetailsFlags);
  const glvInfo = q(selectPoolsDetailsGlvInfo);
  const glvToken = glvInfo?.glvToken;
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

  const receiveTokenAddress = q(selectPoolsDetailsWithdrawalReceiveTokenAddress);
  const withdrawalFindSwapPath = q(selectPoolsDetailsWithdrawalFindSwapPath);

  if (!marketInfo || !marketToken || !marketTokensData) {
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

    return getDepositAmounts({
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
    });
  } else if (isWithdrawal) {
    let strategy: "byMarketToken" | "byLongCollateral" | "byShortCollateral" | "byCollaterals" = "byMarketToken";
    if (focusedInput === "market") {
      strategy = "byMarketToken";
    } else if (focusedInput === "first") {
      strategy = "byLongCollateral";
    } else {
      strategy = "byShortCollateral";
    }

    return getWithdrawalAmounts({
      marketInfo,
      marketToken,
      marketTokenAmount,
      longTokenAmount,
      shortTokenAmount,
      strategy,
      uiFeeFactor,
      glvInfo,
      glvTokenAmount,
      glvToken,
      findSwapPath: withdrawalFindSwapPath,
      chainId,
      marketsInfoData: q(selectMarketsInfoData),
      swapFeeReceiverFactor,
      wrappedReceiveTokenAddress: receiveTokenAddress,
      receiveToken: collateralSwapTokens?.token,
      receiveTokenAmount: firstTokenAmount,
      isSameCollaterals: marketInfo.isSameCollaterals,
    });
  }

  return undefined;
});

export const selectPoolsDetailsCollateralSwapTotalFeesDeltaUsd = createSelector((q): bigint | undefined => {
  const { isDeposit } = q(selectPoolsDetailsFlags);
  const collateralSwapTokens = q(selectPoolsDetailsCollateralSwapTokens);
  const amounts = q(selectDepositWithdrawalAmounts);
  const firstTokenAmount = q(selectPoolsDetailsFirstTokenAmount);

  if (!collateralSwapTokens || !amounts) {
    return undefined;
  }

  const { token, collateralToken } = collateralSwapTokens;
  let usdIn: bigint;
  let findSwapPath: FindSwapPath;

  if (isDeposit) {
    usdIn = convertToUsd(firstTokenAmount, token.decimals, token.prices.minPrice)!;
    findSwapPath = q(makeSelectFindSwapPath(token.address, collateralToken.address, SwapPricingType.Swap));
  } else {
    usdIn = convertToUsd(
      amounts.longTokenAmount + amounts.shortTokenAmount,
      collateralToken.decimals,
      collateralToken.prices.minPrice
    )!;
    findSwapPath = q(makeSelectFindSwapPath(collateralToken.address, token.address, SwapPricingType.Swap));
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

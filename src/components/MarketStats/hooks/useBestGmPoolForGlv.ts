import { useEffect, useMemo } from "react";

import { isDepositDisabledMarket } from "config/static/markets";
import {
  selectPoolsDetailsFlags,
  selectPoolsDetailsFocusedInput,
  selectPoolsDetailsGlvInfo,
  selectPoolsDetailsGlvTokenAmount,
  selectPoolsDetailsIsMarketForGlvSelectedManually,
  selectPoolsDetailsIsMarketTokenDeposit,
  selectPoolsDetailsLongTokenAddress,
  selectPoolsDetailsLongTokenAmount,
  selectPoolsDetailsSelectedMarketAddressForGlv,
  selectPoolsDetailsSetIsMarketForGlvSelectedManually,
  selectPoolsDetailsSetSelectedMarketAddressForGlv,
  selectPoolsDetailsShortTokenAddress,
  selectPoolsDetailsShortTokenAmount,
  selectPoolsDetailsWithdrawalCreateFindSwapPath,
  selectPoolsDetailsWithdrawalReceiveTokenAddress,
} from "context/PoolsDetailsContext/selectors";
import { selectPoolsDetailsDepositCollateralSwapAmountOut } from "context/PoolsDetailsContext/selectors/selectDepositWithdrawalAmounts";
import {
  selectMarketsInfoData,
  selectSwapFeeReceiverFactor,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { getAvailableUsdLiquidityForCollateral } from "domain/synthetics/markets";
import { getPricedGlvToken, isGlvInfo } from "domain/synthetics/markets/glv";
import { TokenData, TokensData } from "domain/synthetics/tokens";
import { getDepositAmounts } from "domain/synthetics/trade/utils/deposit";
import { getGmSwapError } from "domain/synthetics/trade/utils/validation";
import { getWithdrawalAmounts } from "domain/synthetics/trade/utils/withdrawal";
import { useChainId } from "lib/chains";
import { absDiffBps } from "lib/numbers";
import { usePrevious } from "lib/usePrevious";
import { bigMath } from "sdk/utils/bigmath";
import { WithdrawalAmounts } from "sdk/utils/trade/types";

import {
  useDepositableGlvGmMarketAddresses,
  useGlvGmMarketsWithComposition,
} from "./useMarketGlvGmMarketsCompositions";

const AMOUNT_CHANGE_THRESHOLD_BPS = 50n; // 0.5%

export const useBestGmPoolAddressForGlv = ({
  uiFeeFactor,
  marketTokenAmount,
  marketTokensData,
}: {
  uiFeeFactor: bigint;
  marketTokenAmount: bigint;
  marketTokensData: TokensData | undefined;
}) => {
  const { chainId, srcChainId } = useChainId();

  const glvInfo = useSelector(selectPoolsDetailsGlvInfo);
  const glvTokenAmount = useSelector(selectPoolsDetailsGlvTokenAmount);
  const { isDeposit } = useSelector(selectPoolsDetailsFlags);
  const marketsWithComposition = useGlvGmMarketsWithComposition(isDeposit, glvInfo?.glvTokenAddress);
  const isMarketTokenDeposit = useSelector(selectPoolsDetailsIsMarketTokenDeposit);
  const focusedInput = useSelector(selectPoolsDetailsFocusedInput);
  const isMarketForGlvSelectedManually = useSelector(selectPoolsDetailsIsMarketForGlvSelectedManually);

  const isEligible = useMemo(() => {
    return glvInfo && isGlvInfo(glvInfo) && marketsWithComposition.length > 0 && !isMarketTokenDeposit;
  }, [glvInfo, marketsWithComposition, isMarketTokenDeposit]);

  const longTokenAmount = useSelector(selectPoolsDetailsLongTokenAmount);
  const longTokenAddress = useSelector(selectPoolsDetailsLongTokenAddress);
  const shortTokenAmount = useSelector(selectPoolsDetailsShortTokenAmount);
  const collateralSwapAmountOut = useSelector(selectPoolsDetailsDepositCollateralSwapAmountOut);
  const depositShortTokenAmount = collateralSwapAmountOut ?? shortTokenAmount;
  const shortTokenAddress = useSelector(selectPoolsDetailsShortTokenAddress);
  const selectedMarketForGlv = useSelector(selectPoolsDetailsSelectedMarketAddressForGlv);
  const setSelectedMarketAddressForGlv = useSelector(selectPoolsDetailsSetSelectedMarketAddressForGlv);
  const setIsMarketForGlvSelectedManually = useSelector(selectPoolsDetailsSetIsMarketForGlvSelectedManually);
  const depositableMarketAddresses = useDepositableGlvGmMarketAddresses();
  const swapFeeReceiverFactor = useSelector(selectSwapFeeReceiverFactor);
  const withdrawalReceiveTokenAddress = useSelector(selectPoolsDetailsWithdrawalReceiveTokenAddress);
  const withdrawalCreateFindSwapPath = useSelector(selectPoolsDetailsWithdrawalCreateFindSwapPath);
  const marketsInfoData = useSelector(selectMarketsInfoData);

  const markets = useMemo(() => {
    const glvToken = getPricedGlvToken(glvInfo);

    if (!isEligible || !glvInfo || !glvToken) {
      return [];
    }

    const positiveAmount = bigMath.max(longTokenAmount, depositShortTokenAmount);

    const candidateMarkets = isDeposit
      ? marketsWithComposition.filter(
          (marketConfig) => !isDepositDisabledMarket(chainId, marketConfig.market.marketTokenAddress)
        )
      : marketsWithComposition;

    const rows = [...candidateMarkets].map((marketConfig) => {
      const marketInfo = marketConfig.market;

      const adjustedLongTokenAmount = marketInfo.isSameCollaterals ? positiveAmount / 2n : longTokenAmount;
      const adjustedShortTokenAmount = marketInfo.isSameCollaterals
        ? positiveAmount - adjustedLongTokenAmount
        : depositShortTokenAmount;

      const withdrawalReceiveToken =
        isDeposit || marketInfo.isSameCollaterals
          ? undefined
          : [marketInfo.longToken, marketInfo.shortToken].find(
              (token) => token.address === withdrawalReceiveTokenAddress
            );

      const getPoolWithdrawalAmounts = (receiveToken: TokenData | undefined) =>
        getWithdrawalAmounts({
          marketInfo,
          marketToken: marketConfig.token,
          marketTokenAmount: 0n,
          longTokenAmount: 0n,
          shortTokenAmount: 0n,
          uiFeeFactor,
          strategy: "byMarketToken",
          glvInfo,
          glvToken,
          glvTokenAmount: glvTokenAmount ?? 0n,
          createFindSwapPath: withdrawalCreateFindSwapPath,
          chainId,
          marketsInfoData,
          swapFeeReceiverFactor,
          wrappedReceiveTokenAddress: receiveToken ? withdrawalReceiveTokenAddress : undefined,
        });

      const withdrawalAmounts = isDeposit ? undefined : getPoolWithdrawalAmounts(undefined);

      const amounts =
        withdrawalAmounts ??
        getDepositAmounts({
          marketInfo,
          marketToken: marketConfig.token,
          longToken: marketInfo.longToken,
          shortToken: marketInfo.shortToken,
          longTokenAmount: adjustedLongTokenAmount,
          shortTokenAmount: adjustedShortTokenAmount,
          marketTokenAmount,
          includeLongToken: adjustedLongTokenAmount > 0n,
          includeShortToken: adjustedShortTokenAmount > 0n,
          uiFeeFactor,
          swapFeeReceiverFactor,
          glvTokenAmount: glvTokenAmount ?? 0n,
          strategy: focusedInput === "market" ? "byMarketToken" : "byCollaterals",
          isMarketTokenDeposit: false,
          glvInfo,
          glvToken,
        });

      const longTokenLiquidityUsd = getAvailableUsdLiquidityForCollateral(marketInfo, true);
      const shortTokenLiquidityUsd = getAvailableUsdLiquidityForCollateral(marketInfo, false);

      const getError = (
        poolAmounts: typeof amounts,
        poolWithdrawalAmounts: WithdrawalAmounts | undefined,
        receiveToken: TokenData | undefined
      ) =>
        getGmSwapError({
          isDeposit,
          marketInfo,
          glvInfo,
          marketToken: marketConfig.token,
          payLongToken: marketInfo.longToken,
          payShortToken: marketInfo.shortToken,
          marketTokenAmount,
          glvTokenAmount: isDeposit ? poolAmounts.glvTokenAmount : glvTokenAmount ?? 0n,
          glvToken,
          glvTokenUsd: poolAmounts.glvTokenUsd,
          marketTokenUsd: poolAmounts.marketTokenUsd,
          longTokenAmount: poolAmounts.longTokenAmount,
          shortTokenAmount: poolAmounts.shortTokenAmount,
          initialShortTokenAmount: undefined,
          longTokenUsd: poolAmounts.longTokenUsd,
          shortTokenUsd: poolAmounts.shortTokenUsd,
          longTokenLiquidityUsd,
          shortTokenLiquidityUsd,
          fees: undefined,
          priceImpactUsd: poolAmounts.swapPriceImpactDeltaUsd,
          marketTokensData,
          paySource: "settlementChain",
          isPair: false,
          chainId,
          srcChainId,
          isMarketTokenDeposit,
          typedReceiveAmount: isDeposit && focusedInput === "market" ? glvTokenAmount : undefined,
          withdrawalReceiveToken: receiveToken,
          withdrawalAmounts: poolWithdrawalAmounts,
          swapFeeReceiverFactor,
        }).buttonErrorMessage;

      const isDepositable =
        depositableMarketAddresses === undefined || depositableMarketAddresses.has(marketInfo.marketTokenAddress);

      return {
        isValid: getError(amounts, withdrawalAmounts, undefined) === undefined,
        getIsReceiveSwapValid: withdrawalReceiveToken
          ? () => {
              const swapAmounts = getPoolWithdrawalAmounts(withdrawalReceiveToken);

              return getError(swapAmounts, swapAmounts, withdrawalReceiveToken) === undefined;
            }
          : undefined,
        isDepositable,
        market: marketConfig.market,
        amount: amounts.glvTokenUsd,
        payUsd: amounts.longTokenUsd + amounts.shortTokenUsd,
        composition: marketConfig.composition,
      };
    });

    const receiveSwapCandidates = rows
      .filter((row) => row.isValid && row.getIsReceiveSwapValid)
      .sort((a, b) => b.composition - a.composition);

    for (const row of receiveSwapCandidates) {
      row.isValid = row.getIsReceiveSwapValid?.() ?? true;

      if (row.isValid) {
        break;
      }
    }

    return rows;
  }, [
    isEligible,
    glvInfo,
    longTokenAmount,
    marketsWithComposition,
    depositShortTokenAmount,
    marketTokenAmount,
    uiFeeFactor,
    swapFeeReceiverFactor,
    glvTokenAmount,
    focusedInput,
    isDeposit,
    depositableMarketAddresses,
    marketTokensData,
    chainId,
    srcChainId,
    isMarketTokenDeposit,
    withdrawalReceiveTokenAddress,
    withdrawalCreateFindSwapPath,
    marketsInfoData,
  ]);

  const byAmount = useMemo(
    () =>
      [...markets]
        .sort((a, b) => {
          if (a.isDepositable !== b.isDepositable) {
            return a.isDepositable ? -1 : 1;
          }

          if (a.isValid && !b.isValid) {
            return -1;
          }

          if (!a.isValid && b.isValid) {
            return 1;
          }

          // Quoted from Receive every pool mints the same amount, so the best one asks for the least pay
          if (focusedInput === "market") {
            return a.payUsd < b.payUsd ? -1 : 1;
          }

          return b.amount > a.amount ? 1 : -1;
        })
        .map(({ market }) => market),
    [markets, focusedInput]
  );

  const byComposition = useMemo(
    () =>
      [...markets]
        .sort((a, b) => {
          if (a.isDepositable !== b.isDepositable) {
            return a.isDepositable ? -1 : 1;
          }

          if (a.isValid && !b.isValid) {
            return -1;
          }

          if (!a.isValid && b.isValid) {
            return 1;
          }

          return b.composition > a.composition ? 1 : -1;
        })
        .map(({ market }) => market),
    [markets]
  );

  const bestGmMarketAddress = useMemo(() => {
    if (isMarketTokenDeposit) {
      return undefined;
    }

    if (selectedMarketForGlv && isMarketForGlvSelectedManually) {
      const selectedIsDepositable =
        depositableMarketAddresses === undefined || depositableMarketAddresses.has(selectedMarketForGlv);

      if (selectedIsDepositable) {
        return selectedMarketForGlv;
      }
    }

    if (isDeposit) {
      if (
        (longTokenAmount === 0n || longTokenAmount === undefined) &&
        (depositShortTokenAmount === 0n || depositShortTokenAmount === undefined)
      ) {
        return byComposition[0]?.marketTokenAddress;
      }

      return byAmount[0]?.marketTokenAddress;
    } else {
      return byComposition[0]?.marketTokenAddress;
    }
  }, [
    isMarketTokenDeposit,
    selectedMarketForGlv,
    isMarketForGlvSelectedManually,
    depositableMarketAddresses,
    isDeposit,
    longTokenAmount,
    depositShortTokenAmount,
    byAmount,
    byComposition,
  ]);

  const previousLongAmount = usePrevious(longTokenAmount);
  const previousShortAmount = usePrevious(depositShortTokenAmount);
  const previousMarketTokenAmount = usePrevious(marketTokenAmount);
  const previousLongTokenAddress = usePrevious(longTokenAddress);
  const previousShortTokenAddress = usePrevious(shortTokenAddress);

  useEffect(() => {
    if (!isEligible) {
      return;
    }

    if (!selectedMarketForGlv && bestGmMarketAddress) {
      setSelectedMarketAddressForGlv(bestGmMarketAddress);
      return;
    }

    const selectedIsDepositable =
      depositableMarketAddresses === undefined ||
      selectedMarketForGlv === undefined ||
      depositableMarketAddresses.has(selectedMarketForGlv);

    if (!selectedIsDepositable && bestGmMarketAddress && bestGmMarketAddress !== selectedMarketForGlv) {
      if (isMarketForGlvSelectedManually) {
        setIsMarketForGlvSelectedManually(false);
      }
      setSelectedMarketAddressForGlv(bestGmMarketAddress);
      return;
    }

    if (isMarketForGlvSelectedManually || bestGmMarketAddress === selectedMarketForGlv) {
      return;
    }

    const longAmountChanged = absDiffBps(longTokenAmount ?? 0n, previousLongAmount ?? 0n) > AMOUNT_CHANGE_THRESHOLD_BPS;
    const shortAmountChanged =
      absDiffBps(depositShortTokenAmount ?? 0n, previousShortAmount ?? 0n) > AMOUNT_CHANGE_THRESHOLD_BPS;
    const marketTokenAmountChanged =
      absDiffBps(marketTokenAmount ?? 0n, previousMarketTokenAmount ?? 0n) > AMOUNT_CHANGE_THRESHOLD_BPS;

    const shouldSetBestGmMarket =
      longAmountChanged ||
      shortAmountChanged ||
      marketTokenAmountChanged ||
      previousLongTokenAddress !== longTokenAddress ||
      previousShortTokenAddress !== shortTokenAddress;

    if (shouldSetBestGmMarket && bestGmMarketAddress !== selectedMarketForGlv) {
      setSelectedMarketAddressForGlv(bestGmMarketAddress);
    }
  }, [
    bestGmMarketAddress,
    setSelectedMarketAddressForGlv,
    setIsMarketForGlvSelectedManually,
    depositableMarketAddresses,
    selectedMarketForGlv,
    isMarketForGlvSelectedManually,
    marketTokenAmount,
    previousLongAmount,
    previousShortAmount,
    previousMarketTokenAmount,
    previousLongTokenAddress,
    previousShortTokenAddress,
    isEligible,
    isDeposit,
    longTokenAmount,
    depositShortTokenAmount,
    longTokenAddress,
    shortTokenAddress,
  ]);
};

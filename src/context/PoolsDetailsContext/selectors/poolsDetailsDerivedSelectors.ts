import mapValues from "lodash/mapValues";

import { isSettlementChain, MULTI_CHAIN_PLATFORM_TOKENS_MAP } from "config/multichain";
import { getPaxosTransitConfig } from "config/paxosTransit";
import { selectIsGmxAccountTradingPaused } from "context/SyntheticsStateContext/selectors/expressSelectors";
import {
  selectAccountWhitelistsResult,
  selectChainId,
  selectClosedMarkets,
  selectDepositMarketTokensData,
  selectGlvAndMarketsInfoData,
  selectGlvInfo,
  selectIsGlvWithdrawalSwapEnabled,
  selectIsWithdrawalSwapEnabled,
  selectMarketsInfoData,
  selectMultichainMarketTokensBalancesResult,
  selectSrcChainId,
  selectTokensData,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import { selectShiftAvailableMarkets } from "context/SyntheticsStateContext/selectors/shiftSelectors";
import {
  makeSelectCreateFindSwapPath,
  makeSelectFindSwapPath,
  makeSelectMaxLiquidityPath,
} from "context/SyntheticsStateContext/selectors/tradeSelectors";
import { createSelector } from "context/SyntheticsStateContext/utils";
import { getAreBothCollateralsCrossChain } from "domain/multichain/areBothCollateralsCrossChain";
import { getIsPoolWithdrawalSwapEnabled } from "domain/synthetics/features/useDisabledFeatures";
import { getIsPoolClosed, getMintableMarketTokens, isMarketInfo } from "domain/synthetics/markets";
import { getPricedGlvToken, isGlvInfo } from "domain/synthetics/markets/glv";
import { Mode, Operation } from "domain/synthetics/markets/types";
import { getHasNoOnChainBalance } from "domain/synthetics/tokens";
import { getDirectDepositAccess, getIsDirectDepositBlocked } from "domain/synthetics/whitelists/utils";
import { ERC20Address, getGmToken, getTokenData, Token, TokenBalanceType } from "domain/tokens";
import { getIsEnteredAmount } from "lib/getIsEnteredAmount";
import { parseValue } from "lib/numbers";
import { getByKey } from "lib/objects";
import { getTokenAddressByMarket, isMarketTokenAddress } from "sdk/configs/markets";
import { convertTokenAddress, getToken } from "sdk/configs/tokens";
import { SwapPricingType } from "sdk/utils/orders/types";

import { getGmSwapBoxAvailableModes } from "components/GmSwap/GmSwapBox/getGmSwapBoxAvailableModes";
import { getGmSwapBoxAvailableOperations } from "components/GmSwap/GmSwapBox/getGmSwapBoxAvailableOperations";

import {
  PLATFORM_TOKEN_DECIMALS,
  selectPoolsDetailsFirstTokenAddress,
  selectPoolsDetailsFirstTokenInputValue,
  selectPoolsDetailsGlvOrMarketAddress,
  selectPoolsDetailsIsTransitRoute,
  selectPoolsDetailsMarketOrGlvTokenInputValue,
  selectPoolsDetailsMode,
  selectPoolsDetailsMultichainTokensArray,
  selectPoolsDetailsOperation,
  selectPoolsDetailsPaySource,
  selectPoolsDetailsSecondTokenAddress,
  selectPoolsDetailsSecondTokenInputValue,
  selectPoolsDetailsSelectedMarketAddressForGlv,
  selectPoolsDetailsWithdrawalMarketTokensData,
} from "./baseSelectors";

export const selectPoolsDetailsHasPendingInput = createSelector((q) => {
  const inputValues = [
    q(selectPoolsDetailsFirstTokenInputValue),
    q(selectPoolsDetailsSecondTokenInputValue),
    q(selectPoolsDetailsMarketOrGlvTokenInputValue),
  ];

  return inputValues.some(getIsEnteredAmount);
});

export const selectPoolsDetailsFlags = createSelector((q) => {
  const operation = q(selectPoolsDetailsOperation);
  const mode = q(selectPoolsDetailsMode);

  return {
    isPair: mode === Mode.Pair,
    isDeposit: operation === Operation.Deposit,
    isWithdrawal: operation === Operation.Withdrawal,
    isSingle: mode === Mode.Single,
  };
});

export const selectPoolsDetailsGlvInfo = createSelector((q) => {
  const glvOrMarketAddress = q(selectPoolsDetailsGlvOrMarketAddress);
  if (!glvOrMarketAddress) return undefined;

  return q((state) => {
    const glvInfo = selectGlvInfo(state);
    const info = getByKey(glvInfo, glvOrMarketAddress);
    return isGlvInfo(info) ? info : undefined;
  });
});

export const selectPoolsDetailsGlvOrMarketInfo = createSelector((q) => {
  const glvOrMarketAddress = q(selectPoolsDetailsGlvOrMarketAddress);
  if (!glvOrMarketAddress) return undefined;

  return q((state) => {
    const glvAndMarketsInfoData = selectGlvAndMarketsInfoData(state);
    return getByKey(glvAndMarketsInfoData, glvOrMarketAddress);
  });
});

const selectPoolsDetailsAreBothCollateralsCrossChain = createSelector((q): boolean => {
  const chainId = q(selectChainId);
  const srcChainId = q(selectSrcChainId);
  const glvOrMarketAddress = q(selectPoolsDetailsGlvOrMarketAddress);

  return getAreBothCollateralsCrossChain({ chainId, srcChainId, glvOrMarketAddress });
});

const selectPoolsDetailsIsWithdrawalSwapEnabled = createSelector((q): boolean => {
  const isGlv = q(selectPoolsDetailsGlvInfo) !== undefined;
  const isWithdrawalSwapEnabled = q(selectIsWithdrawalSwapEnabled);
  const isGlvWithdrawalSwapEnabled = q(selectIsGlvWithdrawalSwapEnabled);

  return getIsPoolWithdrawalSwapEnabled({ isGlv, isWithdrawalSwapEnabled, isGlvWithdrawalSwapEnabled });
});

export const selectPoolsDetailsAvailableModes = createSelector((q): Mode[] => {
  const operation = q(selectPoolsDetailsOperation);
  const marketInfo = q(selectPoolsDetailsGlvOrMarketInfo);
  const paySource = q(selectPoolsDetailsPaySource);

  const areBothCollateralsCrossChain = q(selectPoolsDetailsAreBothCollateralsCrossChain);
  const isWithdrawalSwapEnabled = q(selectPoolsDetailsIsWithdrawalSwapEnabled);

  return getGmSwapBoxAvailableModes({
    operation,
    market: marketInfo,
    paySource,
    areBothCollateralsCrossChain,
    isWithdrawalSwapEnabled,
  });
});

export const selectPoolsDetailsAvailableOperations = createSelector((q): Operation[] => {
  const shiftAvailableMarkets = q(selectShiftAvailableMarkets);
  const selectedGlvOrMarketAddress = q(selectPoolsDetailsGlvOrMarketAddress);

  return getGmSwapBoxAvailableOperations({ shiftAvailableMarkets, selectedGlvOrMarketAddress });
});

export const selectPoolsDetailsSelectedMarketInfoForGlv = createSelector((q) => {
  const selectedMarketAddressForGlv = q(selectPoolsDetailsSelectedMarketAddressForGlv);
  const glvAndMarketsInfoData = q(selectGlvAndMarketsInfoData);

  if (!selectedMarketAddressForGlv) {
    return undefined;
  }

  const glvOrMarketInfo = getByKey(glvAndMarketsInfoData, selectedMarketAddressForGlv);
  return glvOrMarketInfo && isMarketInfo(glvOrMarketInfo) ? glvOrMarketInfo : undefined;
});

export const selectPoolsDetailsLongTokenAddress = createSelector((q): ERC20Address | undefined => {
  const chainId = q(selectChainId);
  const glvOrMarketAddress = q(selectPoolsDetailsGlvOrMarketAddress);

  if (!glvOrMarketAddress) {
    return undefined;
  }

  if (isMarketTokenAddress(chainId, glvOrMarketAddress)) {
    return getTokenAddressByMarket(chainId, glvOrMarketAddress, "long");
  }

  const glvInfo = q(selectPoolsDetailsGlvInfo);

  if (!glvInfo) {
    return undefined;
  }

  return glvInfo.longTokenAddress as ERC20Address;
});

export const selectPoolsDetailsShortTokenAddress = createSelector((q): ERC20Address | undefined => {
  const chainId = q(selectChainId);
  const glvOrMarketAddress = q(selectPoolsDetailsGlvOrMarketAddress);

  if (!glvOrMarketAddress) {
    return undefined;
  }

  if (isMarketTokenAddress(chainId, glvOrMarketAddress)) {
    return getTokenAddressByMarket(chainId, glvOrMarketAddress, "short");
  }

  const glvInfo = q(selectPoolsDetailsGlvInfo);

  if (!glvInfo) {
    return undefined;
  }

  return glvInfo.shortTokenAddress as ERC20Address;
});

export const selectPoolsDetailsGlvTokenAddress = createSelector((q) => {
  const glvInfo = q(selectPoolsDetailsGlvInfo);
  return glvInfo?.glvTokenAddress;
});

export const selectPoolsDetailsMarketTokenAddress = createSelector((q) => {
  if (!q(selectPoolsDetailsGlvInfo)) {
    return q(selectPoolsDetailsGlvOrMarketAddress);
  }

  const selectedMarketForGlv = q(selectPoolsDetailsSelectedMarketAddressForGlv);
  if (selectedMarketForGlv && q(selectPoolsDetailsIsMarketTokenDeposit)) {
    return q(selectPoolsDetailsFirstTokenAddress);
  }

  return selectedMarketForGlv;
});

export const selectPoolsDetailsIsMarketClosed = createSelector((q) =>
  getIsPoolClosed(q(selectClosedMarkets), q(selectPoolsDetailsGlvInfo) ?? q(selectPoolsDetailsGlvOrMarketAddress))
);

/**
 * Indicates the swap-to token after gm/glv sell
 */
export const selectPoolsDetailsWithdrawalReceiveTokenAddress = createSelector((q) => {
  const { isPair, isWithdrawal } = q(selectPoolsDetailsFlags);

  if (isPair || !isWithdrawal) {
    return undefined;
  }

  const chainId = q(selectChainId);
  const longTokenAddress = q(selectPoolsDetailsLongTokenAddress);

  if (!longTokenAddress) {
    return undefined;
  }

  if (longTokenAddress === q(selectPoolsDetailsShortTokenAddress)) {
    const isTransitRoute = q(selectPoolsDetailsIsTransitRoute);

    if (isTransitRoute) {
      return undefined;
    }

    const collateralSwapTokens = q(selectPoolsDetailsCollateralSwapTokens);

    return collateralSwapTokens?.token.address as ERC20Address | undefined;
  }

  const firstTokenAddress = q(selectPoolsDetailsFirstTokenAddress);

  if (!firstTokenAddress) {
    return undefined;
  }

  return convertTokenAddress(chainId, firstTokenAddress, "wrapped");
});

/** A source chain sale of a pool with one bridgeable token can't fall back to Pair, so it has no way without a swap */
export const selectPoolsDetailsIsWithdrawalSwapBlocked = createSelector((q): boolean => {
  const isSwapNeeded = q(selectPoolsDetailsWithdrawalReceiveTokenAddress) !== undefined;

  return isSwapNeeded && !q(selectPoolsDetailsIsWithdrawalSwapEnabled);
});

export const selectPoolsDetailsFirstToken = createSelector((q): Token | undefined => {
  const chainId = q(selectChainId);
  const firstTokenAddress = q(selectPoolsDetailsFirstTokenAddress);
  if (!firstTokenAddress) {
    return undefined;
  }

  if (isMarketTokenAddress(chainId, firstTokenAddress)) {
    return getGmToken(chainId, firstTokenAddress);
  }

  return getToken(chainId, firstTokenAddress);
});

export const selectPoolsDetailsSecondToken = createSelector((q): Token | undefined => {
  const chainId = q(selectChainId);
  const secondTokenAddress = q(selectPoolsDetailsSecondTokenAddress);
  if (!secondTokenAddress) {
    return undefined;
  }

  if (isMarketTokenAddress(chainId, secondTokenAddress)) {
    return getGmToken(chainId, secondTokenAddress);
  }

  return getToken(chainId, secondTokenAddress);
});

export const selectPoolsDetailsMarketTokensData = createSelector((q) => {
  const { isDeposit } = q(selectPoolsDetailsFlags);

  if (isDeposit) {
    return q(selectDepositMarketTokensData);
  }

  return q(selectPoolsDetailsWithdrawalMarketTokensData);
});

export const selectPoolsDetailsMarketInfo = createSelector((q) => {
  const marketTokenAddress = q(selectPoolsDetailsMarketTokenAddress);

  return q((state) => {
    return getByKey(selectMarketsInfoData(state), marketTokenAddress);
  });
});

export const selectPoolsDetailsDirectDepositAccess = createSelector((q) => {
  const { isDeposit } = q(selectPoolsDetailsFlags);
  const glvInfo = q(selectPoolsDetailsGlvInfo);
  const marketInfo = q(selectPoolsDetailsMarketInfo);
  const glvOrMarket = glvInfo ?? marketInfo;

  if (!isDeposit || !glvOrMarket) {
    return undefined;
  }

  const chainId = q(selectChainId);
  const whitelistsResult = q(selectAccountWhitelistsResult);

  return getDirectDepositAccess({ chainId, glvOrMarket, whitelistsResult });
});

export const selectPoolsDetailsIsDirectDepositBlocked = createSelector((q) => {
  const directDepositAccess = q(selectPoolsDetailsDirectDepositAccess);

  return getIsDirectDepositBlocked(directDepositAccess);
});

export const selectPoolsDetailsMarketTokenData = createSelector((q) => {
  const marketTokensData = q(selectPoolsDetailsMarketTokensData);

  if (!marketTokensData) {
    return undefined;
  }
  const marketTokenAddress = q(selectPoolsDetailsMarketTokenAddress);

  return getTokenData(marketTokensData, marketTokenAddress);
});

export const selectPoolsDetailsGlvTokenData = createSelector((q) => {
  const glvInfo = q(selectPoolsDetailsGlvInfo);
  return getPricedGlvToken(glvInfo);
});

export const selectPoolsDetailsMarketOrGlvTokenData = createSelector((q) => {
  if (q(selectPoolsDetailsGlvInfo)) {
    return q(selectPoolsDetailsGlvTokenData);
  }

  return q(selectPoolsDetailsMarketTokenData);
});

export const selectPoolsDetailsTradeTokensDataWithSourceChainBalances = createSelector((q) => {
  const srcChainId = q(selectSrcChainId);
  const paySource = q(selectPoolsDetailsPaySource);
  const rawTradeTokensData = q(selectTokensData);
  const tokenChainDataArray = q(selectPoolsDetailsMultichainTokensArray);

  if (paySource !== "sourceChain") {
    return rawTradeTokensData;
  }

  return mapValues(rawTradeTokensData, (token) => {
    const sourceChainToken = tokenChainDataArray.find(
      (t) => t.address === token.address && t.sourceChainId === srcChainId
    );

    if (!sourceChainToken) {
      return token;
    }

    return {
      ...token,
      balanceType: TokenBalanceType.SourceChain,
      balance: sourceChainToken.sourceChainBalance,
      sourceChainBalance: sourceChainToken.sourceChainBalance,
    };
  });
});

export const selectPoolsDetailsMarketAndTradeTokensData = createSelector((q) => {
  const marketTokensData = q(selectPoolsDetailsMarketTokensData);
  const tradeTokensData = q(selectPoolsDetailsTradeTokensDataWithSourceChainBalances);

  return {
    ...marketTokensData,
    ...tradeTokensData,
  };
});

export const selectPoolsDetailsFirstTokenData = createSelector((q) => {
  const marketAndTradeTokensData = q(selectPoolsDetailsMarketAndTradeTokensData);
  const firstTokenAddress = q(selectPoolsDetailsFirstTokenAddress);

  if (!marketAndTradeTokensData || !firstTokenAddress) {
    return undefined;
  }

  return getTokenData(marketAndTradeTokensData, firstTokenAddress);
});

export const selectPoolsDetailsSecondTokenData = createSelector((q) => {
  const marketAndTradeTokensData = q(selectPoolsDetailsMarketAndTradeTokensData);
  const secondTokenAddress = q(selectPoolsDetailsSecondTokenAddress);

  if (!marketAndTradeTokensData || !secondTokenAddress) {
    return undefined;
  }

  return getTokenData(marketAndTradeTokensData, secondTokenAddress);
});

export const selectPoolsDetailsPayLongToken = createSelector((q) => {
  const chainId = q(selectChainId);
  const tradeTokensData = q(selectPoolsDetailsTradeTokensDataWithSourceChainBalances);
  const firstTokenAddress = q(selectPoolsDetailsFirstTokenAddress);
  const secondTokenAddress = q(selectPoolsDetailsSecondTokenAddress);
  const longTokenAddress = q(selectPoolsDetailsLongTokenAddress);

  if (!tradeTokensData || !longTokenAddress) {
    return undefined;
  }

  if (
    firstTokenAddress !== undefined &&
    (firstTokenAddress === longTokenAddress ||
      convertTokenAddress(chainId, firstTokenAddress, "wrapped") === longTokenAddress)
  ) {
    return getTokenData(tradeTokensData, firstTokenAddress);
  }

  if (
    secondTokenAddress !== undefined &&
    (secondTokenAddress === longTokenAddress ||
      convertTokenAddress(chainId, secondTokenAddress, "wrapped") === longTokenAddress)
  ) {
    return getTokenData(tradeTokensData, secondTokenAddress);
  }

  return undefined;
});

export const selectPoolsDetailsPayShortToken = createSelector((q) => {
  const chainId = q(selectChainId);
  const tradeTokensData = q(selectPoolsDetailsTradeTokensDataWithSourceChainBalances);
  const firstTokenAddress = q(selectPoolsDetailsFirstTokenAddress);
  const secondTokenAddress = q(selectPoolsDetailsSecondTokenAddress);
  const shortTokenAddress = q(selectPoolsDetailsShortTokenAddress);
  const { isDeposit } = q(selectPoolsDetailsFlags);
  const collateralSwapTokens = q(selectPoolsDetailsCollateralSwapTokens);
  const isTransitRoute = q(selectPoolsDetailsIsTransitRoute);

  if (!tradeTokensData || !shortTokenAddress) {
    return undefined;
  }

  const isCollateralSwappedInDeposit = isDeposit && collateralSwapTokens !== undefined && !isTransitRoute;

  if (isCollateralSwappedInDeposit) {
    return collateralSwapTokens.token;
  }

  if (
    firstTokenAddress !== undefined &&
    (firstTokenAddress === shortTokenAddress ||
      convertTokenAddress(chainId, firstTokenAddress, "wrapped") === shortTokenAddress)
  ) {
    return getTokenData(tradeTokensData, firstTokenAddress);
  }

  if (
    secondTokenAddress !== undefined &&
    (secondTokenAddress === shortTokenAddress ||
      convertTokenAddress(chainId, secondTokenAddress, "wrapped") === shortTokenAddress)
  ) {
    return getTokenData(tradeTokensData, secondTokenAddress);
  }

  return undefined;
});

export const selectPoolsDetailsDepositableGlvGmMarketAddressesKey = createSelector((q): string | undefined => {
  const { isDeposit } = q(selectPoolsDetailsFlags);
  const glvInfo = q(selectPoolsDetailsGlvInfo);

  if (!isDeposit || !glvInfo) {
    return undefined;
  }

  const payLongToken = q(selectPoolsDetailsPayLongToken);
  const payShortToken = q(selectPoolsDetailsPayShortToken);
  const requiresLong = payLongToken !== undefined;
  const requiresShort = payShortToken !== undefined;

  if (!requiresLong && !requiresShort) {
    return undefined;
  }

  const marketsInfoData = q(selectMarketsInfoData);
  const marketTokensData = q(selectDepositMarketTokensData);

  const depositable: string[] = [];

  for (const glvMarket of glvInfo.markets) {
    const marketInfo = getByKey(marketsInfoData, glvMarket.address);
    const marketToken = getByKey(marketTokensData, glvMarket.address);

    if (!marketInfo || !isMarketInfo(marketInfo) || !marketToken) {
      depositable.push(glvMarket.address);
      continue;
    }

    const { longDepositCapacityAmount, shortDepositCapacityAmount } = getMintableMarketTokens(marketInfo, marketToken);

    const needLong = requiresLong || marketInfo.isSameCollaterals;
    const needShort = requiresShort || marketInfo.isSameCollaterals;

    const longOk = !needLong || longDepositCapacityAmount > 0n;
    const shortOk = !needShort || shortDepositCapacityAmount > 0n;

    if (longOk && shortOk) {
      depositable.push(glvMarket.address);
    }
  }

  return depositable.sort().join(",");
});

export const selectPoolsDetailsFirstTokenAmount = createSelector((q) => {
  const firstToken = q(selectPoolsDetailsFirstToken);

  if (!firstToken) {
    return 0n;
  }

  const firstTokenInputValue = q(selectPoolsDetailsFirstTokenInputValue);

  return parseValue(firstTokenInputValue || "0", firstToken.decimals) ?? 0n;
});

export const selectPoolsDetailsSecondTokenAmount = createSelector((q) => {
  const secondToken = q(selectPoolsDetailsSecondToken);

  if (!secondToken) {
    return 0n;
  }

  const secondTokenInputValue = q(selectPoolsDetailsSecondTokenInputValue);

  return parseValue(secondTokenInputValue || "0", secondToken.decimals) ?? 0n;
});

export const selectPoolsDetailsMarketOrGlvTokenAmount = createSelector((q) => {
  const marketOrGlvTokenInputValue = q(selectPoolsDetailsMarketOrGlvTokenInputValue);

  return parseValue(marketOrGlvTokenInputValue || "0", PLATFORM_TOKEN_DECIMALS) ?? 0n;
});

export const selectPoolsDetailsGlvTokenAmount = createSelector((q) => {
  const glvInfo = q(selectPoolsDetailsGlvInfo);
  const marketOrGlvTokenAmount = q(selectPoolsDetailsMarketOrGlvTokenAmount);

  if (!glvInfo) {
    return 0n;
  }

  return marketOrGlvTokenAmount;
});

export const selectPoolsDetailsAvailableCollateralSwapToken = createSelector((q) => {
  const chainId = q(selectChainId);
  const { isPair, isWithdrawal } = q(selectPoolsDetailsFlags);
  const longTokenAddress = q(selectPoolsDetailsLongTokenAddress);
  const shortTokenAddress = q(selectPoolsDetailsShortTokenAddress);
  const tokensData = q(selectPoolsDetailsTradeTokensDataWithSourceChainBalances);
  const isWithdrawalSwapEnabled = q(selectPoolsDetailsIsWithdrawalSwapEnabled);
  const isTransitRoute = q(selectPoolsDetailsIsTransitRoute);
  const paxosTransitConfig = getPaxosTransitConfig(chainId);

  if (
    !paxosTransitConfig ||
    isPair ||
    longTokenAddress !== paxosTransitConfig.usdgAddress ||
    shortTokenAddress !== paxosTransitConfig.usdgAddress
  ) {
    return undefined;
  }

  // a conversion through Paxos needs no swap in the withdrawal
  if (isWithdrawal && !isWithdrawalSwapEnabled && !isTransitRoute) {
    return undefined;
  }

  return getByKey(tokensData, paxosTransitConfig.usdcAddress);
});

export const selectPoolsDetailsHasNeitherUsdcNorUsdg = createSelector((q) => {
  const chainId = q(selectChainId);
  const longTokenAddress = q(selectPoolsDetailsLongTokenAddress);
  const shortTokenAddress = q(selectPoolsDetailsShortTokenAddress);
  const paxosTransitConfig = getPaxosTransitConfig(chainId);

  if (
    !paxosTransitConfig ||
    longTokenAddress !== paxosTransitConfig.usdgAddress ||
    shortTokenAddress !== paxosTransitConfig.usdgAddress
  ) {
    return false;
  }

  const tokensData = q(selectPoolsDetailsTradeTokensDataWithSourceChainBalances);
  const usdcToken = getByKey(tokensData, paxosTransitConfig.usdcAddress);
  const usdgToken = getByKey(tokensData, paxosTransitConfig.usdgAddress);

  return getHasNoOnChainBalance(usdcToken) && getHasNoOnChainBalance(usdgToken);
});

export const selectPoolsDetailsCollateralSwapTokens = createSelector((q) => {
  const availableCollateralSwapToken = q(selectPoolsDetailsAvailableCollateralSwapToken);
  const { isDeposit, isWithdrawal } = q(selectPoolsDetailsFlags);
  const paySource = q(selectPoolsDetailsPaySource);
  const firstTokenAddress = q(selectPoolsDetailsFirstTokenAddress);
  const longTokenAddress = q(selectPoolsDetailsLongTokenAddress);
  const tokensData = q(selectPoolsDetailsTradeTokensDataWithSourceChainBalances);

  if (
    !availableCollateralSwapToken ||
    !(isDeposit || isWithdrawal) ||
    paySource !== "settlementChain" ||
    firstTokenAddress !== availableCollateralSwapToken.address
  ) {
    return undefined;
  }

  const collateralToken = getByKey(tokensData, longTokenAddress);

  return collateralToken ? { token: availableCollateralSwapToken, collateralToken } : undefined;
});

export const selectPoolsDetailsUsdcUsdgSwapLiquidity = createSelector((q) => {
  const chainId = q(selectChainId);
  const paxosTransitConfig = getPaxosTransitConfig(chainId);

  if (!paxosTransitConfig) {
    return undefined;
  }

  const { usdcAddress, usdgAddress } = paxosTransitConfig;
  const usdcToUsdg = q(makeSelectMaxLiquidityPath(usdcAddress, usdgAddress));
  const usdgToUsdc = q(makeSelectMaxLiquidityPath(usdgAddress, usdcAddress));

  return { usdcToUsdgUsd: usdcToUsdg.maxLiquidity, usdgToUsdcUsd: usdgToUsdc.maxLiquidity };
});

export const selectPoolsDetailsLongTokenAmount = createSelector((q) => {
  const chainId = q(selectChainId);
  const firstTokenAddress = q(selectPoolsDetailsFirstTokenAddress);
  const secondTokenAddress = q(selectPoolsDetailsSecondTokenAddress);
  const longTokenAddress = q(selectPoolsDetailsLongTokenAddress);
  const firstTokenAmount = q(selectPoolsDetailsFirstTokenAmount);
  const secondTokenAmount = q(selectPoolsDetailsSecondTokenAmount);

  let longTokenAmount = 0n;
  if (
    firstTokenAddress !== undefined &&
    convertTokenAddress(chainId, firstTokenAddress, "wrapped") === longTokenAddress
  ) {
    longTokenAmount += firstTokenAmount;
  }
  if (
    secondTokenAddress !== undefined &&
    convertTokenAddress(chainId, secondTokenAddress, "wrapped") === longTokenAddress
  ) {
    longTokenAmount += secondTokenAmount;
  }

  return longTokenAmount;
});

export const selectPoolsDetailsShortTokenAmount = createSelector((q) => {
  const chainId = q(selectChainId);
  const firstTokenAddress = q(selectPoolsDetailsFirstTokenAddress);
  const secondTokenAddress = q(selectPoolsDetailsSecondTokenAddress);
  const shortTokenAddress = q(selectPoolsDetailsShortTokenAddress);
  const firstTokenAmount = q(selectPoolsDetailsFirstTokenAmount);
  const secondTokenAmount = q(selectPoolsDetailsSecondTokenAmount);

  let shortTokenAmount = 0n;
  if (
    firstTokenAddress !== undefined &&
    convertTokenAddress(chainId, firstTokenAddress, "wrapped") === shortTokenAddress
  ) {
    shortTokenAmount += firstTokenAmount;
  }
  if (
    secondTokenAddress !== undefined &&
    convertTokenAddress(chainId, secondTokenAddress, "wrapped") === shortTokenAddress
  ) {
    shortTokenAmount += secondTokenAmount;
  }

  return shortTokenAmount;
});

export const selectPoolsDetailsIsMarketTokenDeposit = createSelector((q) => {
  const { isDeposit } = q(selectPoolsDetailsFlags);

  if (!isDeposit) {
    return false;
  }

  const firstTokenAddress = q(selectPoolsDetailsFirstTokenAddress);

  if (!firstTokenAddress) {
    return false;
  }

  const chainId = q(selectChainId);

  return isMarketTokenAddress(chainId, firstTokenAddress);
});

export const selectPoolsDetailsIsFirstBuy = createSelector((q) => {
  const marketTokensData = q(selectPoolsDetailsMarketTokensData);

  if (!marketTokensData) {
    return false;
  }

  return Object.values(marketTokensData).every((marketToken) => marketToken.balance === 0n);
});

export const selectPoolsDetailsIsCrossChainMarket = createSelector((q): boolean => {
  const chainId = q(selectChainId);
  const selectedGlvOrMarketAddress = q(selectPoolsDetailsGlvOrMarketAddress);

  if (!selectedGlvOrMarketAddress || !isSettlementChain(chainId)) {
    return false;
  }

  return MULTI_CHAIN_PLATFORM_TOKENS_MAP[chainId]?.includes(selectedGlvOrMarketAddress) ?? false;
});

export const selectPoolsDetailsCanBridgeInMarket = createSelector((q) => {
  const isCrossChainMarket = q(selectPoolsDetailsIsCrossChainMarket);
  if (!isCrossChainMarket) {
    return false;
  }
  const selectedGlvOrMarketAddress = q(selectPoolsDetailsGlvOrMarketAddress);

  if (!selectedGlvOrMarketAddress) {
    return false;
  }

  const multichainMarketTokensBalanceResult = q(selectMultichainMarketTokensBalancesResult);
  if (!multichainMarketTokensBalanceResult) {
    return false;
  }

  const someSourceChainHasBalance = Object.values(multichainMarketTokensBalanceResult.tokenBalances).some(
    (balanceMap) => (balanceMap?.[selectedGlvOrMarketAddress] ?? -1n) > 0n
  );

  return someSourceChainHasBalance;
});

export const selectPoolsDetailsCanBridgeOutMarket = createSelector((q) => {
  const isCrossChainMarket = q(selectPoolsDetailsIsCrossChainMarket);
  // while paused, selling is paused too, and the withdrawal to the settlement chain wallet takes any GM or GLV
  const canWithdrawToSettlementChainOnly = q(selectIsGmxAccountTradingPaused) && isSettlementChain(q(selectChainId));
  if (!isCrossChainMarket && !canWithdrawToSettlementChainOnly) {
    return false;
  }
  const selectedGlvOrMarketAddress = q(selectPoolsDetailsGlvOrMarketAddress);
  const marketTokenData = q((state) => getByKey(selectPoolsDetailsMarketTokensData(state), selectedGlvOrMarketAddress));

  if (!marketTokenData || marketTokenData.gmxAccountBalance === undefined || marketTokenData.gmxAccountBalance === 0n) {
    return false;
  }

  return true;
});

export const selectPoolsDetailsDepositFindSwapPath = createSelector((q) => {
  const { isDeposit } = q(selectPoolsDetailsFlags);
  const collateralSwapTokens = q(selectPoolsDetailsCollateralSwapTokens);
  const isTransitRoute = q(selectPoolsDetailsIsTransitRoute);

  if (!isDeposit || !collateralSwapTokens || isTransitRoute) {
    return undefined;
  }

  const { token, collateralToken } = collateralSwapTokens;

  return q(makeSelectFindSwapPath(token.address, collateralToken.address, SwapPricingType.Swap));
});

/**
 * Either undefined meaning no swap needed or a swap from either:
 * - long token to short token
 * - short token to long token
 * - the single collateral of a same-collateral pool to the receive token
 * Allowing user to sell to single token
 */
export const selectPoolsDetailsWithdrawalFindSwapPath = createSelector((q) => {
  const receiveTokenAddress = q(selectPoolsDetailsWithdrawalReceiveTokenAddress);

  if (!receiveTokenAddress) {
    return undefined;
  }

  const longTokenAddress = q(selectPoolsDetailsLongTokenAddress);

  if (!longTokenAddress) {
    return undefined;
  }

  const shortTokenAddress = q(selectPoolsDetailsShortTokenAddress);

  if (!shortTokenAddress) {
    return undefined;
  }

  // if we want long token in the end, we need to swap short to long
  if (longTokenAddress === receiveTokenAddress) {
    return q(makeSelectFindSwapPath(shortTokenAddress, receiveTokenAddress, SwapPricingType.Swap));
  }

  // if we want short token in the end, we need to swap long to short
  if (shortTokenAddress === receiveTokenAddress) {
    return q(makeSelectFindSwapPath(longTokenAddress, receiveTokenAddress, SwapPricingType.Swap));
  }

  if (longTokenAddress === shortTokenAddress) {
    return q(makeSelectFindSwapPath(longTokenAddress, receiveTokenAddress, SwapPricingType.Swap));
  }

  // Invariant that useEffect must fix.
  return undefined;
});

export const selectPoolsDetailsWithdrawalCreateFindSwapPath = createSelector((q) => {
  const receiveTokenAddress = q(selectPoolsDetailsWithdrawalReceiveTokenAddress);
  const longTokenAddress = q(selectPoolsDetailsLongTokenAddress);
  const shortTokenAddress = q(selectPoolsDetailsShortTokenAddress);

  if (!receiveTokenAddress || !longTokenAddress || !shortTokenAddress || longTokenAddress === shortTokenAddress) {
    return undefined;
  }

  if (receiveTokenAddress === longTokenAddress) {
    return q(makeSelectCreateFindSwapPath(shortTokenAddress, receiveTokenAddress, SwapPricingType.Swap));
  }

  if (receiveTokenAddress === shortTokenAddress) {
    return q(makeSelectCreateFindSwapPath(longTokenAddress, receiveTokenAddress, SwapPricingType.Swap));
  }

  return undefined;
});

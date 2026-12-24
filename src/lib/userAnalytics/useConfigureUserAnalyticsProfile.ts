import { useLingui } from "@lingui/react";
import { usePrivy, useWallets } from "@privy-io/react-auth";
import { useEffect, useMemo } from "react";
import { useHistory } from "react-router-dom";

import { getAbFlags, getIsSolanaNetworkEnabled } from "config/ab";
import { isSolanaNetwork } from "config/chains";
import { isDevelopment } from "config/env";
import { USD_DECIMALS } from "config/factors";
import { SHOW_DEBUG_VALUES_KEY } from "config/localStorage";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import { useSubaccountContext } from "context/SubaccountContext/SubaccountContextProvider";
import { useLocalReferralCode } from "domain/referrals";
import { useAccountStats, usePeriodAccountStats } from "domain/synthetics/accountStats";
import { useUtmParams } from "domain/utm";
import { useChainId } from "lib/chains";
import { getTimePeriodsInSeconds } from "lib/dates";
import { useLocalStorageSerializeKey } from "lib/localStorage";
import { formatAmountForMetrics } from "lib/metrics";
import { getDisplayMode } from "lib/pwa/getDisplayMode";
import { getLaunchSource } from "lib/pwa/getLaunchSource";
import { useBowser } from "lib/useBowser";
import useRouteQuery from "lib/useRouteQuery";
import { useSolanaLaunchStatus } from "lib/useSolanaLaunchStatus";
import useWallet from "lib/wallets/useWallet";

import { SESSION_ID_KEY, setSessionId } from "./sessionId";
import { userAnalytics } from "./UserAnalytics";
import { getWalletAnalyticsProvenance } from "./walletProvenance";

export function useConfigureUserAnalyticsProfile() {
  const history = useHistory();
  const query = useRouteQuery();
  const currentLanguage = useLingui().i18n.locale;
  const localReferralCode = useLocalReferralCode();
  const utmParams = useUtmParams();
  const [showDebugValues] = useLocalStorageSerializeKey(SHOW_DEBUG_VALUES_KEY, false);
  const { chainId, networkId } = useChainId();
  const { account, active } = useWallet();
  const statsAccount = isSolanaNetwork(networkId) ? undefined : account;
  const { user } = usePrivy();
  const { wallets } = useWallets();
  const { data: bowser } = useBowser();
  const { subaccount } = useSubaccountContext();
  const solanaLaunchStatus = useSolanaLaunchStatus();
  const displayMode = getDisplayMode();
  const launchSource = getLaunchSource();
  const {
    shouldShowPositionLines,
    expressOrdersEnabled,
    isLeverageSliderEnabled,
    showPnlAfterFees,
    isPnlInLeverage,
    isAutoCancelTPSL,
    externalSwapsEnabled,
  } = useSettings();

  const timePeriods = useMemo(() => getTimePeriodsInSeconds(), []);

  const { data: lastMonthAccountStats } = usePeriodAccountStats(chainId, {
    account: statsAccount,
    from: timePeriods.month[0],
    to: timePeriods.month[1],
    enabled: statsAccount !== undefined,
  });

  const { data: accountStats } = useAccountStats(chainId, {
    account: statsAccount,
    enabled: statsAccount !== undefined,
  });

  const last30DVolume = lastMonthAccountStats?.volume;
  const totalVolume = accountStats?.volume;
  const ordersCount = accountStats?.closedCount;
  const walletAnalyticsProvenance = useMemo(
    () => getWalletAnalyticsProvenance({ account, connectedWallets: wallets, user }),
    [account, user, wallets]
  );

  useEffect(
    function handleUrlParamsEff() {
      let isUrlParamsChanged = false;

      const sessionIdParam = query.get(SESSION_ID_KEY);

      if (sessionIdParam) {
        setSessionId(sessionIdParam);
        query.delete(SESSION_ID_KEY);
        isUrlParamsChanged = true;
      }

      if (isUrlParamsChanged) {
        history.replace({
          search: query.toString(),
        });
      }
    },
    [query, history]
  );

  useEffect(() => {
    userAnalytics.setCommonEventParams({
      platform: bowser?.platform.type,
      browserName: bowser?.browser.name,
      ordersCount,
      isWalletConnected: active,
      solanaLaunchStatus,
      solanaNetworkResolved: getIsSolanaNetworkEnabled(),
      displayMode,
      launchSource,
      isTest: isDevelopment(),
      isInited: Boolean(bowser),
      ...walletAnalyticsProvenance,
      ...getAbFlags(),
    });
  }, [active, ordersCount, bowser, solanaLaunchStatus, displayMode, launchSource, walletAnalyticsProvenance]);

  useEffect(() => {
    userAnalytics.pushProfileProps({
      ...walletAnalyticsProvenance,
      last30DVolume: formatAmountForMetrics(last30DVolume, USD_DECIMALS, "toSecondOrderInt"),
      totalVolume: formatAmountForMetrics(totalVolume, USD_DECIMALS, "toSecondOrderInt"),
      languageCode: currentLanguage,
      isChartPositionsEnabled: shouldShowPositionLines,
      ref: localReferralCode?.userReferralCodeString,
      utm_source: utmParams?.source,
      utm_campaign: utmParams?.campaign,
      utm_term: utmParams?.term,
      utm_content: utmParams?.content,
      ExpressEnabled: expressOrdersEnabled,
      Express1CTEnabled: Boolean(subaccount),
      showLeverageSlider: isLeverageSliderEnabled,
      displayPnLAfterFees: showPnlAfterFees,
      includePnlInLeverageDisplay: isPnlInLeverage,
      autoCancelTPSL: isAutoCancelTPSL,
      enableExternalSwaps: externalSwapsEnabled,
    });
  }, [
    currentLanguage,
    last30DVolume,
    totalVolume,
    shouldShowPositionLines,
    expressOrdersEnabled,
    subaccount,
    isLeverageSliderEnabled,
    showPnlAfterFees,
    isPnlInLeverage,
    isAutoCancelTPSL,
    externalSwapsEnabled,
    localReferralCode?.userReferralCodeString,
    utmParams?.source,
    utmParams?.campaign,
    utmParams?.term,
    utmParams?.content,
    walletAnalyticsProvenance,
  ]);

  useEffect(() => {
    userAnalytics.setDebug(showDebugValues || false);
  }, [showDebugValues]);
}

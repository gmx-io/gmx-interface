import { useCallback, useEffect } from "react";
import { useHistory, useLocation } from "react-router-dom";
import { cssTransition, ToastContainer, ToastContainerProps } from "react-toastify";
import { zeroHash } from "viem";

import { getIsSolanaNetworkEnabled } from "config/ab";
import { isSolanaNetwork } from "config/chains";
import { REFERRAL_CODE_KEY } from "config/localStorage";
import { TOAST_AUTO_CLOSE_TIME } from "config/ui";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import { useSmartWalletSubaccountWarning } from "context/SubaccountContext/useSmartWalletSubaccountWarning";
import { useTheme } from "context/ThemeContext/ThemeContext";
import { useMultichainFundingToast } from "domain/multichain/useMultichainFundingToast";
import { isValidSolanaReferralCode } from "domain/referrals/solana/solanaReferralCode";
import { setStoredSolanaReferralCode } from "domain/referrals/solana/solanaReferralStorage";
import { isReferralCodeQueryParam } from "domain/referrals/utils/referralCode";
import { SupportChatEvmAttributes, useSupportChat } from "domain/supportChat/useSupportChat";
import { useSilentEmbeddedWalletOrderSigning } from "domain/synthetics/express/useSilentEmbeddedWalletOrderSigning";
import { useWrappedVisitEvent } from "domain/wrapped/useWrappedVisitEvent";
import { useChainId } from "lib/chains";
import { SOLANA_SEARCH_PARAM } from "lib/chains/chainIdSearchParam";
import { useRealChainIdWarning } from "lib/chains/useRealChainIdWarning";
import { NOTICE_TOAST_CONTAINER_ID, WALLET_TRANSACTION_TOAST_CONTAINER_ID } from "lib/helperToast";
import { dynamicActivate, locales } from "lib/i18n";
import { REFERRAL_CODE_QUERY_PARAM } from "lib/legacy";
import { useAccountInitedMetric, useOpenAppMetric } from "lib/metrics";
import { useConfigureMetrics } from "lib/metrics/useConfigureMetrics";
import { useFreshnessMetricsControl } from "lib/metrics/useFreshnessMetricsControl";
import { useWalletCapabilitiesMetric } from "lib/metrics/useWalletCapabilitiesMetric";
import { sendEarnPageViewEvent } from "lib/userAnalytics/earnEvents";
import { useConfigureUserAnalyticsProfile } from "lib/userAnalytics/useConfigureUserAnalyticsProfile";
import { useWalletConnectedUserAnalyticsEvent } from "lib/userAnalytics/useWalletConnectedEvent";
import useRouteQuery from "lib/useRouteQuery";
import useSearchParams from "lib/useSearchParams";
import { encodeReferralCode } from "sdk/utils/referrals";

import { CloseToastButton } from "components/CloseToastButton/CloseToastButton";
import { GmxAccountModal } from "components/GmxAccountModal/GmxAccountModal";
import { PwaLayer } from "components/PwaInstall/PwaLayer";
import { SettingsModal } from "components/SettingsModal/SettingsModal";
import { closeAllTooltips } from "components/Tooltip/closeAllTooltips";
import { WhatsNewToastContainer } from "components/WhatsNewToast/WhatsNewToastContainer";

import { MainRoutes } from "./MainRoutes";

const Zoom = cssTransition({
  enter: "zoomIn",
  exit: "zoomOut",
  appendPosition: false,
  collapse: true,
  collapseDuration: 200,
});

/**
 * Hooks that read EVM chains. Solana does not render them, so none of their requests run there.
 * Metrics, the support chat, the update banner and the GMX Account modal stay mounted on both networks.
 */
function EvmGlobalEffects() {
  useWalletCapabilitiesMetric();
  useWalletConnectedUserAnalyticsEvent();
  useMultichainFundingToast();
  useSmartWalletSubaccountWarning();
  useSilentEmbeddedWalletOrderSigning();

  return <SupportChatEvmAttributes />;
}

export function AppRoutes() {
  const { theme } = useTheme();
  const history = useHistory();
  const { networkId } = useChainId();

  useConfigureMetrics();
  useConfigureUserAnalyticsProfile();
  useWrappedVisitEvent();
  useOpenAppMetric();
  useAccountInitedMetric();
  useSupportChat();
  useFreshnessMetricsControl();

  const query = useRouteQuery();

  const { pathname } = useLocation();

  useEffect(
    function closeTooltipsOnPageChange() {
      closeAllTooltips();
    },
    [pathname]
  );

  useEffect(() => {
    const referralCode = query.get(REFERRAL_CODE_QUERY_PARAM);
    if (!referralCode) {
      return;
    }

    // A Solana referral link carries `chainId=solana`: never write it to EVM's `REFERRAL_CODE_KEY`
    if (query.get("chainId") === SOLANA_SEARCH_PARAM) {
      if (!getIsSolanaNetworkEnabled()) {
        return;
      }

      const trimmedSolanaCode = referralCode.trim();
      const stored = isValidSolanaReferralCode(trimmedSolanaCode) && setStoredSolanaReferralCode(trimmedSolanaCode);
      const queryParams = new URLSearchParams(history.location.search);
      queryParams.delete(REFERRAL_CODE_QUERY_PARAM);

      const nextPathname =
        stored && !history.location.pathname.startsWith("/referrals")
          ? "/referrals/traders"
          : history.location.pathname;

      history.replace({
        pathname: nextPathname,
        search: queryParams.toString(),
      });
      return;
    }

    if (isReferralCodeQueryParam(referralCode)) {
      const encodedReferralCode = encodeReferralCode(referralCode);
      if (encodedReferralCode !== zeroHash) {
        localStorage.setItem(REFERRAL_CODE_KEY, encodedReferralCode);
        const queryParams = new URLSearchParams(history.location.search);
        if (queryParams.has(REFERRAL_CODE_QUERY_PARAM)) {
          queryParams.delete(REFERRAL_CODE_QUERY_PARAM);
          history.replace({
            search: queryParams.toString(),
          });
        }
      }
    }
  }, [query, history]);

  const { isSettingsVisible, setIsSettingsVisible } = useSettings();

  const openSettings = useCallback(() => {
    setIsSettingsVisible(true);
  }, [setIsSettingsVisible]);

  const { lang, openChat } = useSearchParams<{ lang?: string; openChat?: string }>();

  const deleteSearchParam = useCallback(
    (param: string) => {
      const searchParams = new URLSearchParams(history.location.search);
      searchParams.delete(param);
      history.replace({
        pathname: history.location.pathname,
        search: searchParams.toString(),
      });
    },
    [history]
  );

  useEffect(() => {
    if (lang && Object.keys(locales).includes(lang)) {
      dynamicActivate(lang).then(() => {
        deleteSearchParam("lang");
      });
    }
  }, [lang, deleteSearchParam]);

  useEffect(() => {
    if (openChat) {
      deleteSearchParam("openChat");
    }
  }, [openChat, deleteSearchParam]);

  const isEarnPage = history.location.pathname.startsWith("/earn");
  useEffect(() => {
    if (isEarnPage) {
      sendEarnPageViewEvent();
    }
  }, [isEarnPage]);

  useRealChainIdWarning();

  const toastContainerProps: ToastContainerProps = {
    limit: 1,
    transition: Zoom,
    position: "bottom-right",
    autoClose: TOAST_AUTO_CLOSE_TIME,
    hideProgressBar: true,
    newestOnTop: false,
    closeOnClick: false,
    draggable: false,
    pauseOnHover: true,
    theme,
    icon: false,
    closeButton: CloseToastButton,
  };

  return (
    <>
      <div className="App w-full">
        <MainRoutes openSettings={openSettings} />
      </div>
      <div className="ToastStack">
        <ToastContainer containerId={NOTICE_TOAST_CONTAINER_ID} {...toastContainerProps} />
        <ToastContainer
          containerId={WALLET_TRANSACTION_TOAST_CONTAINER_ID}
          {...toastContainerProps}
          limit={undefined}
        />
        <ToastContainer {...toastContainerProps} />
      </div>
      <WhatsNewToastContainer />
      {!isSolanaNetwork(networkId) && <EvmGlobalEffects />}
      <GmxAccountModal />
      <SettingsModal isSettingsVisible={isSettingsVisible} setIsSettingsVisible={setIsSettingsVisible} />
      <PwaLayer />
    </>
  );
}

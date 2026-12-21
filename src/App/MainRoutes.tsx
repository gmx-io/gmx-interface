import { msg, Trans } from "@lingui/macro";
import { useLingui } from "@lingui/react";
import { Suspense, lazy, useEffect } from "react";
import { Redirect, Route, Switch, useLocation } from "react-router-dom";
import type { Address } from "viem";

import { ContractsChainId } from "config/chains";
import { isDevelopment } from "config/env";
import { getNetworkFeatures } from "config/features";
import { SyntheticsStateContextProvider } from "context/SyntheticsStateContext/SyntheticsStateContextProvider";
import { EvmOrderTxnSenderProvider } from "domain/synthetics/orders/EvmOrderTxnSenderProvider";
import { useWrappedAvailability } from "domain/wrapped/useWrappedAvailability";
import { useChainId } from "lib/chains";
import useIsWindowVisible from "lib/useIsWindowVisible";
import { useSettled } from "lib/useSettled";
import { AccountDashboard } from "pages/AccountDashboard/AccountDashboard";
import { buildAccountDashboardUrl } from "pages/AccountDashboard/buildAccountDashboardUrl";
import { NETWORK_QUERY_PARAM, NETWORK_SLUGS_ID_MAP } from "pages/AccountDashboard/constants";
import BeginAccountTransfer from "pages/AccountTransfer/BeginAccountTransfer/BeginAccountTransfer";
import CompleteAccountTransfer from "pages/AccountTransfer/CompleteAccountTransfer/CompleteAccountTransfer";
import { AccountsRouter } from "pages/Actions/ActionsRouter";
import AnnouncementsPage from "pages/Announcements/Announcements";
import DownloadPage from "pages/Download/DownloadPage";
import { getBuyGmxDeepLinkUrl } from "pages/Earn/buyGmxDeepLink";
import EarnAdditionalOpportunitiesPage from "pages/Earn/EarnAdditionalOpportunitiesPage";
import EarnDiscoveryPage from "pages/Earn/EarnDiscoveryPage";
import EarnDistributionsPage from "pages/Earn/EarnDistributionsPage";
import EarnPortfolioPage from "pages/Earn/EarnPortfolioPage";
import Ecosystem from "pages/Ecosystem/Ecosystem";
import Jobs from "pages/Jobs/Jobs";
import { CompetitionRedirect, LeaderboardPage } from "pages/LeaderboardPage/LeaderboardPage";
import PageNotFound from "pages/PageNotFound/PageNotFound";
import { ParseTransactionPage } from "pages/ParseTransaction/ParseTransaction";
import Pools from "pages/Pools/Pools";
import { PoolsDetails } from "pages/PoolsDetails/PoolsDetails";
import { PriceImpactRebatesStatsPage } from "pages/PriceImpactRebatesStats/PriceImpactRebatesStats";
import { ReferralsRouter } from "pages/Referrals/ReferralsRouter";
import ReferralsTier from "pages/ReferralsTier/ReferralsTier";
import { EvmNetworksOnlyNotice } from "pages/SolanaNetwork/SolanaNetwork";
import { SyntheticsPage } from "pages/SyntheticsPage/SyntheticsPage";
import { SyntheticsStats } from "pages/SyntheticsStats/SyntheticsStats";

import AppPageLayout from "components/AppPageLayout/AppPageLayout";
import { EarnRedirect } from "components/Earn/EarnRedirect";
import { getIsPwaInstallUiEnabled } from "components/PwaInstall/pwaPlatform";
import { RedirectWithQuery } from "components/RedirectWithQuery/RedirectWithQuery";

const LEGACY_TRADER_PROFILE_PATHS = ["/accounts/:account", "/actions/:account"];

function getChainIdFromSearch(search: string, fallbackChainId: ContractsChainId) {
  const networkSlug = new URLSearchParams(search).get(NETWORK_QUERY_PARAM);

  return (NETWORK_SLUGS_ID_MAP[networkSlug ?? ""] as ContractsChainId | undefined) ?? fallbackChainId;
}

// Rendered inside the app layout, so the side nav and header stay on screen while a page chunk loads.
function PageLoadingFallback({ title }: { title: string }) {
  return (
    <AppPageLayout title={title}>
      <Trans>Loading...</Trans>
    </AppPageLayout>
  );
}

const LazyUiPage = lazy(() => import("pages/UiPage/UiPage"));
const UiPage = () => (
  <Suspense fallback={<PageLoadingFallback title="UI page" />}>
    <LazyUiPage />
  </Suspense>
);

const LazyDesignSystemPage = lazy(() => import("pages/DesignSystem/DesignSystemPage"));
const DesignSystemPage = () => (
  <Suspense fallback={<Trans>Loading...</Trans>}>
    <LazyDesignSystemPage />
  </Suspense>
);

const LazyRpcDebug = lazy(() => import("pages/RpcDebug/RpcDebug"));
const RpcDebugPage = () => (
  <Suspense fallback={<PageLoadingFallback title="RPC Debug" />}>
    <LazyRpcDebug />
  </Suspense>
);

const LazyDebugOracleKeeper = lazy(() => import("pages/DebugOracleKeeper/DebugOracleKeeper"));
const OracleDebugPage = () => (
  <Suspense fallback={<PageLoadingFallback title="Oracle Keeper Debug" />}>
    <LazyDebugOracleKeeper />
  </Suspense>
);

const LazyTestPermits = lazy(() =>
  import("pages/TestPermits/TestPermits").then((module) => ({ default: module.TestPermits }))
);
const TestPermitsPage = () => (
  <Suspense fallback={<PageLoadingFallback title="Token Permit Testing" />}>
    <LazyTestPermits />
  </Suspense>
);

const LazyAccountEvents = lazy(() =>
  import("pages/AccountEvents/AccountEvents").then((module) => ({ default: module.AccountEvents }))
);
const AccountEventsPage = () => (
  <Suspense fallback={<PageLoadingFallback title="Account Events" />}>
    <LazyAccountEvents />
  </Suspense>
);

const LazyDecodeError = lazy(() =>
  import("pages/DecodeError/DecodeError").then((module) => ({ default: module.DecodeError }))
);
const DecodeErrorPage = () => (
  <Suspense fallback={<PageLoadingFallback title="Decode Error" />}>
    <LazyDecodeError />
  </Suspense>
);

const LazyStatsPage = lazy(() => import("pages/Stats/StatsPage").then((module) => ({ default: module.StatsPage })));
// The layout stays outside the lazy chunk, so the side nav and header remain on screen while it loads.
function StatsPage() {
  const { _ } = useLingui();

  return (
    <AppPageLayout title={_(msg`Stats`)}>
      <Suspense fallback={<Trans>Loading...</Trans>}>
        <LazyStatsPage />
      </Suspense>
    </AppPageLayout>
  );
}

const LazyWrappedPage = lazy(() =>
  import("pages/Wrapped/WrappedPage").then((module) => ({ default: module.WrappedPage }))
);
const WrappedPage = () => (
  <Suspense fallback={null}>
    <LazyWrappedPage />
  </Suspense>
);

const WRAPPED_FLAG_MAX_WAIT_MS = 10_000;

function RedirectAfterWait() {
  const isWaitOver = useSettled(false, WRAPPED_FLAG_MAX_WAIT_MS);

  return isWaitOver ? <RedirectWithQuery to="/trade" /> : null;
}

function WrappedRoute() {
  const { isEnabled, isPending } = useWrappedAvailability();
  const isWindowVisible = useIsWindowVisible();

  if (isEnabled) return <WrappedPage />;
  if (!isPending) return <RedirectWithQuery to="/trade" />;

  // a friend's link must not be lost while the flag is on its way; SWR may not ask for it until the tab is shown
  return isWindowVisible ? <RedirectAfterWait /> : null;
}

// EVM features a user reaches by switching the network. /jobs, /ecosystem, /announcements and /parsetx
// are not listed on purpose (TRD-142): on Solana they render the 404 like unknown paths.
const EVM_ONLY_PAGE_PATHS = [
  "/dashboard",
  "/monitor",
  "/stake",
  "/buy_gmx",
  "/price_impact_rebates_stats",
  "/stats",
  "/earn",
  "/pools",
  "/leaderboard",
  "/competitions",
  "/referrals",
  "/traders",
  "/accounts",
  "/actions",
  "/referrals-tier",
  "/begin_account_transfer",
  "/complete_account_transfer",
  "/oracle-keeper-debug",
];

// Loaded only while Solana is selected, which needs the solanaNetwork flag, so the Solana trade state
// stays out of the startup chunks.
const LazyGmsolSyntheticsStateProvider = lazy(() => import("domain/gmsol/GmsolSyntheticsStateProvider"));

function SolanaTradePage({ openSettings }: { openSettings: () => void }) {
  const { _ } = useLingui();

  return (
    <Suspense fallback={<PageLoadingFallback title={_(msg`Trade`)} />}>
      <LazyGmsolSyntheticsStateProvider>
        <SyntheticsPage openSettings={openSettings} />
      </LazyGmsolSyntheticsStateProvider>
    </Suspense>
  );
}

function SolanaRoutes({ openSettings }: { openSettings: () => void }) {
  return (
    <Switch>
      <Route exact path="/">
        <RedirectWithQuery to="/trade" />
      </Route>
      <Route exact path="/trade/:tradeType?">
        <SolanaTradePage openSettings={openSettings} />
      </Route>
      <RedirectWithQuery from="/v2" to="/trade" />
      <Route exact path="/v1">
        <RedirectWithQuery to="/trade" />
      </Route>
      <Route exact path="/rpc-debug">
        <RpcDebugPage />
      </Route>
      {getIsPwaInstallUiEnabled() && (
        <Route exact path="/download">
          <DownloadPage />
        </Route>
      )}
      <Route exact path="/wrapped">
        <WrappedRoute />
      </Route>
      <Route path={EVM_ONLY_PAGE_PATHS}>
        <EvmNetworksOnlyNotice />
      </Route>
      <Route path="*">
        <PageNotFound />
      </Route>
    </Switch>
  );
}

export function MainRoutes({ openSettings }: { openSettings: () => void }) {
  const { chainId, networkId } = useChainId();

  const { pathname } = useLocation();

  // new page should be scrolled to top
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  if (!getNetworkFeatures(networkId).evmOnlyPages) {
    return <SolanaRoutes openSettings={openSettings} />;
  }

  return (
    <Switch>
      {/* redirect from previous dashboard url */}
      <RedirectWithQuery exact from="/dashboard" to="/stats" />
      <RedirectWithQuery exact from="/monitor/v2" to="/monitor" />
      {/* redirect from previous stake(earn) url */}
      <RedirectWithQuery exact from="/stake" to="/earn" />
      {/* redirect from the sunset buy gmx page to the Buy GMX modal on earn portfolio */}
      <Route exact path="/buy_gmx">
        {({ location }) => <Redirect to={getBuyGmxDeepLinkUrl(location.search)} />}
      </Route>
      <RedirectWithQuery from="/v2" to="/trade" />
      <Route exact path="/">
        <RedirectWithQuery to="/trade" />
      </Route>
      <Route exact path="/v1">
        <RedirectWithQuery to="/trade" />
      </Route>
      <Route exact path="/price_impact_rebates_stats">
        <PriceImpactRebatesStatsPage />
      </Route>
      <Route exact path="/stats">
        <StatsPage />
      </Route>
      <Route exact path="/wrapped">
        <WrappedRoute />
      </Route>
      <Route exact path="/monitor">
        <SyntheticsStats />
      </Route>
      <Route exact path="/earn/discover">
        <SyntheticsStateContextProvider skipLocalReferralCode={false} pageType="earn">
          <EarnDiscoveryPage />
        </SyntheticsStateContextProvider>
      </Route>
      <Route exact path="/earn/portfolio">
        <SyntheticsStateContextProvider skipLocalReferralCode={false} pageType="earn">
          <EarnPortfolioPage />
        </SyntheticsStateContextProvider>
      </Route>
      <Route exact path="/earn/additional_opportunities/:filter?">
        <SyntheticsStateContextProvider skipLocalReferralCode={false} pageType="earn">
          <EarnAdditionalOpportunitiesPage />
        </SyntheticsStateContextProvider>
      </Route>
      <Route exact path="/earn/distributions">
        <SyntheticsStateContextProvider skipLocalReferralCode={false} pageType="earn">
          <EarnDistributionsPage />
        </SyntheticsStateContextProvider>
      </Route>
      <Route path="/earn">
        <SyntheticsStateContextProvider skipLocalReferralCode={false} pageType="earn">
          <EarnRedirect />
        </SyntheticsStateContextProvider>
      </Route>
      <Route exact path="/pools">
        <SyntheticsStateContextProvider skipLocalReferralCode={false} pageType="pools">
          <Pools />
        </SyntheticsStateContextProvider>
      </Route>
      <Route exact path="/pools/details">
        <SyntheticsStateContextProvider skipLocalReferralCode={false} pageType="pools">
          <PoolsDetails />
        </SyntheticsStateContextProvider>
      </Route>
      <Route exact path="/trade/:tradeType?">
        <SyntheticsStateContextProvider skipLocalReferralCode={false} pageType="trade">
          <EvmOrderTxnSenderProvider>
            <SyntheticsPage openSettings={openSettings} />
          </EvmOrderTxnSenderProvider>
        </SyntheticsStateContextProvider>
      </Route>
      <Route exact path="/jobs">
        <Jobs />
      </Route>
      <Route exact path="/ecosystem">
        <Ecosystem />
      </Route>
      <Route exact path="/announcements">
        <AnnouncementsPage />
      </Route>
      {getIsPwaInstallUiEnabled() && (
        <Route exact path="/download">
          <DownloadPage />
        </Route>
      )}
      <Route path="/leaderboard/">
        <SyntheticsStateContextProvider skipLocalReferralCode pageType="leaderboard">
          <LeaderboardPage />
        </SyntheticsStateContextProvider>
      </Route>
      <Route exact path="/competitions/">
        <SyntheticsStateContextProvider skipLocalReferralCode pageType="competitions">
          <CompetitionRedirect />
        </SyntheticsStateContextProvider>
      </Route>
      <Route path="/competitions/:leaderboardPageKey">
        <SyntheticsStateContextProvider skipLocalReferralCode pageType="competitions">
          <LeaderboardPage />
        </SyntheticsStateContextProvider>
      </Route>
      <RedirectWithQuery exact from="/referrals" to="/referrals/traders" />
      <Route path="/referrals">
        <SyntheticsStateContextProvider skipLocalReferralCode={false} pageType="referrals">
          <ReferralsRouter />
        </SyntheticsStateContextProvider>
      </Route>
      <Route exact path="/traders">
        <AccountsRouter />
      </Route>
      <Route exact path="/traders/:account">
        <AccountDashboard />
      </Route>
      <RedirectWithQuery exact from="/accounts" to="/traders" />
      <RedirectWithQuery exact from="/actions" to="/traders" />
      <RedirectWithQuery exact from="/actions/v2" to="/traders" />
      <Route exact path="/actions/:v/:account">
        {({ match, location }) => (
          <Redirect
            to={buildAccountDashboardUrl(
              match?.params.account as Address,
              getChainIdFromSearch(location.search, chainId),
              match?.params.v === "v1" ? 1 : 2
            )}
          />
        )}
      </Route>
      <Route exact path={LEGACY_TRADER_PROFILE_PATHS}>
        {({ match }) => <RedirectWithQuery to={`/traders/${match?.params.account}`} />}
      </Route>
      <Route exact path="/referrals-tier">
        <ReferralsTier />
      </Route>
      <Route path="/parsetx/:network/:tx">
        <ParseTransactionPage />
      </Route>
      <Route exact path="/begin_account_transfer">
        <BeginAccountTransfer />
      </Route>
      <Route exact path="/complete_account_transfer/:sender/:receiver">
        <CompleteAccountTransfer />
      </Route>
      <Route exact path="/rpc-debug" key="rpc-debug">
        <SyntheticsStateContextProvider skipLocalReferralCode pageType="rpcDebug">
          <RpcDebugPage />
        </SyntheticsStateContextProvider>
      </Route>
      <Route exact path="/oracle-keeper-debug" key="oracle-keeper-debug">
        <OracleDebugPage />
      </Route>
      {isDevelopment() && [
        <Route exact path="/ui" key="ui">
          <UiPage />
        </Route>,
        <Route exact path="/ui/:slug" key="ui-design-system">
          <DesignSystemPage />
        </Route>,
        <Route exact path="/permits" key="permits">
          <TestPermitsPage />
        </Route>,
        <Route exact path="/account-events/:account?" key="account-events">
          <AccountEventsPage />
        </Route>,
        <Route exact path="/decode-error" key="decode-error">
          <DecodeErrorPage />
        </Route>,
      ]}
      <Route path="*">
        <PageNotFound />
      </Route>
    </Switch>
  );
}

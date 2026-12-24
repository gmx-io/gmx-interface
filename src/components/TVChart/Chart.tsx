import { Trans } from "@lingui/macro";
import cx from "classnames";
import { type ReactNode, Suspense, lazy, useMemo, useRef, useState } from "react";

import { isSolanaNetwork } from "config/chains";
import { isDevelopment } from "config/env";
import { DOCS_LINKS } from "config/links";
import { selectJitLiquidityMap } from "context/SyntheticsStateContext/selectors/globalSelectors";
import {
  selectTradeboxMarketInfo,
  selectTradeboxTradeFlags,
} from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { getJitLiquidityInfo } from "domain/synthetics/jit/utils";
import { useChainId } from "lib/chains";
import { useLocalStorageSerializeKey } from "lib/localStorage";

import { ColorfulBanner } from "components/ColorfulBanner/ColorfulBanner";
import { DepthChart } from "components/DepthChart/DepthChart";
import ErrorBoundary from "components/Errors/ErrorBoundary";
import ExternalLink from "components/ExternalLink/ExternalLink";
import Loader from "components/Loader/Loader";
import { NetRateChart } from "components/NetRateChart/NetRateChart";
import Tabs from "components/Tabs/Tabs";
import type { OpenChartTPSLModalParams } from "components/TVChartContainer/useChartContextMenu";

import { ChartResizeHandle } from "./ChartResizeHandle";
import { TVChart } from "./TVChart";
import { useChartHeight } from "./useChartHeight";

import "./TVChart.scss";

const LazyMarketGraph = lazy(() => import("components/DebugMarketGraph/DebugMarketGraph"));

const TAB_LABELS: Record<string, ReactNode> = {
  PRICE: (
    <div className="flex items-center gap-8">
      <Trans>Price</Trans>
    </div>
  ),
  DEPTH: (
    <div className="flex items-center gap-8">
      <Trans>Depth</Trans>
    </div>
  ),
  NET_RATE: (
    <div className="flex items-center gap-8">
      <Trans>Net rate</Trans>
    </div>
  ),
  MARKET_GRAPH: (
    <div className="flex items-center gap-8">
      <Trans>Market graph</Trans>
    </div>
  ),
};

const TABS = isDevelopment() ? ["PRICE", "DEPTH", "NET_RATE", "MARKET_GRAPH"] : ["PRICE", "DEPTH", "NET_RATE"];

const TABS_OPTIONS = TABS.map((tab) => ({
  value: tab,
  label: TAB_LABELS[tab],
}));

type Props = {
  onOpenChartTPSLModal?: (params: OpenChartTPSLModalParams) => void;
  /** Shows a drag handle under the chart that changes its height (desktop only). */
  isResizable?: boolean;
};

export function Chart({ onOpenChartTPSLModal, isResizable = false }: Props) {
  const { networkId } = useChainId();
  const isSolana = isSolanaNetwork(networkId);
  const containerRef = useRef<HTMLDivElement>(null);
  const heightState = useChartHeight(containerRef);
  // The saved height renders with the first paint after a reload (TRD-212)
  const containerStyle = useMemo(
    () => (isResizable ? { height: heightState.chartHeight, minHeight: heightState.chartHeight } : undefined),
    [isResizable, heightState.chartHeight]
  );
  const [tab, setTab] = useLocalStorageSerializeKey("chart-tab", "PRICE");
  const { isSwap } = useSelector(selectTradeboxTradeFlags);
  const tabsOptions = TABS_OPTIONS.filter((option) => option.value !== "MARKET_GRAPH" || !isSolana);
  const activeTab = tabsOptions.find((option) => option.value === tab)?.value ?? "PRICE";

  const priceTabContent = (
    <ErrorBoundary id="Chart-TVChart" variant="block">
      <TVChart onOpenTPSLModal={onOpenChartTPSLModal} />
    </ErrorBoundary>
  );

  const depthTabContent = (
    <ErrorBoundary id="Chart-DepthChart" variant="block">
      <DepthChartContainer />
    </ErrorBoundary>
  );

  const netRateTabContent = (
    <ErrorBoundary id="Chart-NetRate" variant="block">
      <NetRateChart />
    </ErrorBoundary>
  );

  const marketGraphTabContent = (
    <Suspense fallback={<div>...</div>}>
      <ErrorBoundary id="Chart-MarketGraph" variant="block">
        <LazyMarketGraph />
      </ErrorBoundary>
    </Suspense>
  );

  const activeTabContent =
    { DEPTH: depthTabContent, NET_RATE: netRateTabContent, MARKET_GRAPH: marketGraphTabContent }[activeTab] ??
    priceTabContent;

  return (
    // With the resize handle, the 4 px margin makes the gap under the chart 12 px (CHART_HANDLE_GAP)
    <div
      ref={containerRef}
      className={cx("ExchangeChart tv Synthetics-chart flex flex-col", { "mb-4": isResizable })}
      style={containerStyle}
    >
      <div className="flex grow flex-col overflow-hidden rounded-8 bg-slate-900">
        {isSwap ? (
          activeTab === "MARKET_GRAPH" ? (
            marketGraphTabContent
          ) : (
            priceTabContent
          )
        ) : (
          <>
            <Tabs options={tabsOptions} selectedValue={activeTab} onChange={setTab} />

            {activeTabContent}
          </>
        )}
      </div>

      {isResizable && <ChartResizeHandle containerRef={containerRef} heightState={heightState} />}
    </div>
  );
}

function DepthChartContainer() {
  const marketInfo = useSelector(selectTradeboxMarketInfo);
  const jitLiquidityMap = useSelector(selectJitLiquidityMap);
  const [isDepthBannerDismissed, setIsDepthBannerDismissed] = useState(false);

  if (!marketInfo) {
    return (
      <div className="flex h-full w-full items-center justify-center">
        <Loader />
      </div>
    );
  }

  const jitLiquidityInfo = getJitLiquidityInfo(jitLiquidityMap, marketInfo.marketTokenAddress);

  return (
    <div className="flex h-full min-h-0 w-full flex-col gap-8 p-8">
      {!isDepthBannerDismissed && (
        <ColorfulBanner color="blue" onClose={() => setIsDepthBannerDismissed(true)}>
          <span>
            {marketInfo.tradeMath === "gmsol" ? (
              <Trans>
                Simulated orderbook view of Solana liquidity, including price impact when opening positions.
              </Trans>
            ) : (
              <Trans>
                Simulated orderbook view of GMX liquidity. Opens execute at mark price with zero price impact. Net price
                impact applies only on closes (capped, usually at 0.5%).{" "}
                <ExternalLink href={DOCS_LINKS.priceImpact} newTab>
                  Read more
                </ExternalLink>
                .
              </Trans>
            )}
          </span>
        </ColorfulBanner>
      )}
      {/* min-h-0 lets the chart shrink with the container, below the size it drew last (TRD-212) */}
      <div className="min-h-0 w-full grow">
        <DepthChart marketInfo={marketInfo} jitLiquidityInfo={jitLiquidityInfo} />
      </div>
    </div>
  );
}

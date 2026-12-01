import { t } from "@lingui/macro";
import { useLingui } from "@lingui/react";
import { Fragment, useEffect, useMemo, useState } from "react";

import type { StatsPageChartId, StatsPageDocuments } from "domain/statsPage/types";
import { useStatsPageCharts } from "domain/statsPage/useStatsPageCharts";

import AppPageLayout from "components/AppPageLayout/AppPageLayout";
import PageTitle from "components/PageTitle/PageTitle";
import Tabs from "components/Tabs/Tabs";

import { StatsChartCard } from "./StatsChartCard";
import {
  buildStatsData,
  type CardConfig,
  getStatsTabs,
  OVERVIEW_TOP_DOCS,
  SECTION_TOP_DOCS,
  type SectionTop,
  TAB_DOCS,
  TAB_IDS,
  type TabId,
} from "./statsData";
import { StatsDataProvider, type StatsDataState, StatsDataStateProvider } from "./statsDataState";
import { useFadeIn } from "./statsMotion";
import { OverviewTop, SectionHeading } from "./StatsOverview";
import {
  BuybackCard,
  FeeFlowCard,
  GmxTokenTop,
  HoldersCard,
  HoldingsCard,
  TopUsersCard,
  TreasuryKpis,
} from "./StatsSpecialCards";

const SECTION_TOPS: Record<SectionTop, () => JSX.Element> = {
  treasuryKpis: TreasuryKpis,
  gmxToken: GmxTokenTop,
};

function renderCard(c: CardConfig, i: number) {
  if ("special" in c) {
    if (c.special === "top") return <TopUsersCard key="top" />;
    if (c.special === "holders") return <HoldersCard key="holders" />;
    if (c.special === "holdings") return <HoldingsCard key="holdings" />;
    if (c.special === "buyback") return <BuybackCard key="buyback" />;
    return <FeeFlowCard key={"feeflow" + i} />;
  }
  return <StatsChartCard key={c.id} cfg={c} />;
}

const NO_DOCS: StatsPageDocuments = {};

function readHash(): TabId {
  const h = typeof window !== "undefined" ? window.location.hash.slice(1) : "";
  return TAB_IDS.find((id) => id === h) ?? "overview";
}

/* The public Stats page: four tabs, kept in the URL hash (#overview, #fees, ...). */
export function StatsPage() {
  const { i18n } = useLingui();
  const [tab, setTab] = useState<TabId>(readHash);
  const { docs, isLoading } = useStatsPageCharts(TAB_DOCS[tab]);
  const data = useMemo(() => buildStatsData(docs ?? NO_DOCS), [docs]);
  const tabs = getStatsTabs(i18n.locale, data);
  const fadeRef = useFadeIn<HTMLDivElement>(tab);
  const selectTab = (id: TabId) => {
    setTab(id);
    try {
      window.history.replaceState(null, "", window.location.pathname + window.location.search + "#" + id);
    } catch {
      // ignore
    }
  };
  useEffect(() => {
    const onHash = () => setTab(readHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // The tab is "loading" until its documents have answered and "empty" when none of them could be read. Each card and
  // section top then gets its own state: "empty" when one of its documents is missing (failed or not published yet).
  const dataState: StatsDataState = docs ? "ready" : isLoading ? "loading" : "empty";
  const stateFor = (ids: StatsPageChartId[]): StatsDataState =>
    dataState === "ready" && !ids.every((id) => data.loaded.has(id)) ? "empty" : dataState;

  const current = tabs.find((x) => x.id === tab) ?? tabs[0];

  return (
    <AppPageLayout title={t`Stats`}>
      <StatsDataProvider value={data}>
        <StatsDataStateProvider value={dataState}>
          <PageTitle isTop title={t`Stats`} qa="stats-page" />

          <div className="mt-12 flex grow flex-col gap-8">
            <Tabs
              type="inline-primary"
              options={tabs.map((x) => ({ value: x.id, label: x.label }))}
              selectedValue={tab}
              onChange={selectTab}
              className="overflow-x-auto scrollbar-hide"
              regularOptionClassname="shrink-0"
              qa="stats-tabs"
            />

            <div key={tab} ref={fadeRef} className="flex flex-col gap-8">
              {current.overview ? (
                <StatsDataStateProvider value={stateFor(OVERVIEW_TOP_DOCS)}>
                  <OverviewTop />
                </StatsDataStateProvider>
              ) : null}
              {current.sections.map((sec, si) => {
                const Top = sec.top ? SECTION_TOPS[sec.top] : null;
                return (
                  <Fragment key={si}>
                    {sec.label ? <SectionHeading>{sec.label}</SectionHeading> : null}
                    {Top && sec.top ? (
                      <StatsDataStateProvider value={stateFor(SECTION_TOP_DOCS[sec.top])}>
                        <Top />
                      </StatsDataStateProvider>
                    ) : null}
                    {sec.cards.length ? (
                      <div className="grid gap-8 lg:grid-cols-2">
                        {sec.cards.map((c, ci) => (
                          <StatsDataStateProvider key={"special" in c ? c.special : c.id} value={stateFor(c.docs)}>
                            {renderCard(c, ci)}
                          </StatsDataStateProvider>
                        ))}
                      </div>
                    ) : null}
                  </Fragment>
                );
              })}
            </div>
          </div>
        </StatsDataStateProvider>
      </StatsDataProvider>
    </AppPageLayout>
  );
}

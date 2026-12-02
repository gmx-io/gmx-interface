import { t, Trans } from "@lingui/macro";
import { useLingui } from "@lingui/react";
import { Fragment, useEffect, useState } from "react";

import AppPageLayout from "components/AppPageLayout/AppPageLayout";
import PageTitle from "components/PageTitle/PageTitle";
import Tabs from "components/Tabs/Tabs";

import { StatsChartCard } from "./StatsChartCard";
import { CardBoundary } from "./statsDataState";
import { useFadeIn } from "./statsMotion";
import { OverviewTop, SectionHeading } from "./StatsOverview";
import {
  BuybackCard,
  FeeFlowCard,
  GmPoolsCard,
  GmxTokenTop,
  HoldersCard,
  HoldingsCard,
  TopUsersCard,
  TreasuryKpis,
} from "./StatsSpecialCards";
import { type CardConfig, getStatsTabs, type SectionTop, TAB_IDS, type TabId } from "./statsTabs";

const SECTION_TOPS: Record<SectionTop, () => JSX.Element> = {
  treasuryKpis: TreasuryKpis,
  gmxToken: GmxTokenTop,
};

function renderCard(c: CardConfig) {
  if ("special" in c) {
    if (c.special === "top") return <TopUsersCard />;
    if (c.special === "holders") return <HoldersCard />;
    if (c.special === "holdings") return <HoldingsCard />;
    if (c.special === "buyback") return <BuybackCard />;
    if (c.special === "gmPools") return <GmPoolsCard />;
    return <FeeFlowCard />;
  }
  return <StatsChartCard cfg={c} />;
}

/** Cards that take the full width of the grid. */
function isWide(c: CardConfig) {
  return "special" in c
    ? c.special === "feeflow" || c.special === "buyback" || c.special === "gmPools"
    : Boolean(c.span2);
}

function readHash(): TabId {
  const h = typeof window !== "undefined" ? window.location.hash.slice(1) : "";
  return TAB_IDS.find((id) => id === h) ?? "overview";
}

/*
 * The public Stats page: four tabs, kept in the URL hash (#overview, #fees, ...). Each card loads the stats API
 * documents it reads (useStatsPageChart), so a tab fetches only its own documents, and a document that fails or is
 * slow holds up only its own cards. Each card also has its own error boundary, and so does each section top's card.
 * The GM pools table at the end of Liquidity is the exception: it reads the app's live market data for the network
 * selected in the app.
 */
export function StatsPage() {
  const { i18n } = useLingui();
  const [tab, setTab] = useState<TabId>(readHash);
  const tabs = getStatsTabs(i18n.locale);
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

  const current = tabs.find((x) => x.id === tab) ?? tabs[0];

  return (
    <AppPageLayout title={t`Stats`}>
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
          {current.overview ? <OverviewTop /> : null}
          {current.sections.map((sec, si) => {
            const Top = sec.top ? SECTION_TOPS[sec.top] : null;
            return (
              <Fragment key={si}>
                {sec.label ? <SectionHeading>{sec.label}</SectionHeading> : null}
                {Top ? <Top /> : null}
                {sec.cards.length ? (
                  <div className="grid gap-8 lg:grid-cols-2">
                    {sec.cards.map((c) => {
                      const id = "special" in c ? c.special : c.id;
                      return (
                        <CardBoundary key={id} id={id} wide={isWide(c)}>
                          {renderCard(c)}
                        </CardBoundary>
                      );
                    })}
                  </div>
                ) : null}
              </Fragment>
            );
          })}
          <p className="text-body-small mt-16 text-typography-secondary">
            <Trans>Data is provisional and may contain mistakes.</Trans>
          </p>
        </div>
      </div>
    </AppPageLayout>
  );
}

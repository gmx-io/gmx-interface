import { msg, Plural, t, Trans } from "@lingui/macro";
import { useLingui } from "@lingui/react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useCopyToClipboard } from "react-use";

import type { TimeRangeInfo } from "domain/synthetics/markets/useTimeRange";
import { formatDate, formatTimeAgo, SECONDS_IN_DAY } from "lib/dates";
import { helperToast } from "lib/helperToast";
import { useLocalStorageSerializeKey } from "lib/localStorage";
import { useBreakpoints } from "lib/useBreakpoints";

import Button from "components/Button/Button";
import { Faq } from "components/Faq/Faq";
import { BottomTablePagination } from "components/Pagination/BottomTablePagination";
import usePagination from "components/Pagination/usePagination";
import { ShareReferralCardModal } from "components/Referrals/shared/cards/ShareReferralCardModal";
import { TimeRangeFilter } from "components/Referrals/shared/TimeRangeFilter";
import { Sorter, useSorterHandlers } from "components/Sorter/Sorter";
import { TableTd, TableTh, TableTheadTr, TableTr } from "components/Table/Table";
import { TableScrollFadeContainer } from "components/TableScrollFade/TableScrollFade";
import Tabs from "components/Tabs/Tabs";
import StandardTooltip from "components/Tooltip/StandardTooltip";
import { TooltipContent, TooltipText } from "components/Tooltip/TooltipBlocks";

import CopyStrokeIcon from "img/ic_copy_stroke.svg?react";
import ShareIcon from "img/ic_share.svg?react";

import { SolanaAffiliatesPromoCard } from "./SolanaPromoCards";
import { SOLANA_AFFILIATE_POST_WIZARD_FAQS } from "./solanaReferralsFaq";
import { formatGt, formatReferralDateTime, shortenSolanaAddress } from "./solanaReferralsFormat";
import {
  getSolanaReferralLink,
  GT_POINTS_BUYBACK_PATH,
  GT_POINTS_MY_PATH,
  SOLANA_TRADER_DISCOUNT_PERCENT,
  type SolanaAffiliateData,
  type SolanaReferee,
  type SolanaReferralActivity,
} from "./solanaReferralsTypes";

enum ActivityTab {
  RecentActivity = "recentActivity",
  Referees = "referees",
}

/** A referee with what the affiliate earned from them in the chosen range (`undefined` when all rewards predate sellable quota) */
type RefereeRow = SolanaReferee & { gtEarned: bigint; sellableQuotaEarned: bigint | undefined };
type RefereeSortField = "joinedAt" | "gtEarned" | "sellableQuotaEarned" | "lastTradeAt";

const ACTIVITY_TIME_RANGE_INFOS: TimeRangeInfo[] = [
  { slug: "7d", days: 7, title: msg`${7}d` },
  { slug: "30d", days: 30, title: msg`${30}d` },
  { slug: "90d", days: 90, title: msg`${90}d` },
];

export function SolanaAffiliateDashboard({
  account,
  affiliate,
  hasAppliedTraderCode,
  isStatsLoading = false,
  isStatsError = false,
  onRetryStats,
}: {
  account: string | undefined;
  affiliate: SolanaAffiliateData;
  hasAppliedTraderCode: boolean;
  isStatsLoading?: boolean;
  isStatsError?: boolean;
  onRetryStats?: () => void;
}) {
  const [isShareModalVisible, setIsShareModalVisible] = useState(false);

  return (
    <div className="flex gap-8 max-md:flex-col">
      <div className="flex min-w-0 grow flex-col gap-8">
        <InviteCard code={affiliate.code} onShare={() => setIsShareModalVisible(true)} />
        <SolanaAffiliatesPromoCard account={account} hasAppliedCode={hasAppliedTraderCode} />
        <div className="grid grid-cols-2 gap-8 max-md:grid-cols-1">
          <TotalReferralsCard
            affiliate={affiliate}
            isUnknown={isStatsLoading || isStatsError}
          />
          <RewardRateCard rewardRatePercent={affiliate.rewardRatePercent} />
        </div>
        <ActivityCard
          affiliate={affiliate}
          isLoading={isStatsLoading}
          isError={isStatsError}
          onRetry={onRetryStats}
        />
      </div>
      <div className="flex w-[400px] shrink-0 flex-col gap-8 max-md:w-full">
        <Faq items={SOLANA_AFFILIATE_POST_WIZARD_FAQS} title={<Trans>FAQ</Trans>} />
      </div>
      <ShareReferralCardModal
        isVisible={isShareModalVisible}
        setIsVisible={setIsShareModalVisible}
        referralCode={affiliate.code}
        referralLink={getSolanaReferralLink(affiliate.code)}
        traderDiscountPercentage={SOLANA_TRADER_DISCOUNT_PERCENT}
        isSolana
      />
    </div>
  );
}

function InviteCard({ code, onShare }: { code: string; onShare: () => void }) {
  const [, copyToClipboard] = useCopyToClipboard();
  const referralLink = getSolanaReferralLink(code);

  const copyLink = () => {
    copyToClipboard(referralLink);
    helperToast.success(t`Referral link copied to clipboard`);
  };

  return (
    <div className="flex flex-col gap-16 rounded-8 bg-slate-900 p-adaptive">
      <div className="flex items-start justify-between gap-16 max-md:flex-col">
        <div className="flex flex-col gap-4">
          <div className="text-body-large font-medium text-typography-primary">
            <Trans>Invite and earn rewards</Trans>
          </div>
          <div className="text-body-small text-typography-secondary">
            <Trans>Earn GT rewards and increase your GT sellable quota as your referrals trade</Trans>
          </div>
        </div>
        <div className="flex min-w-0 shrink-0 flex-col items-end gap-2 max-md:items-start">
          <div className="text-body-small font-medium text-typography-secondary">
            <Trans>Your referral code</Trans>
          </div>
          <button
            type="button"
            className="flex max-w-full items-center gap-4 text-typography-primary"
            aria-label={t`Copy referral code ${code}`}
            onClick={() => {
              copyToClipboard(code);
              helperToast.success(t`Referral code copied to clipboard`);
            }}
          >
            <span className="truncate text-24 font-medium">{code}</span>
            <CopyStrokeIcon className="size-20 shrink-0 text-typography-secondary" />
          </button>
        </div>
      </div>
      <div className="flex gap-8 max-md:flex-col">
        <div className="text-body-medium flex min-w-0 grow items-center rounded-8 border-1/2 border-stroke-primary bg-slate-950/50 px-12 py-10">
          <span className="truncate text-typography-secondary">{referralLink}</span>
        </div>
        <div className="flex shrink-0 gap-8">
          <Button variant="secondary" className="gap-4 max-md:grow" onClick={copyLink}>
            <Trans>Copy link</Trans>
            <CopyStrokeIcon className="size-16" />
          </Button>
          <Button variant="secondary" className="gap-4 max-md:grow" onClick={onShare}>
            <Trans>Share</Trans>
            <ShareIcon className="size-16" />
          </Button>
        </div>
      </div>
    </div>
  );
}

function TotalReferralsCard({
  affiliate,
  isUnknown = false,
}: {
  affiliate: SolanaAffiliateData;
  isUnknown?: boolean;
}) {
  const { i18n } = useLingui();
  const inactiveReferrals = Math.max(0, affiliate.totalReferrals - affiliate.activeReferrals);

  return (
    <div className="flex flex-col gap-8 rounded-8 bg-slate-900 p-adaptive">
      <div className="text-body-small font-medium text-typography-secondary">
        <StandardTooltip
          handle={<Trans>Total referrals</Trans>}
          variant="iconStroke"
          position="bottom-start"
          content={
            <TooltipContent>
              <TooltipText>
                <Trans>
                  Total referrals includes all referees who have used your referral code. Active referees are those who
                  traded in the last 7 days.
                </Trans>
              </TooltipText>
            </TooltipContent>
          }
        />
      </div>
      <div className="flex flex-wrap items-center gap-8">
        <span className="text-24 font-medium text-typography-primary numbers">
          {isUnknown ? "—" : i18n.number(affiliate.totalReferrals)}
        </span>
        {!isUnknown && affiliate.totalReferrals > 0 && (
          <>
            <span className="flex items-center gap-4 rounded-full bg-green-900 px-6 py-2 text-12 font-medium text-green-500">
              <span className="size-6 rounded-full bg-green-500" />
              <Plural value={affiliate.activeReferrals} one="# active" other="# active" />
            </span>
            <span className="flex items-center gap-4 rounded-full bg-slate-700 px-6 py-2 text-12 font-medium text-typography-secondary">
              <span className="size-6 rounded-full bg-slate-500" />
              <Plural value={inactiveReferrals} one="# inactive" other="# inactive" />
            </span>
          </>
        )}
      </div>
    </div>
  );
}

function RewardRateCard({ rewardRatePercent }: { rewardRatePercent: number | undefined }) {
  return (
    <div className="flex flex-col gap-8 rounded-8 bg-slate-900 p-adaptive">
      <div className="text-body-small font-medium text-typography-secondary">
        <StandardTooltip
          handle={<Trans>Referral reward rate</Trans>}
          variant="iconStroke"
          position="bottom-start"
          content={
            <TooltipContent>
              <TooltipText>
                <Trans>
                  The share of the GT your referees earn from trading that you receive: 50% to 100%, set by your VIP
                  tier. <Link to={GT_POINTS_MY_PATH}>View tiers in GT Points</Link>.
                </Trans>
              </TooltipText>
            </TooltipContent>
          }
        />
      </div>
      <span className="text-24 font-medium text-typography-primary numbers">
        {rewardRatePercent === undefined ? "—" : `${rewardRatePercent}%`}
      </span>
    </div>
  );
}

function SellableQuotaHeader({ label }: { label: React.ReactNode }) {
  return (
    <StandardTooltip
      handle={label}
      position="bottom-end"
      content={
        <TooltipContent>
          <TooltipText>
            <Trans>
              Sellable quota lets you sell GT in buybacks. Use it in{" "}
              <Link to={GT_POINTS_BUYBACK_PATH}>GT Points › Buyback</Link>.
            </Trans>
          </TooltipText>
        </TooltipContent>
      }
    />
  );
}

function ActivityCard({
  affiliate,
  isLoading = false,
  isError = false,
  onRetry,
}: {
  affiliate: SolanaAffiliateData;
  isLoading?: boolean;
  isError?: boolean;
  onRetry?: () => void;
}) {
  const [activeTab, setActiveTab] = useState(ActivityTab.RecentActivity);
  const [timeRange, setTimeRange] = useLocalStorageSerializeKey<string>("solana-referrals-activity-range", "7d");
  const days = ACTIVITY_TIME_RANGE_INFOS.find((info) => info.slug === timeRange)?.days ?? 7;

  const activity = useMemo(() => {
    const from = Math.floor(Date.now() / 1000) - days * SECONDS_IN_DAY;
    return affiliate.activity.filter((record) => record.timestamp >= from);
  }, [affiliate.activity, days]);

  // Referees who brought rewards in the range, with what they brought in that range only
  const refereeRows = useMemo(() => {
    const byAddress = new Map(affiliate.referees.map((referee) => [referee.address, referee]));
    const rows = new Map<string, RefereeRow>();
    for (const record of activity) {
      const referee = byAddress.get(record.referee);
      if (!referee) continue;
      const row = rows.get(referee.address) ?? { ...referee, gtEarned: 0n, sellableQuotaEarned: undefined };
      row.gtEarned += record.gtReward;
      if (record.sellableQuota !== undefined) {
        row.sellableQuotaEarned = (row.sellableQuotaEarned ?? 0n) + record.sellableQuota;
      }
      rows.set(referee.address, row);
    }
    return [...rows.values()];
  }, [activity, affiliate.referees]);

  const tabOptions = useMemo(
    () => [
      { value: ActivityTab.RecentActivity, label: <Trans>Recent activity</Trans> },
      { value: ActivityTab.Referees, label: <Trans>Referees</Trans> },
    ],
    []
  );

  return (
    <div className="flex flex-col rounded-8 bg-slate-900">
      {/* One divider under the header; the time filter is on both tabs (same height, no jump) and moves under
          the tabs, padded, when the card is narrow */}
      <div className="flex flex-wrap items-end justify-between border-b-1/2 border-slate-600">
        <Tabs
          type="block"
          className="!border-b-0"
          options={tabOptions}
          selectedValue={activeTab}
          onChange={setActiveTab}
        />
        <div className="px-adaptive py-6">
          <TimeRangeFilter
            timeRange={timeRange ?? "7d"}
            setTimeRange={setTimeRange}
            timeRangeInfos={ACTIVITY_TIME_RANGE_INFOS}
          />
        </div>
      </div>
      {isLoading ? (
        <EmptyRow>
          <Trans>Loading...</Trans>
        </EmptyRow>
      ) : isError ? (
        <EmptyRow>
          <Trans>Unable to load referral activity</Trans>
          {onRetry && (
            <Button variant="secondary" size="small" type="button" className="mt-4" onClick={onRetry}>
              <Trans>Retry</Trans>
            </Button>
          )}
        </EmptyRow>
      ) : activeTab === ActivityTab.RecentActivity ? (
        <RecentActivityTable activity={activity} rangeDays={days} />
      ) : (
        <RefereesTable
          rows={refereeRows}
          hasReferees={affiliate.referees.length > 0}
          isLastTradeKnown={affiliate.isLastTradeKnown}
          rangeDays={days}
        />
      )}
    </div>
  );
}

function EmptyRow({ children }: { children: React.ReactNode }) {
  return (
    <div className="text-body-medium flex flex-col items-center gap-4 px-adaptive py-40 text-center text-typography-secondary">
      {children}
    </div>
  );
}

function RecentActivityTable({ activity, rangeDays }: { activity: SolanaReferralActivity[]; rangeDays: number }) {
  const { isMobile } = useBreakpoints();
  // A new time range starts again on page 1
  const { currentPage, setCurrentPage, pageCount, currentData } = usePagination(
    `SolanaReferralsActivity-${rangeDays}`,
    activity
  );

  if (activity.length === 0) {
    return (
      <EmptyRow>
        <Trans>No referral rewards in this period</Trans>
        <span className="text-body-small">
          <Trans>Rewards show here when your referees trade</Trans>
        </span>
      </EmptyRow>
    );
  }

  return (
    <div className="flex flex-col pb-4">
      {isMobile ? (
        <div className="flex flex-col">
          {currentData.map((record) => (
            <div
              key={record.id}
              className="flex items-center justify-between gap-12 border-b-1/2 border-slate-600 px-adaptive py-10 last:border-b-0"
            >
              <div className="flex min-w-0 flex-col gap-2">
                <span className="text-typography-primary">{shortenSolanaAddress(record.referee)}</span>
                <span className="text-body-small text-typography-secondary">
                  {formatReferralDateTime(record.timestamp)}
                </span>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-2 numbers">
                <span className="text-typography-primary">{formatGt(record.gtReward, { signed: true })}</span>
                <span className="text-body-small text-typography-secondary">
                  {record.sellableQuota === undefined ? (
                    <Trans>Quota —</Trans>
                  ) : (
                    <Trans>Quota {formatGt(record.sellableQuota, { signed: true })}</Trans>
                  )}
                </span>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <TableScrollFadeContainer>
          <table className="w-full min-w-full">
            <thead>
              <TableTheadTr>
                <TableTh>
                  <Trans>TIME</Trans>
                </TableTh>
                <TableTh>
                  <Trans>REFEREE</Trans>
                </TableTh>
                <TableTh className="text-right">
                  <Trans>GT EARNED</Trans>
                </TableTh>
                <TableTh>
                  <SellableQuotaHeader label={<Trans>SELLABLE QUOTA</Trans>} />
                </TableTh>
              </TableTheadTr>
            </thead>
            <tbody>
              {currentData.map((record) => (
                <TableTr key={record.id}>
                  <TableTd className="whitespace-nowrap">{formatReferralDateTime(record.timestamp)}</TableTd>
                  <TableTd>{shortenSolanaAddress(record.referee)}</TableTd>
                  <TableTd className="whitespace-nowrap text-right numbers">
                    {formatGt(record.gtReward, { signed: true })}
                  </TableTd>
                  <TableTd className="whitespace-nowrap numbers">
                    {record.sellableQuota === undefined ? "—" : formatGt(record.sellableQuota, { signed: true })}
                  </TableTd>
                </TableTr>
              ))}
            </tbody>
          </table>
        </TableScrollFadeContainer>
      )}
      <BottomTablePagination page={currentPage} pageCount={pageCount} onPageChange={setCurrentPage} />
    </div>
  );
}

function LastTrade({ timestamp, isKnown }: { timestamp: number | undefined; isKnown: boolean }) {
  if (!isKnown) {
    return <span className="text-typography-secondary">—</span>;
  }

  if (timestamp === undefined) {
    return (
      <span className="text-typography-secondary">
        <Trans>No trades yet</Trans>
      </span>
    );
  }

  return <span title={formatReferralDateTime(timestamp)}>{formatTimeAgo(timestamp * 1000, undefined, "narrow")}</span>;
}

// Newest last trade first until the user picks a column; referees without a trade always go last
function sortRefereeRows(rows: RefereeRow[], field: RefereeSortField, isAscending: boolean) {
  return [...rows].sort((a, b) => {
    const left = a[field];
    const right = b[field];
    if (left === undefined || right === undefined) {
      return left === right ? 0 : left === undefined ? 1 : -1;
    }
    const order = left > right ? 1 : left < right ? -1 : 0;
    return isAscending ? order : -order;
  });
}

function RefereesTable({
  rows,
  hasReferees,
  isLastTradeKnown,
  rangeDays,
}: {
  rows: RefereeRow[];
  hasReferees: boolean;
  isLastTradeKnown: boolean;
  rangeDays: number;
}) {
  const { isMobile } = useBreakpoints();
  const { orderBy, direction, getSorterProps } = useSorterHandlers<RefereeSortField>("solana-referrals-referees", {
    orderBy: "lastTradeAt",
    direction: "desc",
    isDefault: true,
  });
  const isSorted = orderBy !== "unspecified" && direction !== "unspecified";
  const sortedRows = useMemo(
    () => sortRefereeRows(rows, isSorted ? orderBy : "lastTradeAt", isSorted && direction === "asc"),
    [rows, isSorted, orderBy, direction]
  );
  // A new range or order starts again on page 1
  const { currentPage, setCurrentPage, pageCount, currentData } = usePagination(
    `SolanaReferralsReferees-${rangeDays}-${orderBy}-${direction}`,
    sortedRows
  );

  if (!hasReferees) {
    return (
      <EmptyRow>
        <Trans>No referees yet</Trans>
        <span className="text-body-small">
          <Trans>Share your referral link to start earning</Trans>
        </span>
      </EmptyRow>
    );
  }

  if (rows.length === 0) {
    return (
      <EmptyRow>
        <Trans>No referee rewards in this period</Trans>
        <span className="text-body-small">
          <Trans>Rewards show here when your referees trade</Trans>
        </span>
      </EmptyRow>
    );
  }

  return (
    <div className="flex flex-col pb-4">
      {isMobile ? (
        <div className="flex flex-col">
          {currentData.map((referee) => (
            <div
              key={referee.address}
              className="flex items-center justify-between gap-12 border-b-1/2 border-slate-600 px-adaptive py-10 last:border-b-0"
            >
              <div className="flex min-w-0 flex-col gap-2">
                <span className="text-typography-primary">{shortenSolanaAddress(referee.address)}</span>
                <span className="text-body-small text-typography-secondary">
                  <Trans>Joined {formatDate(referee.joinedAt)}</Trans>
                </span>
                {/* Hidden while last trades load or after they fail, rather than claiming "No trades yet" */}
                {isLastTradeKnown && (
                  <span className="text-body-small text-typography-secondary">
                    {referee.lastTradeAt === undefined ? (
                      <Trans>No trades yet</Trans>
                    ) : (
                      <Trans>Last trade {formatTimeAgo(referee.lastTradeAt * 1000, undefined, "narrow")}</Trans>
                    )}
                  </span>
                )}
              </div>
              <div className="flex shrink-0 flex-col items-end gap-2 self-start numbers">
                <span className="text-typography-primary">{formatGt(referee.gtEarned)}</span>
                <span className="text-body-small text-typography-secondary">
                  {referee.sellableQuotaEarned === undefined ? (
                    <Trans>Quota —</Trans>
                  ) : (
                    <Trans>Quota {formatGt(referee.sellableQuotaEarned)}</Trans>
                  )}
                </span>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <TableScrollFadeContainer>
          <table className="w-full min-w-full">
            <thead>
              {/* The 16px sort arrows sit in a 14px header line: trim them so this header keeps Recent activity's
                  height and switching tabs doesn't move the rows */}
              <TableTheadTr className="[&_button>svg]:-my-1">
                <TableTh>
                  <Trans>REFEREE</Trans>
                </TableTh>
                <TableTh>
                  <Sorter {...getSorterProps("joinedAt")}>
                    <Trans>JOINED</Trans>
                  </Sorter>
                </TableTh>
                <TableTh className="text-right">
                  <Sorter {...getSorterProps("gtEarned")}>
                    <Trans>GT EARNED</Trans>
                  </Sorter>
                </TableTh>
                <TableTh className="text-right">
                  <Sorter {...getSorterProps("sellableQuotaEarned")}>
                    <SellableQuotaHeader label={<Trans>SELLABLE QUOTA EARNED</Trans>} />
                  </Sorter>
                </TableTh>
                <TableTh>
                  <Sorter
                    {...getSorterProps("lastTradeAt")}
                    // Newest trade first is the default order, so its arrow shows until another column is picked
                    direction={isSorted ? getSorterProps("lastTradeAt").direction : "desc"}
                  >
                    <Trans>LAST TRADE</Trans>
                  </Sorter>
                </TableTh>
              </TableTheadTr>
            </thead>
            <tbody>
              {currentData.map((referee) => (
                <TableTr key={referee.address}>
                  <TableTd>{shortenSolanaAddress(referee.address)}</TableTd>
                  <TableTd className="whitespace-nowrap">{formatDate(referee.joinedAt)}</TableTd>
                  <TableTd className="whitespace-nowrap text-right numbers">{formatGt(referee.gtEarned)}</TableTd>
                  <TableTd className="whitespace-nowrap text-right numbers">
                    {referee.sellableQuotaEarned === undefined ? "—" : formatGt(referee.sellableQuotaEarned)}
                  </TableTd>
                  <TableTd className="whitespace-nowrap">
                    <LastTrade timestamp={referee.lastTradeAt} isKnown={isLastTradeKnown} />
                  </TableTd>
                </TableTr>
              ))}
            </tbody>
          </table>
        </TableScrollFadeContainer>
      )}
      <BottomTablePagination page={currentPage} pageCount={pageCount} onPageChange={setCurrentPage} />
    </div>
  );
}

import { Trans, t } from "@lingui/macro";
import { useCallback, useEffect, useMemo, useState } from "react";
import useSWR from "swr";
import type { Address } from "viem";

import { isSolanaNetwork } from "config/chains";
import { TRADE_HISTORY_PER_PAGE } from "config/ui";
import { useShowDebugValues } from "context/SyntheticsStateContext/hooks/settingsHooks";
import { selectChainId } from "context/SyntheticsStateContext/selectors/globalSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import type { GmsolPositionHistoryAnchor } from "domain/gmsol/tradeHistory/gmsolPositionLifecycle";
import { getMarketIndexName } from "domain/synthetics/markets";
import { OrderType } from "domain/synthetics/orders/types";
import { usePositionsConstantsRequest } from "domain/synthetics/positions/usePositionsConstants";
import {
  isPositionTradeAction,
  PositionTradeAction,
  TradeActionType,
  useTradeHistory,
} from "domain/synthetics/tradeHistory";
import { usePositionLifecycleIdByKey } from "domain/synthetics/tradeHistory/usePositionLifecycleIdByKey";
import { useUsdgPartialCloseSwapLegs } from "domain/synthetics/tradeHistory/useUsdgPartialCloseSwapLegs";
import { useChainId } from "lib/chains";
import { normalizeDateRange, normalizeDateRangeToUtcDays, useDateRange } from "lib/dates";
import { useBreakpoints } from "lib/useBreakpoints";
import { useSolanaWalletSession } from "lib/wallets/solanaWalletSession";
import { buildAccountDashboardUrl } from "pages/AccountDashboard/buildAccountDashboardUrl";
import type { Position } from "sdk/utils/positions/types";

import Button from "components/Button/Button";
import { EmptyTableContent } from "components/EmptyTableContent/EmptyTableContent";
import {
  HistoryExportModal,
  SOLANA_TRADE_EXPORT_OPTIONS,
  TRADE_EXPORT_OPTIONS,
} from "components/HistoryExport/HistoryExportModal";
import { BottomTablePagination } from "components/Pagination/BottomTablePagination";
import usePagination from "components/Pagination/usePagination";
import { TradesHistorySkeleton } from "components/Skeleton/Skeleton";
import { TableTh, TableTheadTr } from "components/Table/Table";
import { TableScrollFadeContainer } from "components/TableScrollFade/TableScrollFade";
import StandardTooltip from "components/Tooltip/StandardTooltip";

import DownloadIcon from "img/ic_download2.svg?react";
import PieChartIcon from "img/ic_pie_chart.svg?react";

import { DateRangeSelect } from "../DateRangeSelect/DateRangeSelect";
import { MarketFilterLongShort, MarketFilterLongShortItemData } from "../TableMarketFilter/MarketFilterLongShort";
import { ActionFilter } from "./filters/ActionFilter";
import { PositionLifecycleFilterHeader } from "./PositionLifecycleFilterHeader";
import { TradeHistoryRow } from "./TradeHistoryRow/TradeHistoryRow";
import { useDownloadAsCsv } from "./useDownloadAsCsv";
import { usePrefetchTradeHistory } from "./usePrefetchTradeHistory";

import "./TradeHistorySynthetics.scss";

const TRADE_HISTORY_PREFETCH_SIZE = 100;
const ENTITIES_PER_PAGE = TRADE_HISTORY_PER_PAGE;

type ActionFilter = {
  orderType: OrderType[];
  eventName: TradeActionType;
  isDepositOrWithdraw: boolean;
  isTwap: boolean;
};

type Props = {
  account: string | null | undefined;
  forAllAccounts?: boolean;
  hideDashboardLink?: boolean;
  viewPositionHistory?: Pick<Position, "contractKey" | "increasedAtTime" | "tradeId" | "updatedAtSlot">;
  onViewPositionHistoryConsumed?: () => void;
} & (
  | {
      dateRange: [Date | undefined, Date | undefined];
      onDateRangeChange: (dateRange: [Date | undefined, Date | undefined]) => void;
    }
  | {
      dateRange?: undefined;
      onDateRangeChange?: undefined;
    }
);

export function TradeHistory(p: Props) {
  const { forAllAccounts, account, hideDashboardLink = false, viewPositionHistory, onViewPositionHistoryConsumed } = p;
  const chainId = useSelector(selectChainId);
  const { networkId } = useChainId();
  const isSolana = isSolanaNetwork(networkId);
  const { isRestoring } = useSolanaWalletSession();
  const isRestoringWallet = isSolana && isRestoring;
  const showDebugValues = useShowDebugValues();
  const [localStartDate, localEndDate, setLocalDateRange] = useDateRange();
  const hasExternalDateRange = p.dateRange !== undefined;
  const [startDate, endDate] = hasExternalDateRange ? p.dateRange : [localStartDate, localEndDate];
  const setDateRange = hasExternalDateRange ? p.onDateRangeChange : setLocalDateRange;
  const [marketsDirectionsFilter, setMarketsDirectionsFilter] = useState<MarketFilterLongShortItemData[]>([]);
  const [actionFilter, setActionFilter] = useState<ActionFilter[]>([]);
  const effectiveActionFilter = useMemo(() => (isSolana ? [] : actionFilter), [actionFilter, isSolana]);
  const [positionLifecycleId, setPositionLifecycleId] = useState<string | undefined>();
  const [solanaSelection, setSolanaSelection] = useState<{
    account: string;
    anchor: GmsolPositionHistoryAnchor;
  }>();
  const incomingPosition = isSolana && account ? viewPositionHistory : undefined;
  const solanaAnchor = solanaSelection?.account === account ? solanaSelection?.anchor : undefined;

  useEffect(() => {
    setSolanaSelection((selection) => (isSolana && selection?.account === account ? selection : undefined));
  }, [account, isSolana]);

  useEffect(() => {
    if (!incomingPosition || !account) return;
    setSolanaSelection({
      account,
      anchor: {
        positionKey: incomingPosition.contractKey,
        tradeId: incomingPosition.tradeId,
        updatedAtSlot: incomingPosition.updatedAtSlot,
      },
    });
    onViewPositionHistoryConsumed?.();
  }, [account, incomingPosition, onViewPositionHistoryConsumed]);

  const solanaLifecycle = useSWR(
    isSolana && account && solanaAnchor && !incomingPosition
      ? (["gmsolPositionLifecycle", account, solanaAnchor] as const)
      : null,
    async ([, owner, anchor]) => {
      const { fetchGmsolPositionLifecycle } = await import("domain/gmsol/tradeHistory/gmsolPositionLifecycle");
      const lifecycle = await fetchGmsolPositionLifecycle(owner, anchor);
      if (!lifecycle) throw new Error("Solana position lifecycle unavailable");
      return lifecycle;
    },
    { revalidateOnFocus: false, shouldRetryOnError: false }
  );
  const gmsolPositionLifecycle = isSolana && solanaAnchor && !incomingPosition ? solanaLifecycle.data : undefined;
  const hasSolanaSelection = Boolean(isSolana && (incomingPosition || solanaAnchor));
  const isSolanaLifecyclePending = hasSolanaSelection && !gmsolPositionLifecycle;
  const effectivePositionLifecycleId = isSolana ? gmsolPositionLifecycle?.openingId : positionLifecycleId;

  // Resolve the opened position's lifecycle id and apply it as the filter (consumed once).
  const { isResolving: isResolvingLifecycle } = usePositionLifecycleIdByKey({
    chainId,
    position: isSolana ? undefined : viewPositionHistory,
    onResolve: (lifecycleId) => {
      setPositionLifecycleId(lifecycleId);
      onViewPositionHistoryConsumed?.();
    },
  });

  const [fromTxTimestamp, toTxTimestamp] = useMemo(
    () =>
      hasExternalDateRange ? normalizeDateRangeToUtcDays(startDate, endDate) : normalizeDateRange(startDate, endDate),
    [endDate, hasExternalDateRange, startDate]
  );

  const { positionsConstants } = usePositionsConstantsRequest(chainId);
  const { minCollateralUsd } = positionsConstants || {};

  const history = useTradeHistory(chainId, {
    isResolvingGmsolPositionLifecycle: isSolanaLifecyclePending,
    gmsolPositionLifecycle,
    account,
    forAllAccounts,
    pageSize: TRADE_HISTORY_PREFETCH_SIZE,
    fromTxTimestamp,
    toTxTimestamp,
    marketsDirectionsFilter,
    orderEventCombinations: effectiveActionFilter,
    positionLifecycleId: effectivePositionLifecycleId,
  });
  const {
    tradeActions,
    totalCount,
    isLoading: isHistoryLoading,
    error: tradeHistoryError,
    hasMorePages,
    isPartial,
    setPageIndex: setTradeActionsPageIndex,
  } = history;
  const lifecycleError = isSolanaLifecyclePending ? solanaLifecycle.error : undefined;
  const historyError = lifecycleError ?? tradeHistoryError;
  const retryHistory = lifecycleError ? () => solanaLifecycle.mutate() : history.retry;

  const paginationKey = useMemo(
    () =>
      JSON.stringify([
        isSolana ? networkId : chainId,
        account,
        forAllAccounts,
        fromTxTimestamp,
        toTxTimestamp,
        marketsDirectionsFilter,
        effectiveActionFilter,
        effectivePositionLifecycleId,
      ]),
    [
      chainId,
      effectiveActionFilter,
      forAllAccounts,
      fromTxTimestamp,
      isSolana,
      marketsDirectionsFilter,
      networkId,
      effectivePositionLifecycleId,
      account,
      toTxTimestamp,
    ]
  );
  const {
    currentPage: selectedPage,
    setCurrentPage,
    currentData: currentPageData,
    pageCount,
  } = usePagination(paginationKey, tradeActions, ENTITIES_PER_PAGE);
  const currentPage = isSolana ? Math.min(selectedPage, Math.max(1, pageCount)) : selectedPage;
  const unsignedSolanaIds =
    isSolana && !isSolanaLifecyclePending
      ? currentPageData.filter(({ transactionHash }) => !transactionHash).map(({ id }) => id)
      : [];
  const { data: solanaSignatures } = useSWR(
    unsignedSolanaIds.length ? (["solanaTradeSignatures", unsignedSolanaIds] as const) : null,
    async ([, ids]) => {
      const { fetchGmsolTradeSignatures } = await import("domain/gmsol/tradeHistory/fetchGmsolTradeSignatures");
      return fetchGmsolTradeSignatures(ids);
    },
    { revalidateOnFocus: false, shouldRetryOnError: false }
  );
  usePrefetchTradeHistory(isSolana && !isRestoringWallet, currentPage, pageCount, history);

  useEffect(() => {
    if (isSolana && tradeActions && selectedPage !== currentPage) {
      setCurrentPage(currentPage);
    }
  }, [currentPage, isSolana, selectedPage, setCurrentPage, tradeActions]);

  const usdgPartialCloseSwapLegsById = useUsdgPartialCloseSwapLegs(chainId, isSolana ? [] : currentPageData);

  // Prefetch the next chunk as the user nears the end of the loaded pages.
  useEffect(() => {
    if (isSolana || !hasMorePages) {
      return;
    }

    if (pageCount < currentPage + 2) {
      setTradeActionsPageIndex((prevIndex) => prevIndex + 1);
    }
  }, [currentPage, pageCount, hasMorePages, isSolana, setTradeActionsPageIndex]);

  const isConnected = Boolean(account);
  const isLoading =
    isRestoringWallet ||
    ((forAllAccounts || isConnected) &&
      (isResolvingLifecycle ||
        (isSolanaLifecyclePending && !solanaLifecycle.error) ||
        (!isSolana && minCollateralUsd === undefined) ||
        (isHistoryLoading && !isSolanaLifecyclePending && tradeActions === undefined) ||
        (isSolana && hasMorePages && !historyError && !tradeActions?.length)));
  const canLoadMore = isSolana && hasMorePages;
  const isEmpty = !isLoading && (isSolanaLifecyclePending || !currentPageData.length);

  const hasFilters = Boolean(
    startDate ||
      endDate ||
      marketsDirectionsFilter.length ||
      effectiveActionFilter.length ||
      effectivePositionLifecycleId ||
      hasSolanaSelection
  );

  const handleSelectPositionLifecycle = useCallback(
    (tradeAction: PositionTradeAction) => {
      if (isSolana) {
        if (account && tradeAction.positionKey && tradeAction.eventName === TradeActionType.OrderExecuted) {
          setSolanaSelection({ account, anchor: { positionKey: tradeAction.positionKey, eventId: tradeAction.id } });
        }
      } else if (tradeAction.positionLifecycleId) {
        setPositionLifecycleId(tradeAction.positionLifecycleId);
      }
    },
    [account, isSolana]
  );

  const handleClearPositionLifecycleFilter = useCallback(() => {
    setPositionLifecycleId(undefined);
    setSolanaSelection(undefined);
  }, []);

  const pnlAnalysisButton = useMemo(() => {
    if (!account || hideDashboardLink || isSolana) {
      return null;
    }

    const url = buildAccountDashboardUrl(account as Address, chainId, 2);

    return (
      <Button variant="ghost" to={url}>
        <PieChartIcon className="size-16" />

        <Trans>PnL analysis</Trans>
      </Button>
    );
  }, [account, chainId, hideDashboardLink, isSolana]);

  const historyExport = useDownloadAsCsv({
    gmsolPositionLifecycle,
    isSolanaLifecyclePending,
    account,
    forAllAccounts,
    startDate,
    endDate,
    fromTxTimestamp,
    toTxTimestamp,
    marketsDirectionsFilter,
    orderEventCombinations: effectiveActionFilter,
    positionLifecycleId: effectivePositionLifecycleId,
  });

  const { isMobile } = useBreakpoints();

  const lifecycleSummary = useMemo(() => {
    if (!effectivePositionLifecycleId) {
      return undefined;
    }
    const action = tradeActions?.find(isPositionTradeAction);
    if (!action) {
      return undefined;
    }
    return {
      indexName: getMarketIndexName({ indexToken: action.indexToken, isSpotOnly: action.marketInfo.isSpotOnly }),
      isLong: action.isLong,
      tokenSymbol: action.indexToken.symbol,
    };
  }, [effectivePositionLifecycleId, tradeActions]);

  let actions = (
    <>
      {pnlAnalysisButton}

      <DateRangeSelect
        startDate={startDate}
        endDate={endDate}
        onChange={setDateRange}
        timezone={hasExternalDateRange ? "utc" : "device"}
      />

      <Button
        variant="ghost"
        disabled={isSolanaLifecyclePending || (!account && (isSolana || !forAllAccounts))}
        onClick={() => historyExport.setIsModalVisible(true)}
        className="flex items-center gap-4"
      >
        <DownloadIcon className="size-16" />
        <Trans>CSV</Trans>
      </Button>
    </>
  );

  const controls = <div className="flex items-center gap-4">{actions}</div>;

  return (
    <div className="TradeHistorySynthetics flex grow flex-col bg-slate-900">
      <HistoryExportModal
        isVisible={historyExport.isModalVisible && !isSolanaLifecyclePending}
        setIsVisible={historyExport.setIsModalVisible}
        title={t`Export trade history`}
        options={isSolana ? SOLANA_TRADE_EXPORT_OPTIONS : TRADE_EXPORT_OPTIONS}
        notice={
          isSolana ? (
            <Trans>
              Solana exports include indexed records. Some historical records and fields may be unavailable.
            </Trans>
          ) : undefined
        }
        isGenerating={historyExport.isGenerating}
        activeFormat={historyExport.activeFormat}
        progress={historyExport.progress}
        error={historyExport.error}
        onSelect={historyExport.start}
        onCancel={historyExport.cancel}
      />
      <div className="flex items-center justify-between gap-8 pl-20 pr-8 pt-8">
        {!isMobile ? (
          <span className="text-body-medium font-medium">
            <Trans>Trade history</Trans>
          </span>
        ) : null}

        {controls}
      </div>
      {effectivePositionLifecycleId || hasSolanaSelection ? (
        <PositionLifecycleFilterHeader
          indexName={lifecycleSummary?.indexName}
          isLong={lifecycleSummary?.isLong}
          tokenSymbol={lifecycleSummary?.tokenSymbol}
          count={isSolanaLifecyclePending ? undefined : totalCount}
          onClear={handleClearPositionLifecycleFilter}
        />
      ) : null}
      <TableScrollFadeContainer disableScrollFade={currentPageData.length === 0} className="flex grow flex-col">
        <table className="TradeHistorySynthetics-table table-fixed">
          <colgroup>
            <col className="TradeHistorySynthetics-action-column" />
            <col className="TradeHistorySynthetics-market-column" />
            <col className="TradeHistorySynthetics-size-column" />
            <col className="TradeHistorySynthetics-price-column" />
            <col className="TradeHistorySynthetics-pnl-column" />
            <col className="TradeHistorySynthetics-fees-column" />
            <col className={isSolana ? "w-[40px]" : "TradeHistorySynthetics-actions-column"} />
          </colgroup>
          <thead>
            <TableTheadTr>
              <TableTh className="w-[16%]">
                {isSolana ? (
                  <span className="uppercase">
                    <Trans>Action</Trans>
                  </span>
                ) : (
                  <ActionFilter value={actionFilter} onChange={setActionFilter} />
                )}
              </TableTh>
              <TableTh className="w-[16%]">
                <MarketFilterLongShort
                  withPositions="all"
                  value={marketsDirectionsFilter}
                  onChange={setMarketsDirectionsFilter}
                />
              </TableTh>
              <TableTh className="w-[20%]">
                <Trans>SIZE</Trans>
              </TableTh>
              <TableTh className="w-[16%]">
                <Trans>PRICE</Trans>
              </TableTh>
              <TableTh className="w-[10%]">
                <StandardTooltip variant="iconStroke" content={t`Realized PnL before fees, discounts and price impact`}>
                  <Trans>RPNL</Trans>
                </StandardTooltip>
              </TableTh>
              <TableTh className="w-[10%]">
                <StandardTooltip
                  variant="iconStroke"
                  content={t`Net total of action-level fees, and price impact. Hover the value to see the breakdown.`}
                >
                  <Trans>FEES</Trans>
                </StandardTooltip>
              </TableTh>
              <TableTh className={isSolana ? "w-[40px]" : "w-[132px]"} />
            </TableTheadTr>
          </thead>
          <tbody>
            {isLoading ? (
              <TradesHistorySkeleton withTimestamp={forAllAccounts} />
            ) : (
              !isSolanaLifecyclePending &&
              currentPageData.map((tradeAction) => (
                <TradeHistoryRow
                  key={tradeAction.id}
                  tradeAction={tradeAction}
                  transactionHash={solanaSignatures?.get(tradeAction.id) ?? tradeAction.transactionHash}
                  minCollateralUsd={isSolana ? 0n : minCollateralUsd!}
                  isSolanaExecution={isSolana}
                  showDebugValues={showDebugValues}
                  shouldDisplayAccount={forAllAccounts}
                  onSelectPositionLifecycle={effectivePositionLifecycleId ? undefined : handleSelectPositionLifecycle}
                  usdgPartialCloseSwapLegsById={usdgPartialCloseSwapLegsById}
                />
              ))
            )}
          </tbody>
        </table>
        {isEmpty && (historyError || (isPartial && !canLoadMore)) && (
          <EmptyTableContent
            isLoading={false}
            isEmpty={isEmpty}
            emptyText={<Trans>Failed to load trade history</Trans>}
          />
        )}
        {isEmpty && !isSolanaLifecyclePending && !historyError && !canLoadMore && !isPartial && hasFilters && (
          <EmptyTableContent
            isLoading={false}
            isEmpty={isEmpty}
            emptyText={<Trans>No trades match the selected filters</Trans>}
          />
        )}
        {isEmpty && !isSolanaLifecyclePending && !historyError && !canLoadMore && !isPartial && !hasFilters && (
          <EmptyTableContent isLoading={false} isEmpty={isEmpty} emptyText={<Trans>No trades yet</Trans>} />
        )}
      </TableScrollFadeContainer>

      {isSolana && historyError && (
        <div className="flex items-center justify-center gap-8 px-8 pt-8 text-typography-secondary">
          {!isEmpty && (
            <span role="status">
              <Trans>Failed to load trade history</Trans>
            </span>
          )}
          {retryHistory && (
            <Button
              variant="secondary"
              onClick={retryHistory}
              disabled={history.isValidating || solanaLifecycle.isValidating}
            >
              <Trans>Retry</Trans>
            </Button>
          )}
        </div>
      )}
      <BottomTablePagination
        page={currentPage}
        pageCount={pageCount}
        onPageChange={setCurrentPage}
        hideEdgeButtons={isSolana}
      />
    </div>
  );
}

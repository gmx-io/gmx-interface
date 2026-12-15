import { t } from "@lingui/macro";
import { useEffect, useState } from "react";

import type { TradeHistoryResult } from "domain/synthetics/tradeHistory/useTradeHistory";

type PageRequest = {
  id: symbol;
  key: string;
  fromPage: number | undefined;
  settled: boolean;
};

export function useTradeHistoryPageNavigation({
  paginationKey,
  currentPage,
  pageCount,
  setCurrentPage,
  history,
  enabled,
}: {
  paginationKey: string;
  currentPage: number;
  pageCount: number;
  setCurrentPage: (page: number) => void;
  history: Pick<TradeHistoryResult, "error" | "hasMorePages" | "isValidating" | "retry" | "setPageIndex">;
  enabled: boolean;
}) {
  const { error, hasMorePages, isValidating, retry, setPageIndex } = history;
  const [request, setRequest] = useState<PageRequest>();

  if (request && request.key !== paginationKey) {
    setRequest(undefined);
  }

  useEffect(() => {
    if (!request?.settled || request.key !== paginationKey || isValidating) {
      return;
    }

    setRequest(undefined);
    if (!error && request.fromPage === currentPage && pageCount > currentPage) {
      setCurrentPage(currentPage + 1);
    }
  }, [currentPage, error, isValidating, pageCount, paginationKey, request, setCurrentPage]);

  function loadMore(load: () => Promise<unknown>) {
    if (request || isValidating) {
      return;
    }

    const pending: PageRequest = {
      id: Symbol(),
      key: paginationKey,
      fromPage: pageCount > 0 ? currentPage : undefined,
      settled: false,
    };
    setRequest(pending);
    void load().then(
      () => setRequest((active) => (active?.id === pending.id ? { ...active, settled: true } : active)),
      () => setRequest((active) => (active?.id === pending.id ? undefined : active))
    );
  }

  function changePage(page: number) {
    setRequest((active) => (active ? { ...active, fromPage: undefined } : active));
    setCurrentPage(page);
  }

  const fetchNext = error ? retry : hasMorePages ? () => setPageIndex((size) => size + 1) : undefined;
  const nextPage =
    enabled && fetchNext
      ? {
          label: request ? t`Loading…` : error ? t`Retry` : t`Load more trades`,
          onClick: () => loadMore(fetchNext),
          disabled: Boolean(request) || isValidating,
        }
      : undefined;

  return { changePage, nextPage };
}

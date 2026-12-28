import { useEffect } from "react";

import type { TradeHistoryResult } from "domain/synthetics/tradeHistory/useTradeHistory";

type Params = {
  enabled: boolean;
  currentPage: number;
  pageCount: number;
  pagesAhead?: number;
  history: Pick<
    TradeHistoryResult,
    "error" | "hasMorePages" | "isValidating" | "loadedBatchCount" | "pageIndex" | "setPageIndex"
  >;
};

export function usePrefetchTradeHistory({ enabled, currentPage, pageCount, history, pagesAhead = 1 }: Params) {
  const { error, hasMorePages, isValidating, loadedBatchCount, pageIndex, setPageIndex } = history;
  useEffect(() => {
    if (
      !enabled ||
      !hasMorePages ||
      error ||
      isValidating ||
      pageIndex !== loadedBatchCount ||
      pageCount > currentPage + pagesAhead
    ) {
      return;
    }

    // Empty and sparse batches still consume a cursor. Wait for the requested batch before advancing it again.
    void setPageIndex(loadedBatchCount + 1);
  }, [
    currentPage,
    enabled,
    error,
    hasMorePages,
    isValidating,
    loadedBatchCount,
    pageCount,
    pageIndex,
    pagesAhead,
    setPageIndex,
  ]);
}

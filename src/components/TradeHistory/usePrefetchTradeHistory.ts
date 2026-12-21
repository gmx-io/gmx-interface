import { useEffect } from "react";

import type { TradeHistoryResult } from "domain/synthetics/tradeHistory/useTradeHistory";

export function usePrefetchTradeHistory(
  enabled: boolean,
  currentPage: number,
  pageCount: number,
  { error, hasMorePages, isValidating, loadedBatchCount, pageIndex, setPageIndex }: TradeHistoryResult,
  pagesAhead = 1
) {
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

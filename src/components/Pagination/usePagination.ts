import { useCallback, useMemo, useState } from "react";

type PaginateParams = {
  total: number;
  current: number;
  size: number;
};

const paginate = ({ total, current, size }: PaginateParams) => {
  const pages = Math.ceil(total / size);
  let currentPage = current;

  if (currentPage < 1) {
    currentPage = 1;
  } else if (currentPage > pages) {
    currentPage = pages;
  }

  const start = (currentPage - 1) * size;
  const end = Math.min(start + size - 1, total - 1);
  return {
    start,
    end,
  };
};

export const DEFAULT_PAGE_SIZE = 10;

export default function usePagination<T>(
  paginationKey: string,
  items: T[] = [],
  size = DEFAULT_PAGE_SIZE,
  totalItems?: number
) {
  const total = totalItems ?? items.length;
  const [currentPage, setCurrentPage] = useState<number>(1);
  const totalPages = Math.ceil(total / size);
  const [previousKey, setPreviousKey] = useState(paginationKey);
  if (previousKey !== paginationKey) {
    setPreviousKey(paginationKey);
    setCurrentPage(1);
  }

  const getCurrentData = useCallback((): T[] => {
    const { start, end } = paginate({ total, current: currentPage, size });
    return items.slice(start, end + 1);
  }, [items, currentPage, size, total]);

  const currentData = useMemo(() => getCurrentData(), [getCurrentData]);

  return {
    currentPage,
    setCurrentPage,
    pageCount: totalPages,
    getCurrentData,
    currentData,
  };
}

import { t } from "@lingui/macro";
import cx from "classnames";

import Button from "components/Button/Button";

import ChevronEdgeLeft from "img/ic_chevron_edge_left.svg?react";
import ChevronEdgeRight from "img/ic_chevron_edge_right.svg?react";
import ChevronLeftIcon from "img/ic_chevron_left.svg?react";
import ChevronRightIcon from "img/ic_chevron_right.svg?react";

import "./Pagination.css";

export type PaginationProps = {
  page: number;
  pageCount: number;
  onPageChange: (page: number) => void;
  topMargin?: boolean;
  hideEdgeButtons?: boolean;
  nextPage?: { label: string; onClick: () => void; disabled: boolean };
};

function getPageNumbers(current: number, max = 1) {
  if (max <= 1) return [];
  if (current === 1) {
    return max >= 3 ? [1, 2, 3] : [1, 2];
  } else if (current === max) {
    return max >= 3 ? [current - 2, current - 1, current] : [current - 1, current];
  } else {
    return [current - 1, current, current + 1];
  }
}

export default function Pagination({
  page,
  pageCount,
  topMargin = true,
  onPageChange,
  nextPage,
  hideEdgeButtons,
}: PaginationProps) {
  if (pageCount <= 1 && !nextPage) {
    return <></>;
  }

  const canGoToNextPage = page < pageCount;
  const loadNextPage = canGoToNextPage ? undefined : nextPage;
  const pageNumbers = hideEdgeButtons && pageCount === 1 ? [1] : getPageNumbers(page, pageCount);
  const middleButtons = pageNumbers.map((pageNumber) => {
    return (
      <Button
        variant="secondary"
        key={pageNumber}
        className={cx("flex h-32 w-32 items-center justify-center rounded-8 p-8 font-medium", {
          "!bg-blue-400 !text-white": pageNumber === page,
        })}
        onClick={() => onPageChange(pageNumber)}
        aria-current={pageNumber === page ? "page" : undefined}
      >
        {pageNumber}
      </Button>
    );
  });

  return (
    <div
      className={cx("pagination", {
        "mt-25": topMargin,
      })}
    >
      <div className="text-body-medium flex flex-wrap justify-center gap-8 max-md:text-[13px]">
        {!hideEdgeButtons && (
          <Button variant="secondary" onClick={() => onPageChange(1)} className="h-32 w-32 !p-0" disabled={page <= 1}>
            <div className="size-14">
              <ChevronEdgeLeft />
            </div>
          </Button>
        )}
        <Button
          variant="secondary"
          onClick={() => onPageChange(page - 1)}
          className="h-32 w-32 !p-0"
          disabled={page <= 1}
          aria-label={t`Previous`}
        >
          <ChevronLeftIcon className="size-14 shrink-0" />
        </Button>
        <div className="flex gap-8">{middleButtons}</div>
        <Button
          variant="secondary"
          onClick={loadNextPage ? () => !loadNextPage.disabled && loadNextPage.onClick() : () => onPageChange(page + 1)}
          className={cx("h-32", loadNextPage ? "gap-4 px-8 aria-disabled:opacity-50" : "w-32 !p-0")}
          disabled={!loadNextPage && !canGoToNextPage}
          aria-disabled={loadNextPage?.disabled || undefined}
          aria-label={loadNextPage ? undefined : t`Next`}
        >
          {loadNextPage?.label}
          <ChevronRightIcon className="ml-2 size-14 shrink-0" />
        </Button>
        {!hideEdgeButtons && (
          <Button
            variant="secondary"
            onClick={() => onPageChange(pageCount)}
            className="h-32 w-32 !p-0"
            disabled={page >= pageCount}
          >
            <div className="size-14">
              <ChevronEdgeRight />
            </div>
          </Button>
        )}
      </div>
    </div>
  );
}

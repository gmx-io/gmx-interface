import cx from "classnames";

import Pagination, { PaginationProps } from "./Pagination";

export function BottomTablePagination({
  page,
  pageCount,
  onPageChange,
  nextPage,
  hideEdgeButtons,
  className,
}: Omit<PaginationProps, "topMargin"> & { className?: string }) {
  if (pageCount <= 1 && !nextPage) {
    return <></>;
  }

  return (
    <div className={cx("p-8", className)}>
      <Pagination
        topMargin={false}
        page={page}
        pageCount={pageCount}
        onPageChange={onPageChange}
        nextPage={nextPage}
        hideEdgeButtons={hideEdgeButtons}
      />
    </div>
  );
}

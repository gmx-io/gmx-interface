import { fireEvent, render } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { BottomTablePagination } from "./BottomTablePagination";

const loadMore = vi.fn();
const nextPage = { label: "Load more trades", onClick: loadMore, disabled: false };

it("uses the next arrow to load from the cursor even before a second page exists", () => {
  const changePage = vi.fn();
  const view = render(<BottomTablePagination page={1} pageCount={0} onPageChange={changePage} nextPage={nextPage} />);

  expect(view.queryByRole("button", { name: "2" })).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "Load more trades" }));
  expect(loadMore).toHaveBeenCalledTimes(1);
  expect(changePage).not.toHaveBeenCalled();

  view.rerender(<BottomTablePagination page={1} pageCount={2} onPageChange={changePage} nextPage={nextPage} />);
  expect(view.queryByRole("button", { name: "Load more trades" })).toBeNull();
  fireEvent.click(view.getByRole("button", { name: "2" }));
  expect(changePage).toHaveBeenCalledWith(2);

  view.rerender(<BottomTablePagination page={1} pageCount={1} onPageChange={changePage} />);
  expect(view.queryAllByRole("button")).toHaveLength(0);
});

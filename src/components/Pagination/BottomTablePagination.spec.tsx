import { fireEvent, render } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { BottomTablePagination } from "./BottomTablePagination";

it("shows only the normal arrows and loaded page numbers in cursor pagination", () => {
  const changePage = vi.fn();
  const view = render(<BottomTablePagination hideEdgeButtons page={4} pageCount={4} onPageChange={changePage} />);

  expect(view.queryAllByRole("button")).toHaveLength(5);
  expect(view.getByRole("button", { name: "Next" })).toHaveProperty("disabled", true);
  expect(view.queryByRole("button", { name: "5" })).toBeNull();

  view.rerender(<BottomTablePagination hideEdgeButtons page={4} pageCount={5} onPageChange={changePage} />);
  expect(view.getByRole("button", { name: "4" }).getAttribute("aria-current")).toBe("page");
  fireEvent.click(view.getByRole("button", { name: "Next" }));
  expect(changePage).toHaveBeenCalledWith(5);

  view.rerender(<BottomTablePagination page={4} pageCount={5} onPageChange={changePage} />);
  expect(view.queryAllByRole("button")).toHaveLength(7);
});

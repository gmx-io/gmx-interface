import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { SWRConfig } from "swr";
import { afterEach, expect, it, vi } from "vitest";

import { SOLANA_NETWORK_ID } from "config/chains";
import type { TradeAction } from "sdk/utils/tradeHistory/types";

import { BottomTablePagination } from "components/Pagination/BottomTablePagination";
import usePagination from "components/Pagination/usePagination";
import { useTradeHistoryPageNavigation } from "components/TradeHistory/useTradeHistoryPageNavigation";

import { useTradeHistory } from "./useTradeHistory";

const { fetchPage, markets } = vi.hoisted(() => ({
  fetchPage: vi.fn(),
  markets: { market: {} },
}));
vi.mock("context/SettingsContext/SettingsContextProvider", () => ({ useSettings: () => ({}) }));
vi.mock("context/SyntheticsStateContext/hooks/globalsHooks", () => ({
  useMarketsInfoData: () => markets,
  useTokensData: () => markets,
}));
vi.mock("context/SyntheticsStateContext/utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("context/SyntheticsStateContext/utils")>()),
  useSelector: () => undefined,
}));
vi.mock("lib/chains", () => ({ useChainId: () => ({ networkId: SOLANA_NETWORK_ID }) }));
vi.mock("lib/indexers", () => ({ getSubsquidGraphClient: () => undefined }));
vi.mock("domain/gmsol/tradeHistory/fetchGmsolTradeActions", () => ({ fetchGmsolTradeActions: fetchPage }));

const SWR_TEST_CONFIG = { provider: () => new Map(), shouldRetryOnError: false, revalidateOnFocus: false };

afterEach(cleanup);

function PaginatedHistory({ account = "owner" }: { account?: string }) {
  const history = useTradeHistory(42161, { account, pageSize: 100 });
  const { currentPage, currentData, pageCount, setCurrentPage } = usePagination(account, history.tradeActions, 2);
  const { changePage, nextPage } = useTradeHistoryPageNavigation({
    paginationKey: account,
    currentPage,
    pageCount,
    setCurrentPage,
    history,
    enabled: true,
  });

  return (
    <>
      <div data-testid="rows">{currentData.map(({ id }) => id).join(",")}</div>
      <BottomTablePagination
        hideEdgeButtons
        page={currentPage}
        pageCount={pageCount}
        onPageChange={changePage}
        nextPage={nextPage}
      />
    </>
  );
}

function deferBatch() {
  let resolve!: (page: { tradeActions: { id: string }[]; nextCursor?: string }) => void;
  const promise = new Promise<Parameters<typeof resolve>[0]>((done) => (resolve = done));
  return { promise, resolve };
}

it("stays on a short page through empty and sparse batches, then opens the next page on a successful retry", async () => {
  const empty = deferBatch();
  let failLastPage = true;
  fetchPage.mockClear().mockImplementation(({ cursor }) => {
    if (!cursor) return { tradeActions: [{ id: "a" }], nextCursor: "empty" };
    if (cursor === "empty") return empty.promise;
    if (cursor === "sparse") return { tradeActions: [{ id: "b" }], nextCursor: "last" };
    if (failLastPage) throw new Error("Unavailable");
    return { tradeActions: [{ id: "c" }] };
  });
  const view = render(
    <SWRConfig value={SWR_TEST_CONFIG}>
      <PaginatedHistory />
    </SWRConfig>
  );
  const rows = view.getByTestId("rows");
  const continuation = await view.findByRole("button", { name: "Load more trades" });
  fireEvent.click(continuation);
  const loading = await view.findByRole("button", { name: "Loading…" });
  expect(loading.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(loading);
  await waitFor(() => expect(fetchPage.mock.calls.filter(([key]) => key.cursor === "empty")).toHaveLength(1));
  await act(async () => empty.resolve({ tradeActions: [], nextCursor: "sparse" }));
  expect(rows.textContent).toBe("a");
  expect(view.queryByRole("button", { name: "2" })).toBeNull();

  fireEvent.click(await view.findByRole("button", { name: "Load more trades" }));
  await waitFor(() => expect(rows.textContent).toBe("a,b"));
  expect(view.queryByRole("button", { name: "2" })).toBeNull();
  await act(async () => {
    fireEvent.click(await view.findByRole("button", { name: "Load more trades" }));
  });
  const retry = await view.findByRole("button", { name: "Retry" });
  expect(rows.textContent).toBe("a,b");

  failLastPage = false;
  await act(async () => fireEvent.click(retry));
  await waitFor(() => expect(rows.textContent).toBe("c"));
  expect(view.getByRole("button", { name: "2" }).getAttribute("aria-current")).toBe("page");
  expect(view.getByRole("button", { name: "Next" })).toHaveProperty("disabled", true);
  expect(view.queryAllByRole("button")).toHaveLength(4);
});

it("retries the initial failure and opens page one even when the first batch fills multiple pages", async () => {
  let fail = true;
  fetchPage.mockImplementation(() => {
    if (fail) throw new Error("Unavailable");
    return { tradeActions: ["a", "b", "c"].map((id) => ({ id })) };
  });
  const view = render(
    <SWRConfig value={SWR_TEST_CONFIG}>
      <PaginatedHistory />
    </SWRConfig>
  );
  const retry = await view.findByRole("button", { name: "Retry" });
  fail = false;
  await act(async () => fireEvent.click(retry));
  expect(view.getByTestId("rows").textContent).toBe("a,b");
  expect(view.getByRole("button", { name: "1" }).getAttribute("aria-current")).toBe("page");
});

it.each(["page", "account"])("keeps the user's %s selection when a pending cursor completes", async (change) => {
  const older = deferBatch();
  fetchPage.mockImplementation(({ account, cursor }) => {
    if (account === "other") return { tradeActions: [{ id: "other" }] };
    if (cursor) return older.promise;
    return { tradeActions: ["a", "b", "c", "d"].map((id) => ({ id })), nextCursor: "older" };
  });
  const view = render(
    <SWRConfig value={SWR_TEST_CONFIG}>
      <PaginatedHistory />
    </SWRConfig>
  );
  fireEvent.click(await view.findByRole("button", { name: "Next" }));
  fireEvent.click(view.getByRole("button", { name: "Load more trades" }));
  await view.findByRole("button", { name: "Loading…" });
  if (change === "page") {
    fireEvent.click(view.getByRole("button", { name: "Previous" }));
    fireEvent.click(view.getByRole("button", { name: "Next" }));
  } else {
    view.rerender(
      <SWRConfig value={SWR_TEST_CONFIG}>
        <PaginatedHistory account="other" />
      </SWRConfig>
    );
  }
  await act(async () => older.resolve({ tradeActions: [{ id: "e" }] }));
  await waitFor(() => expect(view.getByTestId("rows").textContent).toBe(change === "page" ? "c,d" : "other"));
  if (change === "page") {
    expect(view.getByRole("button", { name: "3" })).toBeTruthy();
  }
});

it("continues an empty index batch, keeps loaded history on failure, and retries the requested page", async () => {
  const first = { id: "first" } as TradeAction;
  const last = { id: "last" } as TradeAction;
  let failLastPage = true;
  fetchPage.mockImplementation(({ cursor }: { cursor?: string }) => {
    if (cursor === undefined) return { tradeActions: [], nextCursor: "empty" };
    if (cursor === "empty") return { tradeActions: [first], nextCursor: "first" };
    if (failLastPage) throw new Error("Unavailable");
    return { tradeActions: [last] };
  });
  let latest: ReturnType<typeof useTradeHistory> | undefined;
  function History() {
    latest = useTradeHistory(42161, { account: "owner", pageSize: 100 });
    return null;
  }
  render(
    <SWRConfig value={SWR_TEST_CONFIG}>
      <History />
    </SWRConfig>
  );

  await waitFor(() => expect(latest?.hasMorePages).toBe(true));
  expect(latest?.tradeActions).toEqual([]);

  await act(async () => latest?.setPageIndex(2));
  await waitFor(() => expect(latest?.tradeActions).toEqual([first]));

  await act(async () => latest?.setPageIndex(3));
  await waitFor(() => expect(latest?.error?.message).toBe("Unavailable"));
  expect(latest?.tradeActions).toEqual([first]);

  failLastPage = false;
  act(() => latest?.retry?.());
  await waitFor(() => expect(latest?.tradeActions).toEqual([first, last]));
  expect(latest?.hasMorePages).toBe(false);
  expect(latest?.error).toBeUndefined();
});

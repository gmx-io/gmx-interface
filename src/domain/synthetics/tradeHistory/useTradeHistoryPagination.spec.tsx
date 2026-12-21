import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { SWRConfig } from "swr";
import { afterEach, expect, it, vi } from "vitest";

import { SOLANA_NETWORK_ID } from "config/chains";
import type { TradeAction } from "sdk/utils/tradeHistory/types";

import { BottomTablePagination } from "components/Pagination/BottomTablePagination";
import usePagination from "components/Pagination/usePagination";
import { usePrefetchTradeHistory } from "components/TradeHistory/usePrefetchTradeHistory";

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
vi.mock("lib/indexers", () => ({ getEvmEnvioGraphClient: () => undefined }));
vi.mock("domain/gmsol/tradeHistory/fetchGmsolTradeActions", () => ({ fetchGmsolTradeActions: fetchPage }));

const SWR_TEST_CONFIG = { provider: () => new Map(), shouldRetryOnError: false, revalidateOnFocus: false };
const SWR_REFRESH_TEST_CONFIG = { ...SWR_TEST_CONFIG, dedupingInterval: 0 };

afterEach(cleanup);

function PaginatedHistory({
  account = "owner",
  fromTxTimestamp,
  refreshInterval,
  pagesAhead = 1,
}: {
  account?: string;
  fromTxTimestamp?: number;
  refreshInterval?: number;
  pagesAhead?: number;
}) {
  const history = useTradeHistory(42161, { account, pageSize: 100, fromTxTimestamp, refreshInterval });
  const { currentPage, currentData, pageCount, setCurrentPage } = usePagination(
    JSON.stringify([account, fromTxTimestamp]),
    history.tradeActions,
    2
  );
  usePrefetchTradeHistory({ enabled: true, currentPage, pageCount, history, pagesAhead });

  return (
    <>
      <div data-testid="rows">{currentData.map(({ id }) => id).join(",")}</div>
      {history.error && <button onClick={history.retry}>Retry</button>}
      <BottomTablePagination page={currentPage} pageCount={pageCount} onPageChange={setCurrentPage} />
    </>
  );
}

function deferBatch() {
  let resolve!: (page: { tradeActions: { id: string }[]; nextCursor?: string }) => void;
  const promise = new Promise<Parameters<typeof resolve>[0]>((done) => (resolve = done));
  return { promise, resolve };
}

it("buffers older pages before navigation and stops once the reader has enough pages ahead", async () => {
  const older = deferBatch();
  const oldest = deferBatch();
  fetchPage.mockReset().mockImplementation(({ cursor }) => {
    if (cursor === "older") return older.promise;
    if (cursor === "oldest") return oldest.promise;
    return { tradeActions: "abcdefgh".split("").map((id) => ({ id })), nextCursor: "older" };
  });
  const view = render(
    <SWRConfig value={SWR_TEST_CONFIG}>
      <PaginatedHistory pagesAhead={4} />
    </SWRConfig>
  );

  await view.findByText("a,b");
  await act(async () => {
    await Promise.resolve();
  });
  await waitFor(() => expect(fetchPage.mock.calls.filter(([key]) => key.cursor === "older")).toHaveLength(1));
  expect(view.getByTestId("rows").textContent).toBe("a,b");
  expect(fetchPage.mock.calls).toHaveLength(2);
  await act(async () =>
    older.resolve({
      tradeActions: "ijklmnop".split("").map((id) => ({ id })),
      nextCursor: "oldest",
    })
  );
  expect(fetchPage.mock.calls).toHaveLength(2);
  fireEvent.click(view.getByRole("button", { name: "3" }));
  expect(fetchPage.mock.calls).toHaveLength(2);
  fireEvent.click(view.getByRole("button", { name: "Next" }));
  await waitFor(() => expect(fetchPage.mock.calls.filter(([key]) => key.cursor === "oldest")).toHaveLength(1));
  expect(view.getByTestId("rows").textContent).toBe("g,h");
  fireEvent.click(view.getAllByRole("button")[0]);
  await act(async () => oldest.resolve({ tradeActions: [{ id: "q" }] }));
  expect(view.getByTestId("rows").textContent).toBe("a,b");
  expect(fetchPage.mock.calls).toHaveLength(3);
});

it("prefetches at the penultimate page, continues through sparse batches, and unlocks Next after retry", async () => {
  const empty = deferBatch();
  let failLastPage = true;
  fetchPage.mockClear().mockImplementation(({ cursor }) => {
    if (!cursor) return { tradeActions: "abcdefg".split("").map((id) => ({ id })), nextCursor: "empty" };
    if (cursor === "empty") return empty.promise;
    if (cursor === "sparse") return { tradeActions: [{ id: "h" }], nextCursor: "last" };
    if (failLastPage) throw new Error("Unavailable");
    return { tradeActions: [{ id: "i" }] };
  });
  const view = render(
    <SWRConfig value={SWR_TEST_CONFIG}>
      <PaginatedHistory />
    </SWRConfig>
  );
  const rows = view.getByTestId("rows");
  fireEvent.click(await view.findByRole("button", { name: "2" }));
  expect(fetchPage.mock.calls.some(([key]) => key.cursor)).toBe(false);
  fireEvent.click(view.getByRole("button", { name: "3" }));
  await waitFor(() => expect(fetchPage.mock.calls.filter(([key]) => key.cursor === "empty")).toHaveLength(1));
  fireEvent.click(view.getByRole("button", { name: "Next" }));
  expect(rows.textContent).toBe("g");
  expect(view.getByRole("button", { name: "Next" })).toHaveProperty("disabled", true);
  await act(async () => empty.resolve({ tradeActions: [], nextCursor: "sparse" }));

  const retry = await view.findByRole("button", { name: "Retry" });
  expect(rows.textContent).toBe("g,h");
  expect(view.queryByRole("button", { name: "5" })).toBeNull();

  expect(fetchPage.mock.calls.filter(([key]) => !key.cursor)).toHaveLength(1);

  failLastPage = false;
  await act(async () => fireEvent.click(retry));
  expect(rows.textContent).toBe("g,h");
  expect(view.getByRole("button", { name: "4" }).getAttribute("aria-current")).toBe("page");
  fireEvent.click(view.getByRole("button", { name: "Next" }));
  expect(rows.textContent).toBe("i");
  expect(view.getByRole("button", { name: "Next" })).toHaveProperty("disabled", true);
  expect(view.queryAllByRole("button")).toHaveLength(7);
  expect(fetchPage.mock.calls.filter(([key]) => !key.cursor)).toHaveLength(1);
});

it("uses the loaded tail as an edge and continues fetching older Solana pages", async () => {
  fetchPage.mockClear().mockImplementation(({ cursor }) =>
    cursor
      ? { tradeActions: [{ id: "g" }, { id: "h" }], nextCursor: undefined }
      : {
          tradeActions: "abcdef".split("").map((id) => ({ id })),
          nextCursor: "older",
        }
  );

  const view = render(
    <SWRConfig value={SWR_TEST_CONFIG}>
      <PaginatedHistory />
    </SWRConfig>
  );

  await waitFor(() => expect(view.getByRole("button", { name: "3" })).toBeTruthy());
  const buttons = view.getAllByRole("button");
  fireEvent.click(buttons.at(-1)!);

  expect(view.getByTestId("rows").textContent).toBe("e,f");
  await waitFor(() => expect(view.getByRole("button", { name: "4" })).toBeTruthy());
  expect(view.getByRole("button", { name: "3" }).getAttribute("aria-current")).toBe("page");
  fireEvent.click(view.getByRole("button", { name: "Next" }));
  expect(view.getByTestId("rows").textContent).toBe("g,h");
  expect(view.getAllByRole("button").at(-1)).toHaveProperty("disabled", true);
  fireEvent.click(view.getAllByRole("button")[0]);
  expect(view.getByTestId("rows").textContent).toBe("a,b");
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

it.each(["page", "account", "date filter"])(
  "preserves the user's %s selection when a cursor completes",
  async (change) => {
    const older = deferBatch();
    fetchPage.mockClear().mockImplementation(({ account, cursor, fromTxTimestamp }) => {
      if (account === "other" || fromTxTimestamp) return { tradeActions: [{ id: "other" }] };
      if (cursor) return older.promise;
      return { tradeActions: "abcdef".split("").map((id) => ({ id })), nextCursor: "older" };
    });
    const view = render(
      <SWRConfig value={SWR_TEST_CONFIG}>
        <PaginatedHistory />
      </SWRConfig>
    );
    fireEvent.click(await view.findByRole("button", { name: "2" }));
    await waitFor(() => expect(fetchPage.mock.calls.filter(([key]) => key.cursor === "older")).toHaveLength(1));
    if (change === "page") {
      fireEvent.click(view.getByRole("button", { name: "Previous" }));
    } else {
      view.rerender(
        <SWRConfig value={SWR_TEST_CONFIG}>
          <PaginatedHistory
            account={change === "account" ? "other" : "owner"}
            fromTxTimestamp={change === "date filter" ? 100 : undefined}
          />
        </SWRConfig>
      );
    }
    await act(async () => older.resolve({ tradeActions: [{ id: "g" }] }));
    expect(view.getByTestId("rows").textContent).toBe(change === "page" ? "a,b" : "other");
  }
);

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

it("refreshes cached Solana history after the index adds a fill", async () => {
  let ids = ["old"];
  fetchPage.mockReset().mockImplementation(() => ({ tradeActions: ids.map((id) => ({ id })) }));
  const view = render(
    <SWRConfig value={SWR_REFRESH_TEST_CONFIG}>
      <PaginatedHistory refreshInterval={20} />
    </SWRConfig>
  );
  await waitFor(() => expect(view.getByTestId("rows").textContent).toBe("old"));
  ids = ["new", "old"];
  await waitFor(() => expect(view.getByTestId("rows").textContent).toBe("new,old"));
});

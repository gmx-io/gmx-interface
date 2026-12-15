import { act, render, waitFor } from "@testing-library/react";
import { SWRConfig } from "swr";
import { expect, it, vi } from "vitest";

import { SOLANA_NETWORK_ID } from "config/chains";
import type { TradeAction } from "sdk/utils/tradeHistory/types";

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

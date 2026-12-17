import { act, cleanup, render, waitFor } from "@testing-library/react";
import { SWRConfig } from "swr";
import { afterEach, expect, it, vi } from "vitest";

import { fetchSolanaWalletState } from "lib/solana/balances";

import { useGmsolWalletBalances } from "../useGmsolWalletBalances";

vi.mock("config/ab", () => ({ getIsSolanaNetworkEnabled: () => true }));
vi.mock("lib/chains", () => ({ useChainId: () => ({ networkId: -501 }) }));
vi.mock("lib/solana/balances", () => ({ fetchSolanaWalletState: vi.fn() }));
afterEach(cleanup);

it("revokes spendable balances after manual refresh failure and recovers at the execution floor TRD-116", async () => {
  let floor = 100n;
  let slot = 200n;
  let offline = false;
  vi.mocked(fetchSolanaWalletState).mockImplementation(async ({ readOptions }) => {
    if (offline) throw new Error("RPC offline");
    readOptions?.onContext?.({ minSlot: slot, maxSlot: slot });
    return { balances: { mint: 100n }, initializedTokenMints: ["mint"] };
  });
  const cache = new Map();
  let balances!: ReturnType<typeof useGmsolWalletBalances>;
  function Consumer() {
    balances = useGmsolWalletBalances("qualified-owner", () => floor);
    return null;
  }
  const config = { provider: () => cache, dedupingInterval: 0 };
  const tree = () => (
    <SWRConfig value={config}>
      <Consumer />
    </SWRConfig>
  );
  const view = render(tree());
  await waitFor(() => expect(balances.data?.mint).toBe(100n));
  expect(balances.initializedTokenMints).toEqual(["mint"]);
  offline = true;
  await act(async () => {
    await balances.mutate();
  });
  expect(balances.data).toBeUndefined();
  expect(balances.initializedTokenMints).toBeUndefined();
  expect(balances.error?.message).toBe("RPC offline");
  offline = false;
  floor = 300n;
  view.rerender(tree());
  await act(async () => {
    await balances.mutate();
  });
  expect(balances.error).toBeDefined();
  expect(vi.mocked(fetchSolanaWalletState).mock.calls.at(-1)?.[0].readOptions?.minContextSlot).toBe(300n);
  expect(balances.data).toBeUndefined();
  expect(balances.initializedTokenMints).toBeUndefined();
  slot = 300n;
  await act(async () => {
    await balances.mutate();
  });
  expect(balances.data?.mint).toBe(100n);
  expect(balances.initializedTokenMints).toEqual(["mint"]);
  expect(balances.error).toBeUndefined();
});

it("binds retained pool refreshes to their owner after switching wallets or unmounting TRD-116", async () => {
  const amounts: Record<string, bigint> = { "refresh-owner-a": 100n, "refresh-owner-b": 200n };
  vi.mocked(fetchSolanaWalletState).mockImplementation(async ({ owner, readOptions }) => {
    readOptions?.onContext?.({ minSlot: 1000n, maxSlot: 1000n });
    return { balances: { mint: amounts[owner] }, initializedTokenMints: ["mint"] };
  });
  const cache = new Map();
  const config = { provider: () => cache, dedupingInterval: 2000 };
  const minimum = () => 100n;
  let balances!: ReturnType<typeof useGmsolWalletBalances>;
  function Consumer({ owner }: { owner: string }) {
    balances = useGmsolWalletBalances(owner, minimum);
    return null;
  }
  const tree = (owner: string, mounted = true) => (
    <SWRConfig value={config}>{mounted && <Consumer owner={owner} />}</SWRConfig>
  );
  const view = render(tree("refresh-owner-a"));
  await waitFor(() => expect(balances.data?.mint).toBe(100n));
  const refreshA = balances.refetch;
  view.rerender(tree("refresh-owner-b"));
  await waitFor(() => expect(balances.data?.mint).toBe(200n));
  amounts["refresh-owner-a"] = 90n;
  amounts["refresh-owner-b"] = 190n;
  await act(async () => {
    await refreshA();
  });
  expect(balances.data?.mint).toBe(200n);
  view.rerender(tree("refresh-owner-a"));
  await waitFor(() => expect(balances.data?.mint).toBe(90n));
  view.rerender(tree("refresh-owner-a", false));
  amounts["refresh-owner-a"] = 80n;
  await act(async () => {
    await refreshA();
  });
  view.rerender(tree("refresh-owner-a"));
  expect(balances.data?.mint).toBe(80n);
  view.unmount();
});

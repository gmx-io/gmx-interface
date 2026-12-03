import { act, cleanup, render, waitFor } from "@testing-library/react";
import { SWRConfig } from "swr";
import { afterEach, expect, it, vi } from "vitest";

import { fetchSolanaBalances } from "lib/solana/balances";

import { useGmsolWalletBalances } from "../useGmsolWalletBalances";

vi.mock("config/ab", () => ({ getIsSolanaNetworkEnabled: () => true }));
vi.mock("lib/chains", () => ({ useChainId: () => ({ networkId: -501 }) }));
vi.mock("lib/solana/balances", () => ({ fetchSolanaBalances: vi.fn() }));
afterEach(cleanup);

it("revokes spendable balances after manual refresh failure and recovers at the execution floor TRD-116", async () => {
  let floor = 100n;
  let slot = 200n;
  let offline = false;
  vi.mocked(fetchSolanaBalances).mockImplementation(async ({ readOptions }) => {
    if (offline) throw new Error("RPC offline");
    readOptions?.onContext?.({ minSlot: slot, maxSlot: slot });
    return { mint: 100n };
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
  offline = true;
  await act(async () => {
    await balances.mutate();
  });
  expect(balances.data).toBeUndefined();
  expect(balances.error?.message).toBe("RPC offline");
  offline = false;
  floor = 300n;
  view.rerender(tree());
  await act(async () => {
    await balances.mutate();
  });
  expect(balances.error).toBeDefined();
  expect(vi.mocked(fetchSolanaBalances).mock.calls.at(-1)?.[0].readOptions?.minContextSlot).toBe(300n);
  expect(balances.data).toBeUndefined();
  slot = 300n;
  await act(async () => {
    await balances.mutate();
  });
  expect(balances.data?.mint).toBe(100n);
  expect(balances.error).toBeUndefined();
});

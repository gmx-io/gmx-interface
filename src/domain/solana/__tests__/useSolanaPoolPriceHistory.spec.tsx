import { act, cleanup, render, waitFor } from "@testing-library/react";
import { SWRConfig } from "swr";
import { afterEach, expect, it, vi } from "vitest";

import { ARBITRUM, SOLANA_NETWORK_ID } from "config/chains";

import { useSolanaPoolPriceHistory } from "../useSolanaPoolPriceHistory";

const state = vi.hoisted(() => ({ networkId: 0, enabled: true, fetchPerformance: vi.fn(), fetchPrices: vi.fn() }));
vi.mock("lib/chains", () => ({ useChainId: () => ({ networkId: state.networkId }) }));
vi.mock("config/ab", () => ({ getIsSolanaNetworkEnabled: () => state.enabled }));
vi.mock("domain/gmsol/pools/fetchPoolPriceHistory", () => ({
  fetchGmsolPoolPerformance: state.fetchPerformance,
  fetchGmsolGmPriceSnapshots: state.fetchPrices,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("keeps late results scoped to their pool, benchmark and window and disables reads off Solana", async () => {
  state.networkId = SOLANA_NETWORK_ID;
  state.enabled = true;
  let complete!: (value: { annualized: bigint; snapshots: [] }) => void;
  state.fetchPerformance.mockImplementationOnce(() => new Promise((resolve) => (complete = resolve)));
  state.fetchPerformance.mockResolvedValue({ annualized: 0n, snapshots: [] });
  const cache = new Map();
  const config = { provider: () => cache, dedupingInterval: 0 };
  function Probe({ mint, benchmark }: { mint: string; benchmark: string }) {
    const { performance } = useSolanaPoolPriceHistory({
      performanceMint: mint,
      benchmarkMarket: benchmark,
      isGlv: true,
      timeRange: "30d",
    });
    return <span>{performance.data?.annualized?.toString() ?? "unknown"}</span>;
  }
  const ui = (mint: string, benchmark: string) => (
    <SWRConfig value={config}>
      <Probe mint={mint} benchmark={benchmark} />
    </SWRConfig>
  );
  const view = render(ui("vault-a", "a"));
  await waitFor(() => expect(complete).toBeTypeOf("function"));
  view.rerender(ui("vault-b", "b"));
  await waitFor(() => expect(view.container.textContent).toBe("0"));
  await act(async () => complete({ annualized: 100n, snapshots: [] }));
  expect(view.container.textContent).toBe("0");
  state.networkId = ARBITRUM;
  view.rerender(ui("vault-b", "b"));
  expect(view.container.textContent).toBe("unknown");
  state.networkId = SOLANA_NETWORK_ID;
  state.enabled = false;
  view.rerender(ui("vault-c", "c"));
  expect(view.container.textContent).toBe("unknown");
  expect(state.fetchPerformance).toHaveBeenCalledTimes(2);
  expect(state.fetchPrices).not.toHaveBeenCalled();
});

import { act, cleanup, render } from "@testing-library/react";
import { SWRConfig } from "swr";
import { afterEach, expect, it, vi } from "vitest";

import { ARBITRUM, SOLANA_NETWORK_ID } from "config/chains";

import { useSolanaPoolAprHistory } from "../useSolanaPoolAprHistory";

const state = vi.hoisted(() => ({ networkId: 0, enabled: true, fetch: vi.fn() }));
vi.mock("lib/chains", () => ({ useChainId: () => ({ networkId: state.networkId }) }));
vi.mock("config/ab", () => ({ getIsSolanaNetworkEnabled: () => state.enabled }));
vi.mock("domain/gmsol/pools/fetchPoolFeeMetrics", () => ({ fetchGmsolPoolAprHistory: state.fetch }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("does not show a late previous pool response and clears data when leaving Solana or disabling the feature", async () => {
  state.networkId = SOLANA_NETWORK_ID;
  state.enabled = true;
  let finishFirst!: (value: { snapshotTimestamp: number; apr: bigint; apy: bigint }[]) => void;
  state.fetch.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishFirst = resolve;
      })
  );
  state.fetch.mockResolvedValue([{ snapshotTimestamp: 100, apr: 2n, apy: 3n }]);
  function Probe({ mint }: { mint: string }) {
    const { data } = useSolanaPoolAprHistory(mint, false, 0, 100);
    return <span>{data?.[0]?.apr?.toString() ?? "unknown"}</span>;
  }
  const cache = new Map();
  const config = { provider: () => cache, dedupingInterval: 0 };
  const ui = (mint: string) => (
    <SWRConfig value={config}>
      <Probe mint={mint} />
    </SWRConfig>
  );
  const view = render(ui("first"));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(state.fetch).toHaveBeenCalledTimes(1);
  await act(async () => {
    view.rerender(ui("second"));
  });
  expect(view.container.textContent).toBe("2");
  await act(async () => {
    finishFirst([{ snapshotTimestamp: 99, apr: 1n, apy: 1n }]);
  });
  expect(view.container.textContent).toBe("2");
  state.networkId = ARBITRUM;
  await act(async () => {
    view.rerender(ui("second"));
  });
  expect(view.container.textContent).toBe("unknown");
  state.networkId = SOLANA_NETWORK_ID;
  state.enabled = false;
  await act(async () => {
    view.rerender(ui("third"));
  });
  expect(view.container.textContent).toBe("unknown");
  expect(state.fetch).toHaveBeenCalledTimes(2);
});

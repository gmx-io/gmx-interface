import { render, waitFor } from "@testing-library/react";
import { SWRConfig } from "swr";
import { expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import { getTokenBySymbol } from "sdk/configs/tokens";

import { use24hPriceDeltaMap } from "./use24hPriceDeltaMap";

const keeper = vi.hoisted(() => ({
  url: "https://keeper",
  fetch24hPrices: async () => [{ tokenSymbol: "ETH", open: 100, close: 110, high: 0, low: 0 }],
}));

vi.mock("lib/oracleKeeperFetcher/useOracleKeeperFetcher", () => ({ useOracleKeeperFetcher: () => keeper }));
vi.mock("lib/chains", () => ({ useChainId: () => ({ networkId: 42161 }) }));
vi.mock("context/SyntheticsStateContext/utils", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSelector: () => undefined,
}));

const WETH = getTokenBySymbol(ARBITRUM, "WETH").address;
const SWR_CONFIG = { provider: () => new Map(), dedupingInterval: 0 };

it("keeps the 24h change when the keeper server switches", async () => {
  let deltas: ReturnType<typeof use24hPriceDeltaMap>;
  function Probe() {
    deltas = use24hPriceDeltaMap(ARBITRUM, [WETH]);
    return null;
  }
  const tree = () => (
    <SWRConfig value={SWR_CONFIG}>
      <Probe />
    </SWRConfig>
  );
  const { rerender } = render(tree());
  await waitFor(() => expect(deltas![WETH]?.deltaPercentageStr).toBe("+10.00%"));

  keeper.url = "https://keeper-fallback";
  rerender(tree());
  expect(deltas![WETH]?.deltaPercentageStr).toBe("+10.00%");
});

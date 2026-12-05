import { describe, expect, it } from "vitest";

import { ARBITRUM, AVALANCHE } from "configs/chains";
import { getExpressExtraExecutionFeeBufferBps } from "configs/express";

describe("getExpressExtraExecutionFeeBufferBps", () => {
  it.each([
    { name: "Arbitrum at the usual 0.02 gwei", chainId: ARBITRUM, gasPrice: 20_000_000n, bps: 20000n },
    {
      name: "Arbitrum at 0.1 gwei, +200% is right at the +0.2 gwei cap",
      chainId: ARBITRUM,
      gasPrice: 100_000_000n,
      bps: 20000n,
    },
    { name: "Arbitrum at 0.4 gwei, capped at +0.2 gwei", chainId: ARBITRUM, gasPrice: 400_000_000n, bps: 5000n },
    { name: "Arbitrum at 1.4 gwei, capped at +0.2 gwei", chainId: ARBITRUM, gasPrice: 1_400_000_000n, bps: 1428n },
    { name: "Arbitrum at 3 gwei, at least the usual 10%", chainId: ARBITRUM, gasPrice: 3_000_000_000n, bps: 1000n },
    { name: "Avalanche keeps the usual 10%", chainId: AVALANCHE, gasPrice: 20_000_000_000n, bps: 1000n },
  ])("$name", ({ chainId, gasPrice, bps }) => {
    expect(getExpressExtraExecutionFeeBufferBps(chainId, gasPrice)).toBe(bps);
  });
});

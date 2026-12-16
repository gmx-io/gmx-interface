import assert from "node:assert/strict";
import { test } from "node:test";

import { maxPositionImpactFactorKey } from "../../../sdk/src/configs/dataStore";
import {
  exitImpactFactorReads,
  exitMarketSide,
  getExitImpactUsd,
  pendingImpactRejection,
  rankExitCandidates,
} from "./liquidationSelection";

test("exit candidates follow the heavier side in the market's configured units", () => {
  const market = {
    maxPositionImpactFactorPositive: 1n,
    positionImpactFactorPositive: 1n,
    useOpenInterestInTokensForBalance: true,
    longInterestInTokens: 2n,
    shortInterestInTokens: 1n,
    longInterestUsd: 90n,
    shortInterestUsd: 100n,
  };
  for (const [changes, side] of [
    [{}, "long"],
    [{ useOpenInterestInTokensForBalance: false }, "short"],
    [{ longInterestInTokens: 1n }, undefined],
    [{ positionImpactFactorPositive: 0n }, undefined],
    [{ maxPositionImpactFactorPositive: 0n }, undefined],
  ] as const)
    assert.equal(exitMarketSide({ ...market, ...changes }), side);
});

test("exit candidates rank by negative pending impact per token and keep unread candidates last", () => {
  const rows = [100, 1, 10, 10, 30].map((sizeInTokens, id) => ({ sizeInTokens, id }));
  const ranked = rankExitCandidates(rows, [-10n, undefined, -4n, 0n, 2n]);
  assert.deepEqual(
    ranked.map((r) => r.id),
    [2, 0, 1]
  );
});

test("the pending impact floor uses token size and the oracle maximum for negative impact", () => {
  for (const [pendingImpactAmount, maxPrice, expected] of [
    [0n, 100n, "non-negative pending impact"],
    [-2n, 100n, "pending impact at most 2 bp"],
    [-1n, 100n, "pending impact at most 2 bp"],
    [-3n, 100n, undefined],
    [-2n, 101n, undefined],
  ] as const) {
    const position = { sizeInUsd: 1_000_000n, sizeInTokens: 10_000n, pendingImpactAmount };
    assert.equal(pendingImpactRejection(position, { mark: 100n, maxPrice }), expected);
  }
});

test("effective exit impact uses the DataStore cap for each sign", () => {
  const market = "0x0000000000000000000000000000000000000001";
  const caps = new Map([
    [maxPositionImpactFactorKey(market, false), 8n * 10n ** 28n],
    [maxPositionImpactFactorKey(market, true), 3n * 10n ** 28n],
  ]);
  const impactFactors = exitImpactFactorReads(market, market).map((call) => caps.get(call.args[0])!);
  // Size $1,000, negative cap $80, positive cap $30.
  for (const [pending, exit, expected] of [
    [-60n, 50n, 30n],
    [-100n, 50n, 10n],
    [-10n, 50n, 10n],
    [10n, 50n, 0n],
    [-60n, -5n, 0n],
  ] as const) {
    assert.equal(
      getExitImpactUsd({
        proportionalPendingImpactUsd: pending,
        priceImpactUsd: exit,
        sizeInUsd: 1000n,
        impactFactors,
      }),
      expected
    );
  }
});

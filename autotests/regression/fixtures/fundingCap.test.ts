import assert from "node:assert/strict";
import { test } from "node:test";

import { fundingBreach, recheckFundingCaps } from "./fundingCap";

test("funding uses the paying side's maximum and can equal it", () => {
  const market = {
    longsPayShorts: true,
    fundingFactorPerSecond: "15",
    maxFundingFactorPerSecondLong: "10",
    maxFundingFactorPerSecondShort: "20",
  };
  assert.deepEqual(fundingBreach(market), { key: "maxFundingFactorPerSecondLong", funding: 15n });
  assert.equal(fundingBreach({ ...market, longsPayShorts: false }), undefined);
  assert.equal(fundingBreach({ ...market, fundingFactorPerSecond: "10" }), undefined);
  assert.deepEqual(fundingBreach({ ...market, longsPayShorts: false, fundingFactorPerSecond: "21" }), {
    key: "maxFundingFactorPerSecondShort",
    funding: 21n,
  });
});

const stale = {
  longsPayShorts: true,
  fundingFactorPerSecond: "20",
  maxFundingFactorPerSecondLong: "10",
  maxFundingFactorPerSecondShort: "12",
};
const breach = { address: "market", ...fundingBreach(stale)! };
const snapshot = (changes: Partial<typeof stale> = {}) => new Map([["market", { ...stale, ...changes }]]);

test("a cap decrease waits through stale reads until funding reaches the new maximum", async () => {
  let reads = 0;
  await recheckFundingCaps(
    [{ ...breach, onChainCap: 10n }],
    async () => (++reads < 3 ? snapshot() : snapshot({ fundingFactorPerSecond: "10" })),
    200
  );
  assert.equal(reads, 3);
});

test("persistent funding above the paying side's maximum fails, including 11 against 10", async () => {
  for (const rate of ["20", "11"]) {
    const market = { ...stale, fundingFactorPerSecond: rate };
    const check = { address: "market", ...fundingBreach(market)!, onChainCap: 10n };
    await assert.rejects(
      recheckFundingCaps([check], async () => snapshot(market), 10),
      /market: maxFundingFactorPerSecondLong/
    );
  }
});

test("a cap increase must cover the original rate and the latest paying side's funding", async () => {
  const increased = { ...breach, onChainCap: 20n };
  await assert.rejects(
    recheckFundingCaps([increased], async () => snapshot({ fundingFactorPerSecond: "9" }), 10),
    /market: maxFundingFactorPerSecondLong/
  );
  const updated = { longsPayShorts: false, maxFundingFactorPerSecondLong: "20" };
  await assert.rejects(
    recheckFundingCaps([increased], async () => snapshot(updated), 10),
    /market: maxFundingFactorPerSecondShort/
  );
  await recheckFundingCaps([increased], async () => snapshot({ ...updated, fundingFactorPerSecond: "12" }), 10);
});

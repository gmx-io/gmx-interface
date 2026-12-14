import assert from "node:assert/strict";
import { test } from "node:test";

import { fundingBreach } from "./fundingCap";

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

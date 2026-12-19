import assert from "node:assert/strict";
import { test } from "node:test";
import { parseUnits } from "viem";
import { arbitrum } from "viem/chains";

import { maxPositionImpactFactorKey } from "../../../sdk/src/configs/dataStore";
import { MARKETS } from "../../../sdk/src/configs/markets";
import { findLiquidationBoundary, type BoundaryScan } from "./liquidationBoundary";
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

test("the exit bracket selects with headroom and checks the displayed price on the refreshed block", async () => {
  const market = MARKETS[arbitrum.id]["0x70d95587d40A2caf56bd97485aB3Eec10Bee6336"];
  const position = {
    marketAddress: market.marketTokenAddress,
    collateralTokenAddress: market.shortTokenAddress,
    isLong: true,
    contractKey: "0x" + "ab".repeat(32),
  };
  const usd = (value: string) => parseUnits(value, 30);
  const prices = (mark: string) => ({
    [market.indexTokenAddress]: { minPrice: usd(mark), maxPrice: usd(mark) },
    [market.shortTokenAddress]: { minPrice: usd("1"), maxPrice: usd("1") },
  });

  // One ETH. The selection boundary is $750, with a $0.085 tolerance.
  let selectionShift = usd("0.255");
  let displayedShift = usd("0.33");
  let pending = -(10n ** 16n);
  const currentPrices = prices("1200");
  const calls: { blockNumber: bigint; quotes: bigint[] }[] = [];
  type Call = { functionName: string; args: unknown[] };
  const rpc = {
    async multicall({ blockNumber, contracts }: { blockNumber: bigint; contracts: Call[] }) {
      assert([1n, 2n].includes(blockNumber));
      const first = contracts[0];
      const selecting = blockNumber === 1n;
      const quote = (arg: unknown) => (arg as { indexTokenPrice: { min: bigint } }).indexTokenPrice.min * 10n ** 18n;
      if (first.functionName === "isPositionLiquidatable") {
        const quotes = contracts.map((call) => quote(call.args[4]));
        calls.push({ blockNumber, quotes });
        return quotes.map((p) => [
          p < usd(selecting ? "750" : "800"),
          "",
          {
            remainingCollateralUsd: p - usd(selecting ? "740" : "790"),
            minCollateralUsd: usd("10"),
            minCollateralUsdForLeverage: 0n,
          },
        ]);
      }
      assert.equal(first.functionName, "getPositionInfo");
      const p = quote(first.args[3]);
      if (
        contracts.length === 3 &&
        contracts[2].args[0] === maxPositionImpactFactorKey(market.marketTokenAddress, true)
      ) {
        assert.equal(p, usd(selecting ? "750" : "800"));
        return [
          {
            executionPriceResult: {
              proportionalPendingImpactUsd: (pending * p) / 10n ** 18n,
              priceImpactUsd: selecting ? selectionShift : displayedShift,
            },
          },
          usd("1"),
          usd("1"),
        ];
      }
      assert.equal(p, usd(selecting ? "1000" : "1200"));
      return [
        {
          position: {
            numbers: {
              sizeInUsd: usd("1000"),
              sizeInTokens: 10n ** 18n,
              pendingImpactAmount: pending,
              borrowingFactor: 0n,
              fundingFeeAmountPerSize: 0n,
            },
          },
          fees: { borrowing: { borrowingFeeUsd: selecting ? 0n : usd("0.07") }, funding: { fundingFeeAmount: 0n } },
        },
        0n,
        0n,
      ];
    },
  } as unknown as BoundaryScan["rpc"];
  const scan: BoundaryScan = {
    chainId: arbitrum.id,
    blockNumber: 1n,
    prices: prices("1000"),
    rpc,
    probeRpc: rpc,
    url: "",
    reject: () => undefined,
    rejections: {},
    refresh: async () => ({ blockNumber: 2n, rpc, prices: currentPrices }),
  };
  const select = () => findLiquidationBoundary(scan, position, "liquidationExitImpact");
  assert.equal(await select(), undefined);
  selectionShift += 1n;
  const boundary = await select();
  assert(boundary);
  // On block 2 the new fees exceed the selection cap.
  const bracket = await boundary.readBracket(usd("800"));
  assert.equal(bracket.snapshot.blockNumber, 2n);
  assert.equal(bracket.delta, usd("0.16"));
  assert.deepEqual(bracket.states, [true, false]);
  assert.deepEqual(
    calls.filter(({ blockNumber }) => blockNumber === 2n),
    [{ blockNumber: 2n, quotes: [usd("799.84"), usd("800.16")] }]
  );
  displayedShift = usd("0.32");
  await assert.rejects(boundary.readBracket(usd("800")), /must exceed twice/);
  pending = 0n;
  await assert.rejects(boundary.readBracket(usd("800")), /Exit shift 0 must exceed twice/);
  await assert.rejects(boundary.readBracket(1n), /Displayed price must exceed/);
  delete currentPrices[market.indexTokenAddress];
  await assert.rejects(boundary.readBracket(usd("800")), /LIVE_DATA_UNAVAILABLE: .* at block 2: missing price/);

  const ordinary = await findLiquidationBoundary(scan, position, "liquidationBoundary");
  assert(ordinary);
  assert.equal((await ordinary.readBracket(usd("750"))).snapshot.blockNumber, 1n);
});

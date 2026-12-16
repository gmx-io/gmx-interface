import type { Address } from "viem";
import { abis } from "../../../sdk/src/abis";
import { maxPositionImpactFactorKey } from "../../../sdk/src/configs/dataStore";
import { bigMath } from "../../../sdk/src/utils/bigmath";
import type { RawMarketInfo } from "../../../sdk/src/utils/markets/types";
import { applyFactor } from "../../../sdk/src/utils/numbers/utils";

type MarketBalance = Pick<
  RawMarketInfo,
  | "positionImpactFactorPositive"
  | "maxPositionImpactFactorPositive"
  | "useOpenInterestInTokensForBalance"
  | "longInterestInTokens"
  | "shortInterestInTokens"
  | "longInterestUsd"
  | "shortInterestUsd"
>;

export function exitMarketSide(market: MarketBalance) {
  if (market.maxPositionImpactFactorPositive <= 0n || market.positionImpactFactorPositive <= 0n) return;
  const imbalance = market.useOpenInterestInTokensForBalance
    ? market.longInterestInTokens - market.shortInterestInTokens
    : market.longInterestUsd - market.shortInterestUsd;
  if (imbalance > 0n) return "long";
  if (imbalance < 0n) return "short";
}

export function rankExitCandidates<T extends Record<string, string | number>>(
  rows: T[],
  amounts: (bigint | undefined)[]
) {
  return rows
    .flatMap((row, i) => {
      const pending = amounts[i];
      if (pending !== undefined && pending >= 0n) return [];
      const size = BigInt(row.sizeInTokens);
      const priority = pending !== undefined && size > 0n ? (-pending * 10n ** 30n) / size : 0n;
      return [{ row, priority }];
    })
    .sort((a, b) => (a.priority > b.priority ? -1 : a.priority < b.priority ? 1 : 0))
    .map(({ row }) => row);
}

export function pendingImpactRejection(
  position: { pendingImpactAmount: bigint; sizeInTokens: bigint },
  prices: { mark: bigint; maxPrice: bigint }
) {
  if (position.pendingImpactAmount >= 0n) return "non-negative pending impact";
  // Negative pending impact is priced at the oracle maximum, even for a long marked at the minimum.
  if (-position.pendingImpactAmount * 10_000n * prices.maxPrice <= 2n * position.sizeInTokens * prices.mark)
    return "pending impact at most 2 bp";
}

export function exitImpactFactorReads(market: string, dataStore: Address) {
  const read = (positive: boolean) =>
    ({
      address: dataStore,
      abi: abis.DataStore,
      functionName: "getUint",
      args: [maxPositionImpactFactorKey(market, positive)],
    }) as const;
  return [read(false), read(true)] as const;
}

export function getExitImpactUsd({
  proportionalPendingImpactUsd: pending,
  priceImpactUsd: exit,
  sizeInUsd,
  impactFactors: [negativeFactor, positiveFactor],
}: {
  proportionalPendingImpactUsd: bigint;
  priceImpactUsd: bigint;
  sizeInUsd: bigint;
  impactFactors: readonly bigint[];
}) {
  const clamp = (usd: bigint) => bigMath.max(-applyFactor(sizeInUsd, negativeFactor), bigMath.min(usd, 0n));
  const offset = bigMath.min(bigMath.max(exit, 0n), applyFactor(sizeInUsd, positiveFactor));
  return clamp(pending + offset) - clamp(pending);
}

export function hasMaterialExitShift(shift: bigint, tolerance: bigint) {
  return shift > 2n * tolerance;
}

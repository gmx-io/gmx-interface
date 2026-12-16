import { createPublicClient, getAddress, zeroAddress, type Hex } from "viem";

import { abis } from "../../../sdk/src/abis";
import SyntheticsReaderV2_2_1 from "../../../sdk/src/abis/SyntheticsReaderV2_2_1";
import { getContract } from "../../../sdk/src/configs/contracts";
import { cumulativeBorrowingFactorKey } from "../../../sdk/src/configs/dataStore";
import { MARKETS } from "../../../sdk/src/configs/markets";
import { convertTokenAddress, getToken } from "../../../sdk/src/configs/tokens";
import { hashData, hashString } from "../../../sdk/src/utils/hash";
import {
  applyFactor,
  calculateDisplayDecimals,
  roundUpDivision,
  USD_DECIMALS,
} from "../../../sdk/src/utils/numbers/utils";
import type { ApiPositionInfo } from "../../../sdk/src/utils/positions/types";
import { fetchApiTokenPrices } from "../../../sdk/src/utils/prices/api";
import {
  convertToContractTokenPrices,
  getIsEquivalentTokens,
  getIsTokenTrackingPrice,
} from "../../../sdk/src/utils/tokens/utils";
import { liveReadTransport, readLiveBlock } from "./liveRpc";
import { pendingImpactRejection, exitImpactFactorReads, getExitImpactUsd } from "./liquidationSelection";
import type { LiveAccounts } from "./liveAccounts";

export type BoundaryProfile =
  | "liquidationBoundary"
  | "liquidationLeverageLong"
  | "liquidationLeverageShort"
  | "liquidationTrackingShort"
  | "liquidationExitImpact";

export function isBoundaryProfile(profile: string): profile is BoundaryProfile {
  return (
    profile === "liquidationBoundary" ||
    profile === "liquidationLeverageLong" ||
    profile === "liquidationLeverageShort" ||
    profile === "liquidationTrackingShort" ||
    profile === "liquidationExitImpact"
  );
}

export async function beginBoundaryScan(live: LiveAccounts) {
  const chain = live.rpc.chain;
  try {
    const [{ prices }, block] = await Promise.all([fetchApiTokenPrices(live), readLiveBlock(chain)]);
    const probeRpc = createPublicClient({
      chain: block.rpc.chain,
      transport: liveReadTransport(block.url),
    });
    const rejections: Record<string, number> = {};
    const reject = (reason: string, count = 1) => {
      rejections[reason] = (rejections[reason] ?? 0) + count;
      return undefined;
    };
    return { chainId: live.chainId, prices, ...block, probeRpc, rejections, reject };
  } catch (cause) {
    throw new Error(`LIVE_DATA_UNAVAILABLE: cannot start liquidation scan on ${live.chainId}`, { cause });
  }
}

export type BoundaryScan = Awaited<ReturnType<typeof beginBoundaryScan>>;

/** Select by Reader verdicts before seeing the UI or the SDK liquidation price. */
export async function findLiquidationBoundary(scan: BoundaryScan, position: ApiPositionInfo, profile: BoundaryProfile) {
  const { chainId, prices, blockNumber, rpc } = scan;
  const market = MARKETS[chainId][getAddress(position.marketAddress)];
  if (!market) return scan.reject("unknown market");
  const { isLong } = position;
  const collateral = getToken(chainId, position.collateralTokenAddress);
  const index = getToken(chainId, convertTokenAddress(chainId, market.indexTokenAddress, "wrapped"));
  const tracking = getIsEquivalentTokens(collateral, index) || getIsTokenTrackingPrice(collateral, index);
  const needsTracking = profile === "liquidationLeverageLong" || profile === "liquidationTrackingShort";
  if (needsTracking ? !tracking : !collateral.isStable) return scan.reject("wrong collateral");
  const pricesFor = (address: string) => prices[address] ?? prices[convertTokenAddress(chainId, address, "native")];
  const indexPrices = pricesFor(index.address);
  const mark = isLong ? indexPrices?.minPrice : indexPrices?.maxPrice;
  if (!mark || !pricesFor(market.longTokenAddress) || !pricesFor(market.shortTokenAddress))
    return scan.reject("missing price");
  const pricesAt = (address: string, price: bigint) => {
    const token = getToken(chainId, address);
    const original = pricesFor(address);
    const moves = getIsEquivalentTokens(token, index) || getIsTokenTrackingPrice(token, index);
    return convertToContractTokenPrices(
      moves
        ? {
            minPrice: (original.minPrice * price) / mark,
            maxPrice: (original.maxPrice * price) / mark,
          }
        : original,
      token.decimals
    );
  };
  const reader = { abi: SyntheticsReaderV2_2_1, address: getContract(chainId, "SyntheticsReader") } as const;
  const store = { abi: abis.DataStore, address: getContract(chainId, "DataStore"), functionName: "getUint" } as const;
  const key = [store.address, getContract(chainId, "ReferralStorage"), position.contractKey as Hex] as const;
  const marketTokens = {
    marketToken: getAddress(market.marketTokenAddress),
    indexToken: getAddress(index.address),
    longToken: getAddress(market.longTokenAddress),
    shortToken: getAddress(market.shortTokenAddress),
  };
  const marketPrices = (price: bigint) => ({
    indexTokenPrice: pricesAt(index.address, price),
    longTokenPrice: pricesAt(market.longTokenAddress, price),
    shortTokenPrice: pricesAt(market.shortTokenAddress, price),
  });
  const probe = (indexPrices: bigint[], client = rpc) =>
    client.multicall({
      blockNumber,
      allowFailure: false,
      contracts: indexPrices.map((price) => ({
        ...reader,
        functionName: "isPositionLiquidatable" as const,
        args: [...key, marketTokens, marketPrices(price), true, true] as const,
      })),
    });
  const adverse = isLong ? mark / 2n : mark * 4n;
  const [[atMark, , threshold], [atAdverse, , adverseThreshold]] = await probe([mark, adverse]);
  if (atMark) return scan.reject("liquidatable at mark");
  if (!atAdverse) return scan.reject("no adverse transition");
  const floorDominates = threshold.minCollateralUsd > threshold.minCollateralUsdForLeverage;
  if (
    profile === "liquidationBoundary"
      ? !floorDominates
      : profile !== "liquidationExitImpact" && threshold.minCollateralUsdForLeverage <= threshold.minCollateralUsd
  )
    return scan.reject("wrong collateral threshold");

  // isPositionLiquidatable charges stored fees. Bound fees accrued since the update to one basis point
  // of the minimum notional in the bracket, independently of the displayed liquidation price.
  const [{ position: stored, fees }, borrowingFactor, fundingPerSize] = await rpc.multicall({
    blockNumber,
    allowFailure: false,
    contracts: [
      { ...reader, functionName: "getPositionInfo", args: [...key, marketPrices(mark), 0n, zeroAddress, true] },
      { ...store, args: [cumulativeBorrowingFactorKey(marketTokens.marketToken, isLong)] },
      {
        ...store,
        args: [
          hashData(
            ["bytes32", "address", "address", "bool"],
            [
              hashString("FUNDING_FEE_AMOUNT_PER_SIZE"),
              marketTokens.marketToken,
              position.collateralTokenAddress,
              isLong,
            ]
          ) as Hex,
        ],
      },
    ],
  });
  const { sizeInUsd, sizeInTokens } = stored.numbers;
  if (profile === "liquidationExitImpact") {
    const reason = pendingImpactRejection(stored.numbers, { mark, maxPrice: indexPrices.maxPrice });
    if (reason) return scan.reject(reason);
  }
  const storedBorrowing = applyFactor(sizeInUsd, BigInt(borrowingFactor) - BigInt(stored.numbers.borrowingFactor));
  const storedFunding = roundUpDivision(
    BigInt(sizeInUsd) * (BigInt(fundingPerSize) - BigInt(stored.numbers.fundingFeeAmountPerSize)),
    10n ** 45n
  );
  const pendingFeesUsd =
    fees.borrowing.borrowingFeeUsd -
    storedBorrowing +
    (fees.funding.fundingFeeAmount - storedFunding) * pricesAt(position.collateralTokenAddress, mark).min;
  const feePriceDelta = roundUpDivision(pendingFeesUsd * 10n ** BigInt(index.decimals), BigInt(sizeInTokens));
  if (feePriceDelta > (isLong ? adverse : mark) / 10_000n) return scan.reject("accrued fees above 1 bp");
  const visualMultiplier = index.visualMultiplier ?? 1;
  const displayDecimals = calculateDisplayDecimals(indexPrices.minPrice, USD_DECIMALS, visualMultiplier);
  const tick = 10n ** BigInt(USD_DECIMALS - displayDecimals) / BigInt(visualMultiplier);
  const toleranceAt = (price: bigint) => tick + feePriceDelta + price / 10_000n;
  const exitImpactUsdAt = async (price: bigint, client = rpc) => {
    const [info, ...impactFactors] = await client.multicall({
      blockNumber,
      allowFailure: false,
      contracts: [
        { ...reader, functionName: "getPositionInfo", args: [...key, marketPrices(price), 0n, zeroAddress, true] },
        ...exitImpactFactorReads(marketTokens.marketToken, store.address),
      ],
    });
    return getExitImpactUsd({
      ...info.executionPriceResult,
      sizeInUsd,
      impactFactors,
    });
  };
  const perToken = (usd: bigint) => (usd * 10n ** BigInt(index.decimals)) / sizeInTokens;
  const minCollateralUsd = floorDominates ? threshold.minCollateralUsd : threshold.minCollateralUsdForLeverage;
  const withoutExitMarginAt = async (price: bigint) => {
    const [[[, , info]], benefit] = await Promise.all([probe([price]), exitImpactUsdAt(price)]);
    return info.remainingCollateralUsd - minCollateralUsd - benefit;
  };
  let controlPrice: bigint | undefined;
  if (profile === "liquidationExitImpact") {
    const margin = threshold.remainingCollateralUsd - minCollateralUsd;
    const range = threshold.remainingCollateralUsd - adverseThreshold.remainingCollateralUsd;
    const nearBoundary = mark + ((adverse - mark) * margin) / range;
    const shift = perToken(await exitImpactUsdAt(nearBoundary));
    if (shift <= toleranceAt(nearBoundary)) return scan.reject("exit shift within tolerance");
    if (shift <= 2n * toleranceAt(nearBoundary)) {
      // Locate the threshold without exit impact, then certify it within one display tick using Reader margins.
      const direction = isLong ? 1n : -1n;
      const guess = nearBoundary + direction * shift;
      const price = guess - direction * perToken(await withoutExitMarginAt(guess));
      if (price <= tick) return scan.reject("no positive control price");
      const [below, above] = await Promise.all([withoutExitMarginAt(price - tick), withoutExitMarginAt(price + tick)]);
      const bracketsThreshold = isLong ? below < 0n && above >= 0n : above < 0n && below >= 0n;
      if (!bracketsThreshold) return scan.reject("unconfirmed no-exit threshold");
      // Even at the edge of the control interval, a displayed no-exit price must fail the normal Reader bracket.
      const padding = 2n * tick + feePriceDelta;
      const radius = padding + toleranceAt(price + padding);
      if (price <= radius) return scan.reject("no positive control bracket");
      const control = await probe([price - radius, price + radius]);
      if (control.some(([liquidatable]) => liquidatable))
        return scan.reject("Reader accepts the no-exit price bracket");
      controlPrice = price;
    }
  }
  const liquidatableAt = async (prices: bigint[]) =>
    (await probe(prices, scan.probeRpc)).map(([liquidatable]) => liquidatable);
  return {
    blockNumber,
    mark,
    adverse,
    feePriceDelta,
    request: scan.probeRpc.request,
    collateralMovesWithIndex: tracking,
    controlPrice,
    exitShiftAt: async (price: bigint) => perToken(await exitImpactUsdAt(price, scan.probeRpc)),
    toleranceAt,
    displayDecimals,
    visualMultiplier,
    liquidatableAt,
  };
}

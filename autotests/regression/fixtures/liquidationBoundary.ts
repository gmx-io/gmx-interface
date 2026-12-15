import { createPublicClient, getAddress, http, zeroAddress, type Hex } from "viem";

import { abis } from "../../../sdk/src/abis";
import SyntheticsReaderV2_2_1 from "../../../sdk/src/abis/SyntheticsReaderV2_2_1";
import { getContract } from "../../../sdk/src/configs/contracts";
import { cumulativeBorrowingFactorKey, maxPositionImpactFactorKey } from "../../../sdk/src/configs/dataStore";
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
import { bigMath } from "../../../sdk/src/utils/bigmath";
import type { LiveAccounts } from "./liveAccounts";

export type BoundaryProfile =
  | "liquidationBoundary"
  | "liquidationLeverageLong"
  | "liquidationLeverageShort"
  | "liquidationTrackingShort";

export function isBoundaryProfile(profile: string): profile is BoundaryProfile {
  return (
    profile === "liquidationBoundary" ||
    profile === "liquidationLeverageLong" ||
    profile === "liquidationLeverageShort" ||
    profile === "liquidationTrackingShort"
  );
}

export async function beginBoundaryScan(live: LiveAccounts) {
  const chain = live.rpc.chain;
  // A public RPC can send Retry-After longer than the entire Playwright test.
  const backup =
    live.chainId === 42161 ? "https://arbitrum-one-rpc.publicnode.com" : "https://avalanche-c-chain-rpc.publicnode.com";
  const getBlock = async (url: string) => {
    const rpc = createPublicClient({ chain, transport: http(url, { retryCount: 0, timeout: 5_000 }) });
    return { rpc, blockNumber: await rpc.getBlockNumber() };
  };
  try {
    const [{ prices }, block] = await Promise.all([
      fetchApiTokenPrices(live),
      getBlock(chain.rpcUrls.default.http[0]).catch(() => getBlock(backup)),
    ]);
    return { chainId: live.chainId, prices, ...block };
  } catch (cause) {
    throw new Error(`LIVE_DATA_UNAVAILABLE: cannot start liquidation scan on ${live.chainId}`, { cause });
  }
}

export type BoundaryScan = Awaited<ReturnType<typeof beginBoundaryScan>>;

/** Select by Reader verdicts before seeing the UI or the SDK liquidation price. */
export async function findLiquidationBoundary(scan: BoundaryScan, position: ApiPositionInfo, profile: BoundaryProfile) {
  const { chainId, prices, blockNumber, rpc } = scan;
  const market = MARKETS[chainId][getAddress(position.marketAddress)];
  if (!market) return;
  const { isLong } = position;
  const collateral = getToken(chainId, position.collateralTokenAddress);
  const index = getToken(chainId, convertTokenAddress(chainId, market.indexTokenAddress, "wrapped"));
  const tracking = getIsEquivalentTokens(collateral, index) || getIsTokenTrackingPrice(collateral, index);
  const needsTracking = profile === "liquidationLeverageLong" || profile === "liquidationTrackingShort";
  if (needsTracking ? !tracking : !collateral.isStable) return;
  if (profile === "liquidationLeverageShort" && position.pendingImpactAmount >= 0n) return;
  const pricesFor = (address: string) => prices[address] ?? prices[convertTokenAddress(chainId, address, "native")];
  const indexPrices = pricesFor(index.address);
  const mark = isLong ? indexPrices?.minPrice : indexPrices?.maxPrice;
  if (!mark || !pricesFor(market.longTokenAddress) || !pricesFor(market.shortTokenAddress)) return;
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
  const probe = (indexPrices: bigint[]) =>
    rpc.multicall({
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
  if (atMark || !atAdverse) return;
  const floorDominates = threshold.minCollateralUsd > threshold.minCollateralUsdForLeverage;
  if (
    profile === "liquidationBoundary"
      ? !floorDominates
      : threshold.minCollateralUsdForLeverage <= threshold.minCollateralUsd
  )
    return;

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
  if (feePriceDelta > (isLong ? adverse : mark) / 10_000n) return;
  const visualMultiplier = index.visualMultiplier ?? 1;
  const displayDecimals = calculateDisplayDecimals(indexPrices.minPrice, USD_DECIMALS, visualMultiplier);
  const tick = 10n ** BigInt(USD_DECIMALS - displayDecimals) / BigInt(visualMultiplier);
  const toleranceAt = (price: bigint) => tick + feePriceDelta + price / 10_000n;
  // Express the effective exit impact per index token so it can be compared with the price tolerance.
  const exitShiftAt = async (price: bigint) => {
    const [info, negativeFactor, positiveFactor] = await rpc.multicall({
      blockNumber,
      allowFailure: false,
      contracts: [
        { ...reader, functionName: "getPositionInfo", args: [...key, marketPrices(price), 0n, zeroAddress, true] },
        { ...store, args: [maxPositionImpactFactorKey(marketTokens.marketToken, false)] },
        { ...store, args: [maxPositionImpactFactorKey(marketTokens.marketToken, true)] },
      ],
    });
    const { proportionalPendingImpactUsd: pending, priceImpactUsd: exit } = info.executionPriceResult;
    const clampImpact = (usd: bigint) => bigMath.max(-applyFactor(sizeInUsd, negativeFactor), bigMath.min(usd, 0n));
    const offset = bigMath.min(bigMath.max(exit, 0n), applyFactor(sizeInUsd, positiveFactor));
    return ((clampImpact(pending + offset) - clampImpact(pending)) * 10n ** BigInt(index.decimals)) / sizeInTokens;
  };
  if (profile === "liquidationLeverageShort") {
    const margin = threshold.remainingCollateralUsd - threshold.minCollateralUsdForLeverage;
    const range = threshold.remainingCollateralUsd - adverseThreshold.remainingCollateralUsd;
    const nearBoundary = mark + ((adverse - mark) * margin) / range;
    if ((await exitShiftAt(nearBoundary)) <= 2n * toleranceAt(nearBoundary)) return;
  }
  const liquidatableAt = async (prices: bigint[]) => (await probe(prices)).map(([liquidatable]) => liquidatable);
  return {
    blockNumber,
    mark,
    adverse,
    feePriceDelta,
    request: rpc.request,
    collateralMovesWithIndex: tracking,
    exitShiftAt,
    toleranceAt,
    displayDecimals,
    visualMultiplier,
    liquidatableAt,
  };
}

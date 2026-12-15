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
  const getBlock = async (url: string) => {
    const rpc = createPublicClient({ chain, transport: http(url, { retryCount: 0, timeout: 5_000 }) });
    return { rpc, url, blockNumber: await rpc.getBlockNumber() };
  };
  const getScanBlock = async () => {
    const primary = getBlock(chain.rpcUrls.default.http[0]);
    // The Arbitrum backup cannot serve the pinned block after the page loads.
    return live.chainId === 43114
      ? primary.catch(() => getBlock("https://avalanche-c-chain-rpc.publicnode.com"))
      : primary;
  };
  try {
    const [{ prices }, block] = await Promise.all([fetchApiTokenPrices(live), getScanBlock()]);
    const probeRpc = createPublicClient({
      chain,
      transport: http(block.url, {
        retryCount: 1,
        retryDelay: 500,
        timeout: 5_000,
        fetchFn: async (...args) => {
          const response = await fetch(...args);
          // Keep viem's transient-error handling, but bound the retry to the test's time budget.
          if (response.ok || !response.headers.has("Retry-After")) return response;
          const headers = new Headers(response.headers);
          headers.delete("Retry-After");
          return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
        },
      }),
    });
    const rejections: Record<string, number> = {};
    const reject = (reason: string) => {
      rejections[reason] = (rejections[reason] ?? 0) + 1;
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
      : threshold.minCollateralUsdForLeverage <= threshold.minCollateralUsd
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
  const { sizeInUsd, sizeInTokens, pendingImpactAmount } = stored.numbers;
  if (profile === "liquidationLeverageShort") {
    if (pendingImpactAmount >= 0n) return scan.reject("non-negative pending impact");
    // On a stable-collateral short, negative pending impact bounds the positive exit contribution.
    if (-pendingImpactAmount * 10_000n <= 2n * sizeInTokens) return scan.reject("pending impact at most 2 bp");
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
  // Express the effective exit impact per index token so it can be compared with the price tolerance.
  const exitShiftAt = async (price: bigint, client = rpc) => {
    const [info, negativeFactor, positiveFactor] = await client.multicall({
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
    if ((await exitShiftAt(nearBoundary)) <= 2n * toleranceAt(nearBoundary))
      return scan.reject("exit shift within twice the tolerance");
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
    exitShiftAt: (price: bigint) => exitShiftAt(price, scan.probeRpc),
    toleranceAt,
    displayDecimals,
    visualMultiplier,
    liquidatableAt,
  };
}

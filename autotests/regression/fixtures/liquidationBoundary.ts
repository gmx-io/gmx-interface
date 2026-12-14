import { getAddress, zeroAddress, type Hex } from "viem";

import { abis } from "../../../sdk/src/abis";
import SyntheticsReaderV2_2_1 from "../../../sdk/src/abis/SyntheticsReaderV2_2_1";
import { getContract } from "../../../sdk/src/configs/contracts";
import { cumulativeBorrowingFactorKey } from "../../../sdk/src/configs/dataStore";
import { MARKETS } from "../../../sdk/src/configs/markets";
import { convertTokenAddress, getToken } from "../../../sdk/src/configs/tokens";
import { hashData, hashString } from "../../../sdk/src/utils/hash";
import { applyFactor, roundUpDivision } from "../../../sdk/src/utils/numbers/utils";
import type { ApiPositionInfo } from "../../../sdk/src/utils/positions/types";
import { fetchApiTokenPrices } from "../../../sdk/src/utils/prices/api";
import {
  convertToContractTokenPrices,
  getIsEquivalentTokens,
  getIsTokenTrackingPrice,
} from "../../../sdk/src/utils/tokens/utils";
import type { LiveAccounts } from "./liveAccounts";

export type BoundaryProfile = "liquidationBoundary" | "liquidationLeverageLong" | "liquidationLeverageShort";

export function isBoundaryProfile(profile: string): profile is BoundaryProfile {
  return (
    profile === "liquidationBoundary" || profile === "liquidationLeverageLong" || profile === "liquidationLeverageShort"
  );
}

/** Select by Reader verdicts before seeing the UI or the SDK liquidation price. */
export async function findLiquidationBoundary(live: LiveAccounts, position: ApiPositionInfo, profile: BoundaryProfile) {
  const { chainId } = live;
  const market = MARKETS[chainId][getAddress(position.marketAddress)];
  if (!market) return;
  const { isLong } = position;
  const collateral = getToken(chainId, position.collateralTokenAddress);
  const index = getToken(chainId, convertTokenAddress(chainId, market.indexTokenAddress, "wrapped"));
  const tracking = getIsEquivalentTokens(collateral, index) || getIsTokenTrackingPrice(collateral, index);
  if (profile === "liquidationLeverageLong" ? !tracking : !collateral.isStable) return;
  const [{ prices }, blockNumber] = await Promise.all([fetchApiTokenPrices(live), live.rpc.getBlockNumber()]);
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
    live.rpc.multicall({
      blockNumber,
      allowFailure: false,
      contracts: indexPrices.map((price) => ({
        ...reader,
        functionName: "isPositionLiquidatable" as const,
        args: [...key, marketTokens, marketPrices(price), true, true] as const,
      })),
    });
  const adverse = isLong ? mark / 2n : mark * 4n;
  const [[atMark, , threshold], [atAdverse]] = await probe([mark, adverse]);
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
  const [{ position: stored, fees, executionPriceResult }, borrowingFactor, fundingPerSize] = await live.rpc.multicall({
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
  const liquidatableAt = async (prices: bigint[]) => (await probe(prices)).map(([liquidatable]) => liquidatable);
  return {
    blockNumber,
    mark,
    adverse,
    feePriceDelta,
    indexMinPrice: indexPrices.minPrice,
    collateralMovesWithIndex: tracking,
    exitOffsetsPending:
      executionPriceResult.priceImpactUsd > sizeInUsd / 10_000n &&
      executionPriceResult.proportionalPendingImpactUsd < -(sizeInUsd / 10_000n),
    visualMultiplier: index.visualMultiplier ?? 1,
    liquidatableAt,
  };
}

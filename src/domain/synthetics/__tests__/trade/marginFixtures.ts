import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import type { MarketsInfoData } from "sdk/utils/markets/types";
import type { OrderType } from "sdk/utils/orders/types";
import type { PositionInfo } from "sdk/utils/positions/types";
import type { TokensData } from "sdk/utils/tokens/types";

export const FIXTURES_DIR = path.join(__dirname, "fixtures/margin");
export const DEPLOYED_POSITION_UTILS = "0x3bacf30e1f71c3711FA0508BCDFFcBDCde6120C7";
export const DEPLOYED_INCREASE_POSITION_UTILS = "0x3173404B80bd6fE8C8a9583608247046de3D0621";
export const DEPLOYED_BYTECODE_HASHES = {
  positionUtils: "0x687f4cb9b526bbb64b9e140aea2bdf41fa0cada38413a686fba07d4da17c07fc",
  increasePositionUtils: "0x0bbbce677c9a3a6028a7496fb16bf9fae145b6a3366ccb2f8088e9eb63b68445",
};

type FixturePosition = Pick<
  PositionInfo,
  | "key"
  | "marketAddress"
  | "collateralTokenAddress"
  | "isLong"
  | "sizeInUsd"
  | "sizeInTokens"
  | "collateralAmount"
  | "pendingImpactAmount"
  | "pendingBorrowingFeesUsd"
  | "pendingFundingFeesUsd"
  | "fundingFeeAmount"
  | "collateralUsd"
  | "entryPrice"
  | "liquidationPrice"
  | "pnl"
>;

export type Fixture = {
  name: string;
  meta: {
    forkBlock: number;
    positionUtils: string;
    increasePositionUtils: string;
    bytecodeHashes: { positionUtils: string; increasePositionUtils: string };
  };
  market: { name: string; marketTokenAddress: string };
  minCollateralUsd: bigint;
  marketsInfoData: MarketsInfoData;
  tokensData: TokensData;
  position: FixturePosition | null;
  order: {
    isLong: boolean;
    orderType: OrderType;
    triggerPrice: bigint | null;
    payTokenAddress: string;
    payAmount: bigint;
    collateralTokenAddress: string;
    swapPath: string[];
    uiFeeFactor: bigint;
    sizeOnly: boolean;
  };
  flip: { largestExecutesUsd: bigint; firstRejectedUsd: bigint; reason: string; precisionUsd: bigint };
};

function reviveBigints(_key: string, value: unknown) {
  if (value && typeof value === "object" && "$bigint" in value) {
    return BigInt((value as { $bigint: string }).$bigint);
  }
  return value;
}

export function replaceBigints(_key: string, value: unknown) {
  return typeof value === "bigint" ? { $bigint: value.toString() } : value;
}

export function loadMarginFixtures(): { file: string; fixture: Fixture }[] {
  return readdirSync(FIXTURES_DIR)
    .filter((file) => file.endsWith(".json"))
    .sort()
    .map((file) => {
      const text = readFileSync(path.join(FIXTURES_DIR, file), "utf8");
      const fixture = JSON.parse(text, reviveBigints) as Fixture;

      return { file, fixture };
    });
}

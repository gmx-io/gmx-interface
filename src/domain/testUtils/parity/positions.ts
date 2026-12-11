import { zeroAddress } from "viem";

import type { ContractPositionInfo } from "domain/synthetics/positions/types";
import { parseContractPositionInfo } from "domain/synthetics/positions/utils";
import { abis } from "sdk/abis";
import { getContract } from "sdk/configs/contracts";
import {
  cumulativeBorrowingFactorKey,
  MIN_COLLATERAL_USD_KEY,
  POSITION_LIST_KEY,
  proDiscountFactorKey,
  proTraderTierKey,
} from "sdk/configs/dataStore";
import { hashData, hashString } from "sdk/utils/hash";
import type { MarketInfo } from "sdk/utils/markets/types";
import { getContractMarketPrices } from "sdk/utils/markets/utils";
import { PRECISION } from "sdk/utils/numbers";
import type { Position } from "sdk/utils/positions/types";
import { getContractPositionDynamicFees } from "sdk/utils/positions/utils";
import type { UserReferralInfo } from "sdk/utils/referrals/types";
import { getIsEquivalentTokens } from "sdk/utils/tokens/utils";

import {
  chainId,
  dataStoreAddress,
  loadParityContext,
  type ParityContext,
  readDataStoreUint,
  readReader,
  type Scenario,
} from "./context";
import { type ParityInput, usd } from "./parity";

// eslint-disable-next-line no-restricted-globals -- test-only helper, never bundled into the client
const { PARITY_MAX_POSITIONS = "300" } = process.env;

// Token-unit rounding of fees on dust positions reads as whole bps of their size
const MIN_POSITION_SIZE_USD = usd(100);
const KEYS_PAGE = 1000n;

const FUNDING_FEE_AMOUNT_PER_SIZE_KEY = hashString("FUNDING_FEE_AMOUNT_PER_SIZE");
const CLAIMABLE_FUNDING_AMOUNT_PER_SIZE_KEY = hashString("CLAIMABLE_FUNDING_AMOUNT_PER_SIZE");

const fundingFeeAmountPerSizeKey = (market: string, collateralToken: string, isLong: boolean) =>
  hashData(
    ["bytes32", "address", "address", "bool"],
    [FUNDING_FEE_AMOUNT_PER_SIZE_KEY, market, collateralToken, isLong]
  );

const claimableFundingAmountPerSizeKey = (market: string, collateralToken: string, isLong: boolean) =>
  hashData(
    ["bytes32", "address", "address", "bool"],
    [CLAIMABLE_FUNDING_AMOUNT_PER_SIZE_KEY, market, collateralToken, isLong]
  );

export const referralStorageAddress = getContract(chainId, "ReferralStorage");

export type ParityPosition = {
  label: string;
  key: string;
  info: ContractPositionInfo;
  position: Position;
  referralInfo: UserReferralInfo;
  proDiscountFactor: bigint;
};

export function getCollateralToken(market: MarketInfo, position: Position) {
  return position.collateralTokenAddress === market.longTokenAddress ? market.longToken : market.shortToken;
}

export const bpsOfSize = {
  bpsOf: ({ testCase }: ParityInput<ParityPosition>) => testCase.position.sizeInUsd,
};

export const isProDiscountLarger = ({ testCase: { info } }: ParityInput<ParityPosition>) =>
  info.fees.pro.traderDiscountFactor > info.fees.referral.traderDiscountFactor;

async function readMarketFeeState(ctx: ParityContext, market: MarketInfo) {
  const { marketTokenAddress, longTokenAddress, shortTokenAddress } = market;
  const keys = {
    cumulativeBorrowingFactorLong: cumulativeBorrowingFactorKey(marketTokenAddress, true),
    cumulativeBorrowingFactorShort: cumulativeBorrowingFactorKey(marketTokenAddress, false),
    fundingFeeAmountPerSizeLongLong: fundingFeeAmountPerSizeKey(marketTokenAddress, longTokenAddress, true),
    fundingFeeAmountPerSizeLongShort: fundingFeeAmountPerSizeKey(marketTokenAddress, shortTokenAddress, true),
    fundingFeeAmountPerSizeShortLong: fundingFeeAmountPerSizeKey(marketTokenAddress, longTokenAddress, false),
    fundingFeeAmountPerSizeShortShort: fundingFeeAmountPerSizeKey(marketTokenAddress, shortTokenAddress, false),
    claimableFundingAmountPerSizeLongLong: claimableFundingAmountPerSizeKey(marketTokenAddress, longTokenAddress, true),
    claimableFundingAmountPerSizeLongShort: claimableFundingAmountPerSizeKey(
      marketTokenAddress,
      shortTokenAddress,
      true
    ),
    claimableFundingAmountPerSizeShortLong: claimableFundingAmountPerSizeKey(
      marketTokenAddress,
      longTokenAddress,
      false
    ),
    claimableFundingAmountPerSizeShortShort: claimableFundingAmountPerSizeKey(
      marketTokenAddress,
      shortTokenAddress,
      false
    ),
  };
  const values = await Promise.all(Object.values(keys).map((key) => readDataStoreUint(ctx, key)));
  const entries = Object.keys(keys).map((name, i): [string, bigint] => [name, values[i]]);

  return Object.fromEntries(entries) as Record<keyof typeof keys, bigint>;
}

const marketFeeStateRequests = new Map<string, ReturnType<typeof readMarketFeeState>>();

/** getContractPositionDynamicFees over the stored market fee state, the state Reader.isPositionLiquidatable charges */
export async function loadStoredStateFees(ctx: ParityContext, market: MarketInfo, parityPosition: ParityPosition) {
  const requestKey = `${ctx.state} ${market.marketTokenAddress}`;

  if (!marketFeeStateRequests.has(requestKey)) {
    marketFeeStateRequests.set(requestKey, readMarketFeeState(ctx, market));
  }

  const marketFeeState = await marketFeeStateRequests.get(requestKey)!;
  const { collateralTokenAddress, isLong } = parityPosition.position;

  return getContractPositionDynamicFees({
    position: { ...parityPosition.info.position.numbers, collateralTokenAddress, isLong },
    marketInfo: market,
    marketFeeState,
    referralInfo: parityPosition.referralInfo,
  });
}

async function readPositionKeys(ctx: ParityContext) {
  const count = await ctx.client.readContract({
    address: dataStoreAddress,
    abi: abis.DataStore,
    functionName: "getBytes32Count",
    args: [POSITION_LIST_KEY],
  });
  const pageCount = Number((count + KEYS_PAGE - 1n) / KEYS_PAGE);
  const pages = await Promise.all(
    Array.from({ length: pageCount }, (_, i) =>
      ctx.client.readContract({
        address: dataStoreAddress,
        abi: abis.DataStore,
        functionName: "getBytes32ValuesAt",
        args: [POSITION_LIST_KEY, BigInt(i) * KEYS_PAGE, BigInt(i + 1) * KEYS_PAGE],
      })
    )
  );

  return pages.flat();
}

type StoredPosition = { addresses: { market: string; collateralToken: string }; flags: { isLong: boolean } };

// An even spread over each side and collateral kind, so rare kinds like shorts with index token collateral are in
async function readSampledPositionKeys(ctx: ParityContext) {
  const keys = await readPositionKeys(ctx);
  const storedPositions = await Promise.all(
    keys.map((key) => readReader<StoredPosition>(ctx, "getPosition", [dataStoreAddress, key]))
  );
  const keysByKind = new Map<string, { key: string; marketAddress: string }[]>();

  keys.forEach((key, i) => {
    const { addresses, flags } = storedPositions[i];
    const market = ctx.marketsInfoData[addresses.market];

    if (!market || market.isSpotOnly) {
      return;
    }

    const collateral = addresses.collateralToken === market.longTokenAddress ? market.longToken : market.shortToken;
    const kind = `${flags.isLong} ${getIsEquivalentTokens(collateral, market.indexToken)}`;

    keysByKind.set(kind, [...(keysByKind.get(kind) ?? []), { key, marketAddress: addresses.market }]);
  });

  const maxPerKind = Math.ceil(Number(PARITY_MAX_POSITIONS) / keysByKind.size);

  return [...keysByKind.values()].flatMap((kindKeys) => {
    const step = Math.max(1, Math.ceil(kindKeys.length / maxPerKind));

    return kindKeys.filter((_, i) => i % step === 0);
  });
}

function getReferralInfo(info: ContractPositionInfo): UserReferralInfo {
  const { referralCode, affiliate, totalRebateFactor, traderDiscountFactor } = info.fees.referral;

  return {
    userReferralCode: referralCode,
    userReferralCodeString: "",
    referralCodeForTxn: referralCode,
    attachedOnChain: true,
    affiliate,
    tierId: 0,
    totalRebate: 0n,
    totalRebateFactor,
    discountShare: 0n,
    // the contract's traderDiscountFactor is already totalRebate * discountShare, the app keeps the share
    discountFactor: totalRebateFactor > 0n ? (traderDiscountFactor * PRECISION) / totalRebateFactor : 0n,
  };
}

// What useProDiscountFactor reads: the account's pro tier, then the closing fee discount of that tier
async function readProDiscountFactor(ctx: ParityContext, account: string) {
  const proTier = await readDataStoreUint(ctx, proTraderTierKey(account));

  return proTier > 0n ? readDataStoreUint(ctx, proDiscountFactorKey(proTier)) : 0n;
}

async function readPosition(ctx: ParityContext, key: string, market: MarketInfo): Promise<ParityPosition> {
  const prices = getContractMarketPrices(ctx.tokensData, market)!;
  const info = await readReader<ContractPositionInfo>(ctx, "getPositionInfo", [
    dataStoreAddress,
    referralStorageAddress,
    key,
    prices,
    0n,
    zeroAddress,
    true,
  ]);
  const position = parseContractPositionInfo(info);

  if (position.contractKey !== key) {
    throw new Error(`Position key mismatch for ${key}`);
  }

  const side = position.isLong ? "long" : "short";
  const collateral = getCollateralToken(market, position);

  return {
    label: `${side} ${collateral.symbol} $${position.sizeInUsd / usd(1)} ${key.slice(0, 8)}`,
    key,
    info,
    position,
    referralInfo: getReferralInfo(info),
    proDiscountFactor: await readProDiscountFactor(ctx, position.account),
  };
}

let sampledPositionKeys: ReturnType<typeof readSampledPositionKeys> | undefined;

// Scenarios do not change the position list, so every context takes the sample of the live state
async function readPositions(ctx: ParityContext) {
  if (!sampledPositionKeys) {
    sampledPositionKeys = loadParityContext().then(readSampledPositionKeys);
  }

  const keys = await sampledPositionKeys;
  const positions = await Promise.all(
    keys.map(({ key, marketAddress }) => {
      const market = ctx.marketsInfoData[marketAddress];

      return market ? readPosition(ctx, key, market) : undefined;
    })
  );

  return positions.filter((p): p is ParityPosition => p !== undefined && p.position.sizeInUsd >= MIN_POSITION_SIZE_USD);
}

const positionsByContext = new WeakMap<ParityContext, ReturnType<typeof readPositions>>();

function loadAllPositions(ctx: ParityContext) {
  if (!positionsByContext.has(ctx)) {
    positionsByContext.set(ctx, readPositions(ctx));
  }

  return positionsByContext.get(ctx)!;
}

export async function loadPositions(market: MarketInfo, ctx: ParityContext): Promise<ParityPosition[]> {
  const positions = await loadAllPositions(ctx);

  return positions.filter((p) => p.position.marketAddress === market.marketTokenAddress);
}

const minCollateralUsdByContext = new WeakMap<ParityContext, Promise<bigint>>();

export function loadMinCollateralUsd(ctx: ParityContext): Promise<bigint> {
  if (!minCollateralUsdByContext.has(ctx)) {
    minCollateralUsdByContext.set(ctx, readDataStoreUint(ctx, MIN_COLLATERAL_USD_KEY));
  }

  return minCollateralUsdByContext.get(ctx)!;
}

const PRO_TIER = 1n;
const PRO_DISCOUNT_FACTOR = PRECISION / 2n;

export const PRO_TIER_SCENARIO: Scenario = {
  name: "pro tier for every account",
  overrides: async () => {
    const positions = await loadParityContext().then(loadAllPositions);
    const accounts = new Set(positions.map((p) => p.position.account));
    const tiers = [...accounts].map((account): [string, bigint] => [proTraderTierKey(account), PRO_TIER]);

    return { uint: [[proDiscountFactorKey(PRO_TIER), PRO_DISCOUNT_FACTOR], ...tiers] };
  },
};

import { GMSOL_PRECISION, GMSOL_PRECISION_SCALE } from "./constants";
import { gmsolMath } from "./numbers";
import { gmsolUnitPriceToAppTokenPrice, U64_MAX } from "./units";

// Matches programs/liquidity-provider/src/lib.rs (`365.25 * 24 * 3600` and `7 * 24 * 3600`).
export const GMSOL_STAKE_SECONDS_PER_YEAR = 31_557_600n;
export const GMSOL_STAKE_SECONDS_PER_WEEK = 604_800n;
export const GMSOL_STAKE_APY_BUCKETS = 53;

export type GmsolStakeControllerCutoff = {
  isEnabled: boolean;
  disabledAt: number;
  disabledCumInvCost: bigint;
};

export type GmsolStoreGtAccrualState = {
  cumulativeInvCostFactor: bigint;
  lastCumulativeInvCostFactorTs: number;
  mintingCost: bigint;
};

/**
 * Converts Store's raw `minting_cost` (USD × 10^20 per raw GT base unit) to the GMX 30-decimal USD price of 1 whole GT.
 */
export function getGmsolMintingPriceUsd30({
  mintingCostRaw,
  gtDecimals,
}: {
  mintingCostRaw: bigint;
  gtDecimals: number;
}): bigint {
  return gmsolUnitPriceToAppTokenPrice({ unitPrice: mintingCostRaw, decimals: gtDecimals });
}

/**
 * Converts a 20-decimal gmsol factor (`10^20 = 100%`) to a percentage number rounded to 2 decimal places
 * (e.g. `2 * 10^18` -> `2`, `12_340_000_000_000_000_000n` -> `12.34`).
 */
export function getGmsolFactorPercent(factor20: bigint): number {
  if (factor20 <= 0n) return 0;
  // 10^20 = 100%, so 1 basis point (0.01%) is 10^16.
  const bps = (factor20 + 5_000_000_000_000_000n) / 10_000_000_000_000_000n;
  return Number(bps) / 100;
}

/**
 * Estimates raw GT minted by a Solana order from its net paid order fee (USD × 10^30),
 * matching `Order::mint_gt` and `GtState::get_mint_amount` in `programs/store/src/states/`.
 */
export function getGmsolEstimatedTradingGtReward({
  netOrderFeeUsd30,
  mintingCostRaw,
  unmintedFeeRemainderUsd20 = 0n,
}: {
  netOrderFeeUsd30: bigint;
  mintingCostRaw: bigint;
  unmintedFeeRemainderUsd20?: bigint;
}): bigint {
  if (netOrderFeeUsd30 <= 0n || mintingCostRaw <= 0n) {
    return 0n;
  }
  const paidFeeValue20 = netOrderFeeUsd30 / GMSOL_PRECISION_SCALE;
  if (paidFeeValue20 <= 0n) {
    return 0n;
  }
  const carry20 = unmintedFeeRemainderUsd20 > 0n ? unmintedFeeRemainderUsd20 : 0n;
  const minted = (paidFeeValue20 + carry20) / mintingCostRaw;
  return minted > U64_MAX ? U64_MAX : minted;
}

/**
 * Advances `Store.gt.cumulative_inv_cost_factor` from `lastUpdateTimestamp` to `nowSeconds`
 * using `mintingCostRaw`, matching `GtState::update_cumulative_inv_cost_factor`.
 */
export function getGmsolCumulativeInvCostFactorNow({
  cumulativeInvCostFactor,
  lastUpdateTimestamp,
  mintingCostRaw,
  nowSeconds,
}: {
  cumulativeInvCostFactor: bigint;
  lastUpdateTimestamp: number;
  mintingCostRaw: bigint;
  nowSeconds: number;
}): bigint {
  if (mintingCostRaw <= 0n || nowSeconds <= lastUpdateTimestamp) {
    return cumulativeInvCostFactor;
  }
  const durationSeconds = BigInt(Math.floor(nowSeconds) - Math.floor(lastUpdateTimestamp));
  if (durationSeconds <= 0n) {
    return cumulativeInvCostFactor;
  }
  const delta = gmsolMath.divToFactor(durationSeconds, mintingCostRaw, "gt cumulative inv cost factor");
  return gmsolMath.toUnsigned(cumulativeInvCostFactor + delta, "gt cumulative inv cost factor");
}

/**
 * Computes the time-weighted APR (scaled by 10^20) over `[stakeStartTime, effectiveEndTime]`
 * across up to 53 weekly buckets, matching `compute_time_weighted_apy` on chain.
 */
export function getGmsolTimeWeightedApr20({
  stakeStartTime,
  effectiveEndTime,
  apyGradient,
}: {
  stakeStartTime: number;
  effectiveEndTime: number;
  apyGradient: readonly bigint[];
}): bigint {
  const bucketCount = Math.min(apyGradient.length, GMSOL_STAKE_APY_BUCKETS);
  if (bucketCount === 0) {
    return 0n;
  }
  const start = Math.floor(stakeStartTime);
  const end = Math.floor(effectiveEndTime);
  if (end <= start) {
    return apyGradient[0] ?? 0n;
  }

  const totalSeconds = BigInt(end - start);
  const fullWeeks = totalSeconds / GMSOL_STAKE_SECONDS_PER_WEEK;
  const remSeconds = totalSeconds % GMSOL_STAKE_SECONDS_PER_WEEK;
  const lastIndex = BigInt(bucketCount - 1);
  const cappedFull = fullWeeks < lastIndex ? fullWeeks : lastIndex;

  let accumulated = 0n;
  for (let i = 0; i < Number(cappedFull); i++) {
    accumulated += apyGradient[i]! * GMSOL_STAKE_SECONDS_PER_WEEK;
  }

  if (fullWeeks > lastIndex) {
    const extraWeeks = fullWeeks - lastIndex;
    accumulated += apyGradient[Number(lastIndex)]! * GMSOL_STAKE_SECONDS_PER_WEEK * extraWeeks;
  }

  if (remSeconds > 0n) {
    const partialBucketIndex = Number(cappedFull);
    accumulated += apyGradient[partialBucketIndex]! * remSeconds;
  }

  return accumulated / totalSeconds;
}

/**
 * Returns the active weekly bucket APR (scaled by 10^20). Disabled controllers no longer accrue rewards, so their current APR is 0.
 */
export function getGmsolCurrentBucketApr20({
  stakeStartTime,
  nowSeconds,
  isControllerEnabled,
  apyGradient,
}: {
  stakeStartTime: number;
  nowSeconds: number;
  isControllerEnabled: boolean;
  apyGradient: readonly bigint[];
}): bigint {
  const bucketCount = Math.min(apyGradient.length, GMSOL_STAKE_APY_BUCKETS);
  if (!isControllerEnabled || bucketCount === 0) {
    return 0n;
  }
  const elapsed = Math.max(0, Math.floor(nowSeconds) - Math.floor(stakeStartTime));
  const weekIndex = Math.min(bucketCount - 1, Math.floor(elapsed / Number(GMSOL_STAKE_SECONDS_PER_WEEK)));
  return apyGradient[weekIndex] ?? 0n;
}

/**
 * Calculates accrued unclaimed GT (in raw GT base units) and APR metrics for a staking position,
 * preserving claim baselines (`positionCumInvCost`) and disabled-controller cutoffs (`disabledAt` / `disabledCumInvCost`).
 */
export function getGmsolStakingPositionMetrics({
  stakedValueUsd20,
  stakeStartTime,
  positionCumInvCost,
  controller,
  storeGt,
  apyGradient,
  nowSeconds,
}: {
  stakedValueUsd20: bigint;
  stakeStartTime: number;
  positionCumInvCost: bigint;
  controller: GmsolStakeControllerCutoff;
  storeGt: GmsolStoreGtAccrualState;
  apyGradient: readonly bigint[];
  nowSeconds: number;
}) {
  const effectiveEndTime = controller.isEnabled ? Math.floor(nowSeconds) : Math.floor(controller.disabledAt);
  const cumNow = controller.isEnabled
    ? getGmsolCumulativeInvCostFactorNow({
        cumulativeInvCostFactor: storeGt.cumulativeInvCostFactor,
        lastUpdateTimestamp: storeGt.lastCumulativeInvCostFactorTs,
        mintingCostRaw: storeGt.mintingCost,
        nowSeconds: effectiveEndTime,
      })
    : controller.disabledCumInvCost;

  const durationSeconds = effectiveEndTime - Math.floor(stakeStartTime);
  const avgApr20 = getGmsolTimeWeightedApr20({
    stakeStartTime,
    effectiveEndTime,
    apyGradient,
  });
  const currentApr20 = getGmsolCurrentBucketApr20({
    stakeStartTime,
    nowSeconds,
    isControllerEnabled: controller.isEnabled,
    apyGradient,
  });

  let unclaimedGt = 0n;
  if (durationSeconds > 0 && stakedValueUsd20 > 0n && cumNow > positionCumInvCost && avgApr20 > 0n) {
    const avgApyPerSec = avgApr20 / GMSOL_STAKE_SECONDS_PER_YEAR;
    const invCostIntegral = cumNow - positionCumInvCost;
    const perSecFactor = (stakedValueUsd20 * avgApyPerSec) / GMSOL_PRECISION;
    const gtRaw = (perSecFactor * invCostIntegral) / GMSOL_PRECISION;
    unclaimedGt = gtRaw > U64_MAX ? U64_MAX : gtRaw;
  }

  return {
    unclaimedGt,
    avgApr20,
    currentApr20,
    avgAprPercent: getGmsolFactorPercent(avgApr20),
    currentAprPercent: getGmsolFactorPercent(currentApr20),
    effectiveEndTime,
    cumNow,
  };
}

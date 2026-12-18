export const GMSOL_MAIN_SQD_ENDPOINT = "https://gmx-solana-sqd.squids.live/gmx-solana-base:prod/api/graphql";
export const GMSOL_GT_SQD_ENDPOINT = "https://gmsol-sqd-test.squids.live/gmtrade-gt:prod/api/graphql";

/**
 * Referral sellable quota records begin on GT SQD from this UTC cutoff.
 * Earlier referral rewards live on Main SQD (`gtUpdateds` + `gtRewardRecords`) without sellable quota.
 */
export const GMSOL_REFERRAL_QUOTA_START_ISO = "2026-09-28T00:00:00.000Z";

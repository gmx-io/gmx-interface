import {
  getSolanaReferralCodeValidationError,
  SOLANA_MAX_REFERRAL_CODE_LENGTH,
} from "domain/referrals/solana/solanaReferralCode";
import { getReferralCodeLinkParam } from "domain/referrals/utils/referralCode";
import { SOLANA_SEARCH_PARAM } from "lib/chains/chainIdSearchParam";
import { REFERRAL_CODE_QUERY_PARAM } from "lib/legacy";
import { getRootUrl } from "lib/url";

export { SOLANA_MAX_REFERRAL_CODE_LENGTH };

export const SOLANA_GT_DECIMALS = 7;

/** Solana referral codes give traders a fixed, permanent discount on opening and closing fees. */
export const SOLANA_TRADER_DISCOUNT_PERCENT = 10;

export function getSolanaCodeError(value: string): string {
  return getSolanaReferralCodeValidationError(value);
}

// GT Points pages (from the Solana GT Points PR)
export const GT_POINTS_MY_PATH = "/gt-points/my";
export const GT_POINTS_GLOBAL_PATH = "/gt-points/global";
export const GT_POINTS_BUYBACK_PATH = "/gt-points/buyback";

export enum SolanaReferralsTab {
  Traders = "traders",
  Affiliates = "affiliates",
}

export const SOLANA_REFERRALS_TABS = [SolanaReferralsTab.Traders, SolanaReferralsTab.Affiliates];

// Opens GMX on the Solana network with the code: `chainId=solana` is the app's existing network switch
// (useChainIdSearchParam). The GT Points holders list builds the same link.
export function getSolanaReferralLink(code: string) {
  return `${getRootUrl()}/trade/?${REFERRAL_CODE_QUERY_PARAM}=${getReferralCodeLinkParam(code)}&chainId=${SOLANA_SEARCH_PARAM}`;
}

export type SolanaTraderPoint = {
  /** Start of the bucket, in seconds */
  timestamp: number;
  /** USD with USD_DECIMALS (30), like the EVM referral stats */
  volumeUsd: bigint;
  /** USD with USD_DECIMALS (30) */
  discountsUsd: bigint;
};

export type SolanaReferralActivity = {
  id: string;
  /** In seconds */
  timestamp: number;
  referee: string;
  /** GT with SOLANA_GT_DECIMALS */
  gtReward: bigint;
  /** GT with SOLANA_GT_DECIMALS; undefined for historical rewards before sellable quota existed */
  sellableQuota: bigint | undefined;
};

/** GT earned and sellable quota earned per referee are summed from `activity` for the chosen 7d / 30d / 90d range */
export type SolanaReferee = {
  address: string;
  /** In seconds */
  joinedAt: number;
  /** In seconds; undefined = no trades yet, or not known yet when `SolanaAffiliateData.isLastTradeKnown` is false */
  lastTradeAt: number | undefined;
};

export type SolanaGtHolder = {
  rank: number;
  address: string;
  /** Known accounts, e.g. the GMX GT Vault */
  name?: string;
  /** GT with SOLANA_GT_DECIMALS */
  gtBalance: bigint;
  referralCode: string | undefined;
};

export type SolanaAffiliateData = {
  code: string;
  /** Share of the referral rewards the affiliate receives (50-100%), set by their VIP tier; undefined = not known yet */
  rewardRatePercent: number | undefined;
  /** Every referee who has used the code */
  totalReferrals: number;
  /** Referees who generated referral rewards in the last 7 days */
  activeReferrals: number;
  /** Every reward of the last 90 days, newest first: the page filters 7d/30d/90d and pages in the browser.
   * Each `referee` must also be in `referees`, or its rewards don't show on the Referees tab. */
  activity: SolanaReferralActivity[];
  /** Every referee; the Referees tab lists those with rewards in the chosen range (sorted and paged in the browser) */
  referees: SolanaReferee[];
  /** False while the last trade times load or after they fail: the Last trade column shows "—", not "No trades yet" */
  isLastTradeKnown: boolean;
};

export type SolanaReferralsData = {
  account: string | undefined;
  isWalletInitializing: boolean;
  /** First load only. Previous data is kept while refetching for the same wallet so forms do not reset. */
  isLoading: boolean;
  /** Initial on-chain load failure; prevents failed RPC reads from appearing as "no referral code". */
  loadError?: Error;
  retryLoad?: () => void;
  /** Referral code the trader applied; undefined = none */
  appliedCode: string | undefined;
  /** The trader's whole trading fee discount, in percent (12.7 means 12.7%): 100 × (1 − (1 − VIP) × (1 − 0.10)),
   * e.g. 12.7 for a 3% VIP discount. undefined = not known yet; the active-code card then shows the 10% referral part. */
  tradingFeeDiscountPercent: number | undefined;
  /** Trader volume and discounts, one point per hour, in any order. Send the whole history:
   * Total shows all of it, and each range compares with the period before it. */
  traderPoints: SolanaTraderPoint[];
  isTraderVolumeLoading?: boolean;
  isTraderVolumeError?: boolean;
  retryTraderVolume?: () => void;
  /** False while the gmx-api historical trader discounts endpoint (TRD-309 / TRD-345) is unavailable. */
  isDiscountsAvailable?: boolean;
  /** The affiliate's own code and stats; undefined = no code yet */
  affiliate: SolanaAffiliateData | undefined;
  isAffiliateStatsLoading?: boolean;
  isAffiliateStatsError?: boolean;
  retryAffiliateStats?: () => void;
  topHolders: SolanaGtHolder[];
  /** Resolves once the code is applied; rejects with an Error whose message is shown in a toast (e.g. "Referral code does not exist") */
  applyCode: (code: string) => Promise<void>;
  /** Resolves once the code exists; rejects with an Error whose message is shown in a toast (e.g. "Referral code already taken") */
  createCode: (code: string) => Promise<void>;
};

import { address } from "@solana/kit";

import { GMSOL_STORE_ADDRESS } from "config/gmsol/program";
import { getGmsolUserAddress } from "domain/gmsol/transactions/addresses";
import { shortenSolanaAddress } from "domain/referrals/solana/solanaAddress";
import { fetchSolanaAccounts } from "lib/solana/rpc";
import { bigMath } from "sdk/utils/bigmath";
import { getGmsolOrderFeeDiscountFactor, GMSOL_PRECISION } from "sdk/utils/gmsol";

import {
  decodeGmsolReferralCodeV2,
  decodeGmsolStoreReferralState,
  decodeGmsolUserHeader,
  type EncodedSolanaAccount,
} from "./decoders";

const PERCENT_BPS_SCALE = 10_000n;

export type GmsolReferralOnChainSnapshot = {
  owner: string;
  hasReferrer: boolean;
  referrerOwner: string | undefined;
  appliedCode: string | undefined;
  ownCode: string | undefined;
  gtRank: number;
  rewardRatePercent: number;
  onChainTradingFeeDiscountPercent: number;
};

export function gmsolFactor20ToPercent(factor20: bigint): number {
  const bps = bigMath.mulDiv(factor20, PERCENT_BPS_SCALE, GMSOL_PRECISION);
  return Number(bps) / 100;
}

function decodeOptionalReferralCode(
  account: EncodedSolanaAccount | null | undefined,
  expected: { store: string; owner: string }
): string | undefined {
  if (!account) {
    return undefined;
  }
  const decoded = decodeGmsolReferralCodeV2(account);
  if (decoded.store !== expected.store) {
    throw new Error("Solana ReferralCodeV2 store mismatch");
  }
  if (decoded.owner !== expected.owner) {
    return undefined;
  }
  return decoded.code;
}

export async function fetchGmsolReferralOnChainState(owner: string): Promise<GmsolReferralOnChainSnapshot> {
  const userPda = await getGmsolUserAddress(owner);
  const [storeAccount, userAccount] = await fetchSolanaAccounts([address(GMSOL_STORE_ADDRESS), address(userPda)]);

  if (!storeAccount) {
    throw new Error("Solana Store account is unavailable");
  }
  const store = decodeGmsolStoreReferralState(storeAccount);
  const user = userAccount ? decodeGmsolUserHeader(userAccount, { owner, store: GMSOL_STORE_ADDRESS }) : undefined;

  const gtRank = Math.min(Math.max(0, user?.gtRank ?? 0), store.maxRank);
  const rewardRatePercent = gmsolFactor20ToPercent(store.referralRewardFactors[gtRank] ?? 0n);

  const hasReferrer = Boolean(user?.referrer);
  const combinedDiscountFactor20 = getGmsolOrderFeeDiscountFactor({
    config: {
      maxRank: store.maxRank,
      byRank: store.orderFeeDiscountFactors,
      referredUser: store.orderFeeDiscountForReferredUser,
    },
    rank: gtRank,
    isReferred: hasReferrer,
  });
  const onChainTradingFeeDiscountPercent = gmsolFactor20ToPercent(combinedDiscountFactor20);

  let ownCode: string | undefined;
  let appliedCode: string | undefined;

  const referrerOwner = user?.referrer;
  const referrerUserPda = referrerOwner ? await getGmsolUserAddress(referrerOwner) : undefined;

  const secondBatchAddresses: string[] = [];
  const ownCodeIndex = user?.referralCodeAddress ? secondBatchAddresses.push(user.referralCodeAddress) - 1 : -1;
  const referrerUserIndex = referrerUserPda ? secondBatchAddresses.push(referrerUserPda) - 1 : -1;

  if (secondBatchAddresses.length > 0) {
    const secondBatch = await fetchSolanaAccounts(secondBatchAddresses.map((addr) => address(addr)));

    if (ownCodeIndex >= 0) {
      ownCode = decodeOptionalReferralCode(secondBatch[ownCodeIndex], {
        store: GMSOL_STORE_ADDRESS,
        owner,
      });
    }

    if (referrerUserIndex >= 0 && referrerOwner) {
      const referrerUserAccount = secondBatch[referrerUserIndex];
      const referrerUser = referrerUserAccount
        ? decodeGmsolUserHeader(referrerUserAccount, { owner: referrerOwner, store: GMSOL_STORE_ADDRESS })
        : undefined;

      if (referrerUser?.referralCodeAddress) {
        const [referrerCodeAccount] = await fetchSolanaAccounts([address(referrerUser.referralCodeAddress)]);
        appliedCode = decodeOptionalReferralCode(referrerCodeAccount, {
          store: GMSOL_STORE_ADDRESS,
          owner: referrerOwner,
        });
      }
    }
  }

  // If a referrer transferred their ReferralCodeV2 away after the trader bound them,
  // `user.referrer` stays bound on-chain and `set_referrer` cannot be called again (`ReferrerHasBeenSet`).
  // Fall back to the shortened referrer wallet address so the trader still enters Trader Benefits.
  if (hasReferrer && !appliedCode && referrerOwner) {
    appliedCode = shortenSolanaAddress(referrerOwner);
  }

  return {
    owner,
    hasReferrer,
    referrerOwner,
    appliedCode,
    ownCode,
    gtRank,
    rewardRatePercent,
    onChainTradingFeeDiscountPercent,
  };
}

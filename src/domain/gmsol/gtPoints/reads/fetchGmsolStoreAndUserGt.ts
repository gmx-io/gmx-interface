import { address } from "@solana/kit";

import { GMSOL_STORE_ADDRESS } from "config/gmsol/program";
import { getGmsolUserAddress } from "domain/gmsol/transactions/addresses";
import { fetchSolanaAccounts } from "lib/solana/rpc";
import { getGmsolFactorPercent, getGmsolMintingPriceUsd30 } from "sdk/utils/gmsol";

import type { VipTier } from "components/GtPoints/gtPointsTypes";

import {
  decodeGmsolStoreGt,
  decodeGmsolUserHeader,
  type GmsolStoreGtState,
  type GmsolUserHeaderState,
} from "../decoders/storeGtDecoder";

export type GmsolStoreAndUserGtSnapshot = {
  store: GmsolStoreGtState;
  user: GmsolUserHeaderState | undefined;
  userPda: string | undefined;
  mintingPriceUsd30: bigint;
  vipTiers: VipTier[];
  referralFeeDiscountPercent: number;
};

export function buildVipTiersFromStore(store: GmsolStoreGtState): VipTier[] {
  const tiers: VipTier[] = [];
  for (let level = 0; level <= store.maxRank; level++) {
    const minGt = level === 0 ? 0n : (store.ranks[level - 1] ?? 0n);
    const feeDiscount = getGmsolFactorPercent(store.orderFeeDiscountFactors[level] ?? 0n);
    const referralRewards = getGmsolFactorPercent(store.referralRewardFactors[level] ?? 0n);
    tiers.push({ level, minGt, feeDiscount, referralRewards });
  }
  return tiers;
}

export async function fetchGmsolStoreAndUserGt(owner: string | undefined): Promise<GmsolStoreAndUserGtSnapshot> {
  const userPda = owner ? await getGmsolUserAddress(owner) : undefined;
  const keys = userPda ? [address(GMSOL_STORE_ADDRESS), address(userPda)] : [address(GMSOL_STORE_ADDRESS)];
  const accounts = await fetchSolanaAccounts(keys);

  const storeAccount = accounts[0];
  if (!storeAccount) {
    throw new Error("Solana Store account is unavailable");
  }
  const store = decodeGmsolStoreGt(storeAccount);

  const rawUserAccount = userPda ? accounts[1] : null;
  const user =
    owner && rawUserAccount
      ? decodeGmsolUserHeader(rawUserAccount, { owner, store: GMSOL_STORE_ADDRESS })
      : undefined;

  const mintingPriceUsd30 = getGmsolMintingPriceUsd30({
    mintingCostRaw: store.mintingCost,
    gtDecimals: store.decimals,
  });

  const vipTiers = buildVipTiersFromStore(store);
  // A zero factor means the protocol gives referred users no discount: show 0, not a default.
  const referralFeeDiscountPercent = getGmsolFactorPercent(store.orderFeeDiscountForReferredUser);

  return {
    store,
    user,
    userPda,
    mintingPriceUsd30,
    vipTiers,
    referralFeeDiscountPercent,
  };
}

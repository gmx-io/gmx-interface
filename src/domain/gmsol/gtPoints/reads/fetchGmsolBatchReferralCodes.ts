import { address } from "@solana/kit";

import { GMSOL_STORE_ADDRESS } from "config/gmsol/program";
import { getGmsolUserAddress } from "domain/gmsol/transactions/addresses";
import { fetchSolanaAccounts } from "lib/solana/rpc";

import { decodeGmsolReferralCode, decodeGmsolUserHeader } from "../decoders/storeGtDecoder";

// Per-owner in-memory cache (keyed by store + owner) with a 2-minute TTL so paging back and forth
// through the Top 1,000 Holders table or navigating between GT Points and Referrals (TRD-114) reuses resolved codes.
const REFERRAL_CODE_CACHE_TTL_MS = 120_000;
const referralCodeCache = new Map<string, { code: string | null; expiresAt: number }>();

export function clearGmsolReferralCodeCache(owner?: string) {
  if (!owner) {
    referralCodeCache.clear();
    return;
  }
  referralCodeCache.delete(`${GMSOL_STORE_ADDRESS}:${owner}`);
}

/**
 * Batch-reads on-chain referral codes for a list of Solana wallet addresses (`owners`)
 * using `fetchSolanaAccounts` (chunked to <= 100 accounts per `getMultipleAccounts` RPC call).
 * Shared between GT Points Top 1,000 Holders and TRD-114 Solana Referrals.
 */
export async function fetchGmsolBatchReferralCodes(
  owners: readonly string[]
): Promise<Record<string, string>> {
  const uniqueOwners = [...new Set(owners.filter(Boolean))];
  if (uniqueOwners.length === 0) {
    return {};
  }

  const now = Date.now();
  const resolved: Record<string, string> = {};
  const uncachedOwners: string[] = [];

  for (const owner of uniqueOwners) {
    const cacheKey = `${GMSOL_STORE_ADDRESS}:${owner}`;
    const cached = referralCodeCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      if (cached.code) {
        resolved[owner] = cached.code;
      }
    } else {
      uncachedOwners.push(owner);
    }
  }

  if (uncachedOwners.length === 0) {
    return resolved;
  }

  const userPdas = await Promise.all(uncachedOwners.map((owner) => getGmsolUserAddress(owner)));
  const userAccounts = await fetchSolanaAccounts(userPdas.map((pda) => address(pda)));

  const ownersWithCodePda: { owner: string; codePda: string }[] = [];
  userAccounts.forEach((account, index) => {
    const owner = uncachedOwners[index]!;
    if (!account) {
      referralCodeCache.set(`${GMSOL_STORE_ADDRESS}:${owner}`, {
        code: null,
        expiresAt: now + REFERRAL_CODE_CACHE_TTL_MS,
      });
      return;
    }
    const decodedUser = decodeGmsolUserHeader(account, { owner, store: GMSOL_STORE_ADDRESS });
    if (!decodedUser?.referralCodeAddress) {
      referralCodeCache.set(`${GMSOL_STORE_ADDRESS}:${owner}`, {
        code: null,
        expiresAt: now + REFERRAL_CODE_CACHE_TTL_MS,
      });
      return;
    }
    ownersWithCodePda.push({ owner, codePda: decodedUser.referralCodeAddress });
  });

  if (ownersWithCodePda.length === 0) {
    return resolved;
  }

  const codeAccounts = await fetchSolanaAccounts(ownersWithCodePda.map((entry) => address(entry.codePda)));
  codeAccounts.forEach((account, index) => {
    const { owner } = ownersWithCodePda[index]!;
    const code = account
      ? decodeGmsolReferralCode(account, { store: GMSOL_STORE_ADDRESS, owner })
      : undefined;
    referralCodeCache.set(`${GMSOL_STORE_ADDRESS}:${owner}`, {
      code: code ?? null,
      expiresAt: now + REFERRAL_CODE_CACHE_TTL_MS,
    });
    if (code) {
      resolved[owner] = code;
    }
  });

  return resolved;
}

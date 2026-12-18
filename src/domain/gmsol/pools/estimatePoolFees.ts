import { bigMath } from "sdk/utils/bigmath";
import type { ProgressiveTokensData } from "sdk/utils/tokens/types";

// Independent of past earned fees: staking changes current holdings, not the projected rate.
export function estimateGmsolPoolFees(tokens: ProgressiveTokensData | undefined, apys: Record<string, bigint>) {
  const byMarketAddress: Record<string, bigint> = {};
  let total = 0n;
  let isComplete = tokens !== undefined;
  for (const token of Object.values(tokens ?? {})) {
    if (token.symbol !== "GM") continue;
    const { walletBalance, stakedBalance, prices } = token;
    if (walletBalance === undefined || stakedBalance === undefined) {
      isComplete = false;
      continue;
    }
    const balance = walletBalance + stakedBalance;
    if (balance === 0n) {
      byMarketAddress[token.address] = 0n;
      continue;
    }
    const apy = apys[token.address];
    if (!prices || apy === undefined) {
      isComplete = false;
      continue;
    }
    const value = bigMath.mulDiv(balance * prices.maxPrice, apy, 10n ** BigInt(token.decimals + 30));
    byMarketAddress[token.address] = value;
    total += value;
  }
  return { byMarketAddress, total: isComplete ? total : undefined };
}

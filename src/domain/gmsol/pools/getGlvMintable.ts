import type { TokenData, TokensData } from "domain/synthetics/tokens";
import { bigMath } from "sdk/utils/bigmath";
import { gmsolUsdToAppUsd } from "sdk/utils/gmsol/units";

import type { GmsolGlvAccount } from "./fetchGlvAccounts";

// Protocol balances and mint supply are u64, even when no configuration cap is set.
const U64_MAX = (1n << 64n) - 1n;
const LP_UNIT = 10n ** 9n;
const max = (a: bigint, b: bigint) => (a > b ? a : b);
const min = (a: bigint, b: bigint) => (a < b ? a : b);

/** Estimated GLV capacity under the vault's constituent caps, before execution fees/price impact. */
export function getGmsolGlvMintable(glv: GmsolGlvAccount, token: TokenData, marketTokens: TokensData) {
  if (token.address !== glv.address || token.decimals !== 9 || token.prices.maxPrice <= 0n)
    throw new Error("Invalid Solana GLV capacity token");
  let value = 0n;
  for (const market of glv.markets) {
    if (!market.isDepositAllowed) continue;
    const gm = marketTokens[market.address];
    if (!gm || gm.decimals !== 9 || gm.prices.maxPrice <= 0n)
      throw new Error("Solana GLV constituent capacity price is unavailable");
    // GlvMarketConfig::validate_balance (7fe4008292ff): each zero cap is independently disabled.
    const amountCap = market.maxAmount > 0n ? market.maxAmount : U64_MAX;
    const amountCapacityUsd = bigMath.mulDiv(max(0n, amountCap - market.balance), gm.prices.maxPrice, LP_UNIT);
    const currentValue = bigMath.mulDiv(market.balance, gm.prices.maxPrice, LP_UNIT);
    const capacityUsd =
      market.maxValue > 0n
        ? min(amountCapacityUsd, max(0n, gmsolUsdToAppUsd(market.maxValue) - currentValue))
        : amountCapacityUsd;
    // Clamp each constituent before adding; an over-cap pool must not cancel another pool's capacity.
    value += capacityUsd;
  }
  const byValue = bigMath.mulDiv(value, LP_UNIT, token.prices.maxPrice);
  const mintableAmount = min(byValue, max(0n, U64_MAX - glv.supply));
  return {
    mintableAmount,
    mintableUsd: bigMath.mulDiv(mintableAmount, token.prices.maxPrice, LP_UNIT),
  };
}

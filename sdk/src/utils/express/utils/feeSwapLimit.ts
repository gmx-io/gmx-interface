import { DEFAULT_ALLOWED_SWAP_SLIPPAGE_BPS, BASIS_POINTS_DIVISOR_BIGINT } from "configs/factors";
import { bigMath } from "utils/bigmath";
import { convertToTokenAmount } from "utils/tokens";

import type { BuiltGlobalExpressParams } from "./globalExpressParams";

export function getFeeSwapLimit(
  { gasPaymentToken, relayerFeeToken, gasLimits }: BuiltGlobalExpressParams,
  isSubaccount: boolean
) {
  if (gasPaymentToken.address === relayerFeeToken.address) return undefined;

  const { maxRelayFeeSwapUsd, maxRelayFeeSwapUsdForSubaccount } = gasLimits;
  if (maxRelayFeeSwapUsd === undefined) return 0n;
  const limit = isSubaccount
    ? bigMath.min(maxRelayFeeSwapUsd, maxRelayFeeSwapUsdForSubaccount ?? 0n)
    : maxRelayFeeSwapUsd;
  const swapBudget = bigMath.mulDiv(
    limit,
    BASIS_POINTS_DIVISOR_BIGINT - DEFAULT_ALLOWED_SWAP_SLIPPAGE_BPS,
    BASIS_POINTS_DIVISOR_BIGINT
  );
  return convertToTokenAmount(swapBudget, gasPaymentToken.decimals, gasPaymentToken.prices.maxPrice) ?? 0n;
}

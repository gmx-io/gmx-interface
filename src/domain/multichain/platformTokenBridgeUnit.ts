import { PLATFORM_TOKEN_OFT_SHARED_DECIMALS } from "config/multichain";
import { expandDecimals, roundUpDivision } from "lib/numbers";

export function getPlatformTokenBridgeUnit(decimals: number): bigint {
  return expandDecimals(1, decimals - PLATFORM_TOKEN_OFT_SHARED_DECIMALS);
}

export function roundToPlatformTokenBridgeUnit(amount: bigint, decimals: number, rounding: "down" | "up"): bigint {
  const unit = getPlatformTokenBridgeUnit(decimals);

  return rounding === "down" ? (amount / unit) * unit : roundUpDivision(amount, unit) * unit;
}

import { expandDecimals, roundUpDivision } from "lib/numbers";

// Every GM and GLV OFT has sharedDecimals = 6: `send` delivers whole units of 10^(decimals - 6) and keeps the rest
const PLATFORM_TOKEN_OFT_SHARED_DECIMALS = 6;

export function getPlatformTokenBridgeUnit(decimals: number): bigint {
  return expandDecimals(1, decimals - PLATFORM_TOKEN_OFT_SHARED_DECIMALS);
}

export function roundToPlatformTokenBridgeUnit(amount: bigint, decimals: number, rounding: "down" | "up"): bigint {
  const unit = getPlatformTokenBridgeUnit(decimals);

  return rounding === "down" ? (amount / unit) * unit : roundUpDivision(amount, unit) * unit;
}

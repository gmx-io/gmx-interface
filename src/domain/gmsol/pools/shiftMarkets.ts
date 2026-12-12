import { GMSOL_MARKETS, type GmsolMarketConfig } from "config/gmsol/markets";

// Store Market::validate_shiftable at 7fe4008292ff compares each collateral mint.
export function getGmsolShiftTargets(fromAddress: string): GmsolMarketConfig[] {
  const source = GMSOL_MARKETS.find((market) => market.marketTokenAddress === fromAddress);
  if (!source) return [];
  return GMSOL_MARKETS.filter(
    (target) =>
      target.marketTokenAddress !== fromAddress &&
      target.longTokenAddress === source.longTokenAddress &&
      target.shortTokenAddress === source.shortTokenAddress
  );
}

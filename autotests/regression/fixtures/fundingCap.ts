export type FundingMarket = {
  longsPayShorts: boolean;
  fundingFactorPerSecond: string;
  maxFundingFactorPerSecondLong: string;
  maxFundingFactorPerSecondShort: string;
};

export function fundingBreach(market: FundingMarket) {
  if (typeof market.longsPayShorts !== "boolean") throw new Error("Missing funding direction");
  const key = market.longsPayShorts ? "maxFundingFactorPerSecondLong" : "maxFundingFactorPerSecondShort";
  const funding = BigInt(market.fundingFactorPerSecond);
  if (funding > BigInt(market[key])) return { key, funding } as const;
}

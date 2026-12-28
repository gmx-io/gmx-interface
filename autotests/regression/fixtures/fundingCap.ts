import { expect } from "@playwright/test";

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

type FundingCheck = NonNullable<ReturnType<typeof fundingBreach>> & { address: string; onChainCap: bigint };

export async function recheckFundingCaps(
  checks: FundingCheck[],
  readMarkets: () => Promise<Map<string, FundingMarket>>,
  intervalMs = 5_000
) {
  // A higher on-chain cap must catch up on the original paying side. The current rate
  // must fit the current paying side's cap in both refresh windows.
  for (const waitForConfig of [false, true]) {
    const group = checks.filter(({ funding, onChainCap }) => funding <= onChainCap === waitForConfig);
    if (!group.length) continue;
    await expect
      .poll(
        async () => {
          const markets = await readMarkets();
          return group.flatMap(({ address, funding, key }) => {
            const updated = markets.get(address);
            if (!updated) return [`${address}: market missing`];
            if (waitForConfig && BigInt(updated[key]) < funding) return [`${address}: ${key} < ${funding}`];
            const current = fundingBreach(updated);
            return current ? [`${address}: ${current.key} < ${current.funding}`] : [];
          });
        },
        { intervals: [intervalMs], timeout: intervalMs * (waitForConfig ? 15 : 4) }
      )
      .toEqual([]);
  }
}

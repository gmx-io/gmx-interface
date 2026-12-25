import { expect, type Locator, type Page } from "@playwright/test";

import { getTokenBySymbol } from "../../../sdk/src/configs/tokens";
import { displayedNumber } from "./displayedNumber";

export type Quote = { pay: number; receive: number; impact: number; fee: number };

export function relativeDiff(actual: number, expected: number) {
  return Math.abs(actual / expected - 1);
}

// USD price per token from the latest tickers response the page received: the keeper's /prices/tickers list
// (price per smallest unit) or the API's /v1/prices/tickers object (price per token, keyed by address).
export function watchTickerPrices(page: Page, chainId: number) {
  let readPrice: (symbol: string, side: "minPrice" | "maxPrice") => number = () => NaN;
  page.on("response", async (response) => {
    if (!/\/prices\/tickers$/.test(new URL(response.url()).pathname) || !response.ok()) return;
    const body = await response.json().catch(() => undefined);
    if (Array.isArray(body)) {
      const tickers: { tokenSymbol: string; minPrice: string; maxPrice: string }[] = body;
      readPrice = (symbol, side) => {
        const ticker = tickers.find((t) => t.tokenSymbol === symbol);
        return ticker ? Number(ticker[side]) / 10 ** (30 - getTokenBySymbol(chainId, symbol).decimals) : NaN;
      };
    } else if (body?.prices) {
      const prices: Record<string, { minPrice: string; maxPrice: string }> = body.prices;
      readPrice = (symbol, side) => {
        const ticker = prices[getTokenBySymbol(chainId, symbol).address];
        return ticker ? Number(ticker[side]) / 1e30 : NaN;
      };
    }
  });
  // NaN until the first response arrives, so expect.poll keeps retrying.
  return (symbol: string, side: "minPrice" | "maxPrice") => readPrice(symbol, side);
}

export function usdText(section: Locator) {
  return section.getByText(/^\$\s*[\d,]+(\.\d+)?$/).first();
}

// "+ 0.006% / - 0.050%" -> { impact: 0.006, fee: -0.05 }
export async function impactAndFee(row: Locator) {
  const [impact, fee] = (await row.innerText()).split("/").map(displayedNumber);
  return { impact, fee };
}

// Tooltip rows rendered as "Label", "(x% of ... amount)", "-$ y".
export function feeBreakdown(text: string) {
  const lines = text.split("\n").map((line) => line.trim());
  const items: { label: string; percent: number; usd: number }[] = [];
  lines.forEach((line, i) => {
    if (i > 0 && /^\(.*% of/.test(line)) {
      items.push({ label: lines[i - 1], percent: displayedNumber(line), usd: displayedNumber(lines[i + 1] ?? "") });
    }
  });
  return items;
}

// Waits until pay/receive USD and the impact/fee row describe the same quote, so stale values are not read.
export async function settledQuote(
  parts: { pay: Locator; receive: Locator; row: Locator },
  expectedPayUsd?: number,
  tolerance = 0.005
): Promise<Quote> {
  let quote: Quote | undefined;
  await expect
    .poll(
      async () => {
        const pay = displayedNumber(await parts.pay.innerText());
        const receive = displayedNumber(await parts.receive.innerText());
        const { impact, fee } = await impactAndFee(parts.row);
        quote = { pay, receive, impact, fee };
        return (
          pay > 0 &&
          (expectedPayUsd === undefined || relativeDiff(pay, expectedPayUsd) < 0.02) &&
          relativeDiff(receive, pay * (1 + (impact + fee) / 100)) < tolerance
        );
      },
      { timeout: 30_000 }
    )
    .toBe(true);
  return quote!;
}

// Impact grows about linearly with size, so each step aims at `stepImpact`% instead of jumping past pool liquidity.
export async function quoteUntilImpact(
  search: { startUsd: number; maxUsd: number; untilImpact: number; stepImpact: number; maxStep: number },
  quoteAt: (usd: number) => Promise<Quote>
) {
  let quote: Quote | undefined;
  for (
    let usd = search.startUsd;
    !quote || quote.impact > -search.untilImpact;
    usd *=
      quote.impact < 0 ? Math.min(search.maxStep, Math.max(1.1, search.stepImpact / -quote.impact)) : search.maxStep
  ) {
    expect(usd, "price impact never reached the warning threshold").toBeLessThan(search.maxUsd);
    quote = await quoteAt(usd);
  }
  return quote;
}

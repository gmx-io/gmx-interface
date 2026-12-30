import { afterEach, expect, it, vi } from "vitest";

import type { LibrarySymbolInfo } from "charting_library";
import { ARBITRUM } from "config/chains";
import { DataFeed } from "domain/tradingview/DataFeed";

afterEach(() => vi.useRealTimers());

it("waits for the selected symbol's price before resolving its scale TRD-398", async () => {
  vi.useFakeTimers();
  const enaPrice = 1217n * 10n ** 26n;

  for (const expiresBeforeCallback of [false, true]) {
    let price: bigint | undefined = expiresBeforeCallback ? enaPrice : undefined;
    const resolved: LibrarySymbolInfo[] = [];
    const feed = new DataFeed(ARBITRUM, { fetchOracleCandles: async () => [] });

    try {
      feed.setTokenPriceGetter((symbol) => (symbol === "ENA" ? price : 120n * 10n ** 30n));
      feed.resolveSymbol("ENA", (info) => resolved.push(info));
      price = undefined;
      await vi.runOnlyPendingTimersAsync();

      // Other symbols' updates must not resolve ENA or discard its pending resolution.
      feed.notifyPricesReady();
      feed.notifyPricesReady();
      expect(resolved).toEqual([]);

      price = enaPrice;
      feed.notifyPricesReady();
      feed.notifyPricesReady();
      expect(resolved).toMatchObject([{ name: "ENA", pricescale: 100000, minmov: 1 }]);
    } finally {
      feed.destroy();
    }
  }
});

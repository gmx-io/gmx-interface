import type * as GmsolSdk from "@gmsol-labs/gmsol-sdk";
import * as bindings from "@gmsol-labs/gmsol-sdk/index_bg.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, expect, it, vi } from "vitest";

import { getGmsolMarketTokenPrices } from "../marketTokenPricing";
import fixture from "./fixtures/marketViews.json";

const sdk = bindings as typeof GmsolSdk & { __wbg_set_wasm: (exports: WebAssembly.Exports) => void };
beforeAll(async () => {
  const bytes = readFileSync(resolve("vendor/gmsol-sdk/index_bg.wasm"));
  const { instance } = await WebAssembly.instantiate(bytes, { "./index_bg.js": bindings });
  sdk.__wbg_set_wasm(instance.exports);
  (instance.exports.__wbindgen_start as () => void)();
});

afterEach(() => vi.useRealTimers());

it.each(fixture.markets)("matches recorded on-chain LP price views with the pinned WASM: $name", (entry) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(entry.now * 1000);
  const market = sdk.Market.decode_from_base64(entry.data);
  const model = market.to_model(BigInt(entry.supply));
  const range = (price: { min: string; max: string }) => ({ min: BigInt(price.min), max: BigInt(price.max) });
  const prices = {
    index_token: range(entry.prices.index),
    long_token: range(entry.prices.long),
    short_token: range(entry.prices.short),
  };
  try {
    const deposit = getGmsolMarketTokenPrices(model, prices, true);
    const withdrawal = getGmsolMarketTokenPrices(model, prices, false);
    const nativePrice = (value: string) =>
      BigInt(`0x${Buffer.from(value, "hex").reverse().toString("hex")}`) * 10n ** 10n;
    expect(deposit.maxPrice).toBe(nativePrice(entry.returns[4]));
    expect(withdrawal.minPrice).toBe(nativePrice(entry.returns[5]));
    if (entry.name.includes("at index price")) {
      const trader = model.market_token_price({ prices, pnl_factor: "max_for_trader", maximize: false });
      expect(withdrawal.minPrice).not.toBe(trader * 10n ** 10n);
    }
  } finally {
    model.free();
    market.free();
  }
});

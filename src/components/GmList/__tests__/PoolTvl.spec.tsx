import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import { ARBITRUM } from "config/chains";
import { getTokenBySymbol } from "sdk/configs/tokens";

import { PoolTvl } from "../PoolTvl";

const token = { ...getTokenBySymbol(ARBITRUM, "GM"), totalSupply: 0n };
const pricedToken = { ...token, prices: { minPrice: 10n ** 30n, maxPrice: 10n ** 30n } };

afterEach(cleanup);

it("shows loading until a price is available, then shows zero TVL for an empty pool", () => {
  const cell = render(<PoolTvl token={token} multiline />);
  expect(cell.container.querySelector('[aria-busy="true"]')).not.toBeNull();
  expect(cell.container.textContent).not.toContain("$");
  cell.rerender(<PoolTvl token={pricedToken} multiline />);
  expect(cell.container.querySelector('[aria-busy="true"]')).toBeNull();
  expect(cell.container.textContent?.replace(/\s/g, "")).toBe("$0.00(0.00GM)");
});

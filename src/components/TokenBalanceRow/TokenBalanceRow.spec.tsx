import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { USD_DECIMALS } from "config/factors";
import { expandDecimals } from "lib/numbers";

import { HAIR_SPACE } from "components/NumericValue/NumericValue";

import { TokenBalanceRow } from "./TokenBalanceRow";

afterEach(cleanup);

const USDC = 10n ** 6n;
const usd = (amount: number) => expandDecimals(amount, USD_DECIMALS);

function renderRow(balance: bigint | undefined, balanceUsd: bigint | undefined) {
  const { container } = render(
    <TokenBalanceRow
      symbol="USDC"
      subtitle="USD Coin"
      balance={balance}
      balanceUsd={balanceUsd}
      decimals={6}
      isStable
    />
  );

  return container.textContent;
}

describe("TokenBalanceRow", () => {
  it("shows the balance and its USD value", () => {
    expect(renderRow(2450n * USDC, usd(2449))).toBe(`USDCUSD Coin2,450.00$${HAIR_SPACE}2,449.00`);
  });

  it("shows one dash and no USD value when the balance is empty or not loaded", () => {
    expect(renderRow(0n, 0n)).toBe("USDCUSD Coin-");
    expect(renderRow(undefined, undefined)).toBe("USDCUSD Coin-");
  });

  it("keeps the balance and shows a dash for the USD value when there is no price", () => {
    expect(renderRow(2450n * USDC, undefined)).toBe("USDCUSD Coin2,450.00-");
  });
});

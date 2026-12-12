import { expect, it } from "vitest";

import { getGmsolDepositAmounts } from "../liquidityFormAmounts";

const base = {
  marketMint: "gm",
  longMint: "wsol",
  shortMint: "usdc",
  payMint: "wsol",
  isGlv: false,
  pair: false,
  firstAmount: 10n,
  secondAmount: 20n,
};

it("maps single collateral and pair amounts without adding an undisplayed input", () => {
  expect(getGmsolDepositAmounts(base)).toEqual({ longAmount: 10n, shortAmount: 0n, marketTokenAmount: undefined });
  expect(getGmsolDepositAmounts({ ...base, payMint: "usdc" })).toEqual({
    longAmount: 0n,
    shortAmount: 10n,
    marketTokenAmount: undefined,
  });
  expect(getGmsolDepositAmounts({ ...base, pair: true })).toEqual({
    longAmount: 10n,
    shortAmount: 20n,
    marketTokenAmount: undefined,
  });
});

it.each([false, true])("counts a shared long/short mint once (pair=%s)", (pair) => {
  expect(getGmsolDepositAmounts({ ...base, longMint: "usdc", payMint: "usdc", pair })).toEqual({
    longAmount: 10n,
    shortAmount: 0n,
    marketTokenAmount: undefined,
  });
});

it("keeps GM deposits into a GLV separate from collateral deposits", () => {
  expect(getGmsolDepositAmounts({ ...base, isGlv: true, payMint: "gm" })).toEqual({
    longAmount: 0n,
    shortAmount: 0n,
    marketTokenAmount: 10n,
  });
});

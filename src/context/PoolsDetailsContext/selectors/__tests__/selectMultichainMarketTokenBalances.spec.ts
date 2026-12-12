import { expect, it } from "vitest";

import { ARBITRUM, AVALANCHE, GMX_ACCOUNT_PSEUDO_CHAIN_ID, SOLANA_NETWORK_ID } from "config/chains";
import type { SyntheticsState } from "context/SyntheticsStateContext/SyntheticsStateContextProvider";
import type { ProgressiveTokenData } from "domain/tokens";

import { selectMultichainMarketTokenBalances } from "../selectMultichainMarketTokenBalances";

const USD = 10n ** 30n;
const LP = 10n ** 9n;

function state(tokens: Record<string, Partial<ProgressiveTokenData>>, networkId = SOLANA_NETWORK_ID) {
  return {
    globals: {
      chainId: ARBITRUM,
      networkId,
      progressiveDepositMarketTokensData: tokens,
      // EVM account and source-chain balances must not leak into Solana totals.
      multichainMarketTokensBalancesResult: { tokenBalances: { [AVALANCHE]: { gm: 99n * LP } } },
    },
  } as unknown as SyntheticsState;
}

it("values wallet and staked LP once, including staking-only assets, without changing spendable balances TRD-116", () => {
  const gm = {
    address: "gm",
    decimals: 9,
    balance: 2n * LP,
    walletBalance: 2n * LP,
    stakedBalance: 3n * LP,
    gmxAccountBalance: 99n * LP,
    prices: { minPrice: 2n * USD, maxPrice: 2n * USD },
  };
  const glv = {
    address: "glv",
    decimals: 9,
    balance: 0n,
    walletBalance: 0n,
    stakedBalance: 4n * LP,
    prices: { minPrice: (3n * USD) / 2n, maxPrice: (3n * USD) / 2n },
  };
  expect(selectMultichainMarketTokenBalances(state({ gm, glv }))).toEqual({
    gm: {
      totalBalance: 5n * LP,
      totalBalanceUsd: 10n * USD,
      balances: { [SOLANA_NETWORK_ID]: { balance: 5n * LP, balanceUsd: 10n * USD } },
    },
    glv: {
      totalBalance: 4n * LP,
      totalBalanceUsd: 6n * USD,
      balances: { [SOLANA_NETWORK_ID]: { balance: 4n * LP, balanceUsd: 6n * USD } },
    },
  });
  expect(gm.balance).toBe(2n * LP);
  expect(gm.walletBalance).toBe(2n * LP);
  expect(glv.balance).toBe(0n);
});

it.each(["walletBalance", "stakedBalance", "prices"] as const)(
  "does not turn an unknown %s into a known zero holding TRD-116",
  (missing) => {
    const token = {
      address: "gm",
      decimals: 9,
      walletBalance: 0n,
      stakedBalance: 4n * LP,
      prices: { minPrice: USD, maxPrice: USD },
      [missing]: undefined,
    };
    expect(selectMultichainMarketTokenBalances(state({ gm: token }))).toEqual({});
  }
);

it("preserves wallet, GMX Account and source-chain balances on EVM TRD-116", () => {
  const token = {
    address: "gm",
    decimals: 9,
    walletBalance: 2n * LP,
    gmxAccountBalance: 3n * LP,
    stakedBalance: 100n * LP,
    prices: { minPrice: 2n * USD, maxPrice: 2n * USD },
  };
  const result = selectMultichainMarketTokenBalances(state({ gm: token }, ARBITRUM));
  expect(result.gm).toEqual({
    totalBalance: 104n * LP,
    totalBalanceUsd: 208n * USD,
    balances: {
      [ARBITRUM]: { balance: 2n * LP, balanceUsd: 4n * USD },
      [GMX_ACCOUNT_PSEUDO_CHAIN_ID]: { balance: 3n * LP, balanceUsd: 6n * USD },
      [AVALANCHE]: { balance: 99n * LP, balanceUsd: 198n * USD },
    },
  });
});

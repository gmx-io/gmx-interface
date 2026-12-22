import { describe, expect, it } from "vitest";

import {
  getGmsolIncreaseSolCosts,
  getGmsolSolFeeBreakdown,
  getGmsolSwapSolCosts,
  getGmsolWrapSolCosts,
  type GmsolRentExemptMinimums,
} from "../solReserve";

const rent: GmsolRentExemptMinimums = {
  wallet: 890_880n,
  tokenAccount: 2_039_280n,
  user: 4_510_080n,
  position: 5_623_680n,
  order: 18_100_000n,
};

describe("solReserve", () => {
  describe("getGmsolSolFeeBreakdown", () => {
    it.each([
      {
        name: "existing-position direct increase without TP/SL (excludes wallet rent)",
        costs: getGmsolIncreaseSolCosts({
          orderCount: 1,
          isPureMarket: false,
          hasPosition: true,
          userAccountRentNeeded: false,
          missingWalletTokenAccounts: 0,
          extraPayTokenEscrows: 0,
        }),
        // 1 tx: 5,000 + 1,400,000 * 50,000 / 1,000,000 = 75,000
        // 1 order keeper = 300,000
        // refundable: 2 escrows + 1 order = 2 * 2,039,280 + 18,100,000 = 22,178,560
        expected: {
          networkFeeLamports: 75_000n,
          keeperFeeLamports: 300_000n,
          refundableRentLamports: 22_178_560n,
          persistentRentLamports: 0n,
        },
      },
      {
        name: "routed increase with unknown wallet balances counts extra pay escrow and 3 wallet ATAs",
        costs: getGmsolIncreaseSolCosts({
          orderCount: 1,
          isPureMarket: false,
          hasPosition: true,
          userAccountRentNeeded: false,
          missingWalletTokenAccounts: undefined,
          extraPayTokenEscrows: 1,
        }),
        expected: {
          networkFeeLamports: 75_000n,
          keeperFeeLamports: 300_000n,
          refundableRentLamports: 22_178_560n + 2_039_280n,
          persistentRentLamports: 3n * 2_039_280n,
        },
      },
      {
        name: "new-position increase with attached TP/SL separates refundable order/position rent from persistent user/ATA rent",
        costs: getGmsolIncreaseSolCosts({
          orderCount: 2,
          isPureMarket: false,
          hasPosition: false,
          userAccountRentNeeded: true,
          missingWalletTokenAccounts: 1,
          extraPayTokenEscrows: 0,
        }),
        // 2 txs: 2 * 75,000 = 150,000
        // keeper: (2 orders + 1 position-cut order) * 300,000 = 900,000
        // refundable: (4 order escrows + 2 pos-cut escrows) * 2,039,280 + 1 pos + 3 orders
        // persistent: 1 missing wallet ATA * 2,039,280 + 1 user
        expected: {
          networkFeeLamports: 150_000n,
          keeperFeeLamports: 900_000n,
          refundableRentLamports: 6n * 2_039_280n + 5_623_680n + 3n * 18_100_000n,
          persistentRentLamports: 2_039_280n + 4_510_080n,
        },
      },
      {
        name: "standalone swap with existing user and token accounts has only refundable order rent",
        costs: getGmsolSwapSolCosts({
          hasUser: true,
          missingWalletTokenAccounts: 0,
        }),
        // 1 swap tx: 5,000 + 800,000 * 50,000 / 1,000,000 = 45,000
        // keeper: 300,000
        // refundable: 2 escrows + 1 order
        expected: {
          networkFeeLamports: 45_000n,
          keeperFeeLamports: 300_000n,
          refundableRentLamports: 2n * 2_039_280n + 18_100_000n,
          persistentRentLamports: 0n,
        },
      },
      {
        name: "standalone swap without user or wallet token accounts separates persistent user and ATA rent",
        costs: getGmsolSwapSolCosts({
          hasUser: false,
          missingWalletTokenAccounts: undefined,
        }),
        expected: {
          networkFeeLamports: 45_000n,
          keeperFeeLamports: 300_000n,
          refundableRentLamports: 2n * 2_039_280n + 18_100_000n,
          persistentRentLamports: 2n * 2_039_280n + 4_510_080n,
        },
      },
      {
        name: "wrap with existing WSOL account has zero keeper fee and zero rent",
        costs: getGmsolWrapSolCosts({ hasWrappedTokenAccount: true }),
        // 1 wrap tx: 5,000 + 60,000 * 50,000 / 1,000,000 = 8,000
        expected: {
          networkFeeLamports: 8_000n,
          keeperFeeLamports: 0n,
          refundableRentLamports: 0n,
          persistentRentLamports: 0n,
        },
      },
      {
        name: "wrap without WSOL account classifies wallet WSOL ATA as persistent rent",
        costs: getGmsolWrapSolCosts({ hasWrappedTokenAccount: false }),
        expected: {
          networkFeeLamports: 8_000n,
          keeperFeeLamports: 0n,
          refundableRentLamports: 0n,
          persistentRentLamports: 2_039_280n,
        },
      },
    ])("$name", ({ costs, expected }) => {
      expect(getGmsolSolFeeBreakdown(costs, rent)).toEqual(expected);
    });
  });
});

import { TOKEN_ACCOUNT_SIZE } from "lib/solana/balances";
import {
  SOLANA_LAMPORTS_PER_SIGNATURE,
  SOLANA_MAX_COMPUTE_UNITS,
  SOLANA_MICRO_LAMPORTS_PER_LAMPORT,
} from "lib/solana/constants";
import { bigMath } from "sdk/utils/bigmath";

// The keeper fee per order that the pinned WASM's create API fixes (transactions/README.md); the validator requires it.
export const GMSOL_EXECUTION_LAMPORTS = 300_000n;
export const GMSOL_WRAP_COMPUTE_UNITS = 60_000;
export const GMSOL_SWAP_COMPUTE_UNITS = 800_000;
// The validator rejects a higher compute unit price.
export const GMSOL_MAX_COMPUTE_UNIT_PRICE_MICRO_LAMPORTS = 1_000_000n;
export const GMSOL_COMPUTE_UNIT_PRICE_MICRO_LAMPORTS = 50_000n;

export function getGmsolMaxNetworkFee(computeUnits: bigint | number) {
  return (
    SOLANA_LAMPORTS_PER_SIGNATURE +
    bigMath.mulDiv(
      BigInt(computeUnits),
      GMSOL_COMPUTE_UNIT_PRICE_MICRO_LAMPORTS,
      SOLANA_MICRO_LAMPORTS_PER_LAMPORT,
      true
    )
  );
}

// The pinned builder fixes the unit price; bound its limit, not the validator's separate safety ceiling.
const MAX_NETWORK_FEE_LAMPORTS = getGmsolMaxNetworkFee(SOLANA_MAX_COMPUTE_UNITS);

// User, position and order sizes, discriminator included, from transactions/README.md's mainnet simulations.
export const GMSOL_RENT_ACCOUNT_SIZES = {
  // The wallet itself must stay rent exempt.
  wallet: 0,
  tokenAccount: TOKEN_ACCOUNT_SIZE,
  user: 520,
  position: 680,
  order: 2472,
} as const;

export type GmsolRentAccount = keyof typeof GMSOL_RENT_ACCOUNT_SIZES;
export type GmsolRentExemptMinimums = Record<GmsolRentAccount, bigint>;
export type GmsolCreatedAccounts = {
  walletTokenAccount: number;
  escrowTokenAccount: number;
  user: number;
  position: number;
  order: number;
};

export type GmsolAccountPreparation =
  | { address: string; kind: "walletTokenAccount" | "escrowTokenAccount" | "user" }
  | { address: string; kind: "position"; isPureMarket: boolean };

export type GmsolTransactionSolCost = {
  networkFee: bigint;
  keeperLamports: bigint;
  wrapLamports: bigint;
  // An upper bound: idempotent preparation funds an account only when it is missing.
  createdAccounts: GmsolCreatedAccounts;
};

export function createEmptyGmsolCreatedAccounts(): GmsolCreatedAccounts {
  return { walletTokenAccount: 0, escrowTokenAccount: 0, user: 0, position: 0, order: 0 };
}

// A new position also prefunds its position-cut order: the order, its escrows and its keeper fee (Order::position_cut_rent).
export function getGmsolPositionPreparationCost(isPureMarket: boolean) {
  return {
    keeperLamports: GMSOL_EXECUTION_LAMPORTS,
    createdAccounts: {
      walletTokenAccount: 0,
      escrowTokenAccount: isPureMarket ? 1 : 2,
      user: 0,
      position: 1,
      order: 1,
    },
  };
}

export function getGmsolAccountPreparationCost(item: GmsolAccountPreparation) {
  return item.kind === "position"
    ? getGmsolPositionPreparationCost(item.isPureMarket)
    : { keeperLamports: 0n, createdAccounts: { ...createEmptyGmsolCreatedAccounts(), [item.kind]: 1 } };
}

export function getGmsolIncreaseSolCosts({
  orderCount,
  isPureMarket,
  hasPosition,
  userAccountRentNeeded,
  missingWalletTokenAccounts,
  extraPayTokenEscrows = 0,
}: {
  orderCount: number;
  isPureMarket: boolean;
  hasPosition: boolean;
  userAccountRentNeeded: boolean;
  // Unknown without a market or wallet balances: both pool mints plus any extra routed pay mint.
  missingWalletTokenAccounts: number | undefined;
  // A routed increase needs a pay-token escrow in addition to the market-token escrows.
  extraPayTokenEscrows?: number;
}): GmsolTransactionSolCost[] {
  const preparation = getGmsolPositionPreparationCost(isPureMarket);
  const prepared = hasPosition ? createEmptyGmsolCreatedAccounts() : preparation.createdAccounts;
  const marketTokenAccounts = isPureMarket ? 1 : 2;
  const costs: GmsolTransactionSolCost = {
    networkFee: MAX_NETWORK_FEE_LAMPORTS,
    keeperLamports: BigInt(orderCount) * GMSOL_EXECUTION_LAMPORTS + (hasPosition ? 0n : preparation.keeperLamports),
    wrapLamports: 0n,
    createdAccounts: {
      // Pay/output is a pool mint. Equal mint escrows are one ATA, including pure markets.
      walletTokenAccount: missingWalletTokenAccounts ?? marketTokenAccounts + extraPayTokenEscrows,
      escrowTokenAccount: marketTokenAccounts * orderCount + extraPayTokenEscrows + prepared.escrowTokenAccount,
      user: userAccountRentNeeded ? 1 : 0,
      position: prepared.position,
      order: orderCount + prepared.order,
    },
  };
  // TP/SL can move the wallet preparation into a transaction of its own.
  return orderCount > 1
    ? [
        costs,
        {
          networkFee: MAX_NETWORK_FEE_LAMPORTS,
          keeperLamports: 0n,
          wrapLamports: 0n,
          createdAccounts: createEmptyGmsolCreatedAccounts(),
        },
      ]
    : [costs];
}

// One swap order transaction: the order, its pay and output escrows and, only when missing, the wallet's pay and
// output token accounts and the user account (validateTransaction.ts allows prepare_user for a swap). No position.
export function getGmsolSwapSolCosts({
  hasUser,
  missingWalletTokenAccounts,
}: {
  hasUser: boolean;
  // Unknown without the swap tokens: both the pay and the output account.
  missingWalletTokenAccounts: number | undefined;
}): GmsolTransactionSolCost[] {
  return [
    {
      networkFee: getGmsolMaxNetworkFee(GMSOL_SWAP_COMPUTE_UNITS),
      keeperLamports: GMSOL_EXECUTION_LAMPORTS,
      wrapLamports: 0n,
      createdAccounts: {
        walletTokenAccount: missingWalletTokenAccounts ?? 2,
        escrowTokenAccount: 2,
        user: hasUser ? 0 : 1,
        position: 0,
        order: 1,
      },
    },
  ];
}

/** A withdrawal uses an existing position and user; only its decrease order needs funding. */
export function getGmsolWithdrawSolCosts({
  isPureMarket,
  missingWalletTokenAccounts,
}: {
  isPureMarket: boolean;
  missingWalletTokenAccounts: number | undefined;
}): GmsolTransactionSolCost[] {
  const tokenAccounts = isPureMarket ? 1 : 2;
  return [
    {
      networkFee: MAX_NETWORK_FEE_LAMPORTS,
      keeperLamports: GMSOL_EXECUTION_LAMPORTS,
      wrapLamports: 0n,
      createdAccounts: {
        walletTokenAccount: missingWalletTokenAccounts ?? tokenAccounts,
        escrowTokenAccount: tokenAccounts,
        user: 0,
        position: 0,
        order: 1,
      },
    },
  ];
}

// Wrapping is a wallet-only transaction: at most the wallet's WSOL account, no order and no keeper fee.
export function getGmsolWrapSolCosts({
  hasWrappedTokenAccount,
}: {
  hasWrappedTokenAccount: boolean;
}): GmsolTransactionSolCost[] {
  return [
    {
      networkFee: getGmsolMaxNetworkFee(GMSOL_WRAP_COMPUTE_UNITS),
      keeperLamports: 0n,
      wrapLamports: 0n,
      createdAccounts: {
        ...createEmptyGmsolCreatedAccounts(),
        walletTokenAccount: hasWrappedTokenAccount ? 0 : 1,
      },
    },
  ];
}

export type GmsolSolFeeBreakdown = {
  networkFeeLamports: bigint;
  keeperFeeLamports: bigint;
  refundableRentLamports: bigint;
  persistentRentLamports: bigint;
};

export function getGmsolSolFeeBreakdown(
  costs: readonly GmsolTransactionSolCost[],
  rent: GmsolRentExemptMinimums
): GmsolSolFeeBreakdown {
  let networkFeeLamports = 0n;
  let keeperFeeLamports = 0n;
  let refundableRentLamports = 0n;
  let persistentRentLamports = 0n;
  for (const { networkFee, keeperLamports, createdAccounts } of costs) {
    networkFeeLamports += networkFee;
    keeperFeeLamports += keeperLamports;
    refundableRentLamports +=
      BigInt(createdAccounts.escrowTokenAccount) * rent.tokenAccount +
      BigInt(createdAccounts.position) * rent.position +
      BigInt(createdAccounts.order) * rent.order;
    persistentRentLamports +=
      BigInt(createdAccounts.walletTokenAccount) * rent.tokenAccount + BigInt(createdAccounts.user) * rent.user;
  }
  return { networkFeeLamports, keeperFeeLamports, refundableRentLamports, persistentRentLamports };
}

export function getGmsolSolReserve(costs: readonly GmsolTransactionSolCost[], rent: GmsolRentExemptMinimums) {
  const { networkFeeLamports, keeperFeeLamports, refundableRentLamports, persistentRentLamports } =
    getGmsolSolFeeBreakdown(costs, rent);
  const wrapLamports = costs.reduce((total, cost) => total + cost.wrapLamports, 0n);
  return (
    rent.wallet +
    networkFeeLamports +
    keeperFeeLamports +
    refundableRentLamports +
    persistentRentLamports +
    wrapLamports
  );
}

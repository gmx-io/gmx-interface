import type * as GmsolSdk from "@gmsol-labs/gmsol-sdk";
import { address, getBase64Decoder, type TransactionMessageBytesBase64 } from "@solana/kit";

import {
  GMSOL_STORE_ADDRESS,
  GMSOL_STORE_PROGRAM_ID,
  SOLANA_SYSTEM_PROGRAM_ID,
  SOLANA_TOKEN_2022_PROGRAM_ID,
  SOLANA_TOKEN_PROGRAM_ID,
} from "config/gmsol/program";
import { decodeSolanaTokenBalance, isSolanaEmptyAccount, TOKEN_ACCOUNT_SIZE } from "lib/solana/balances";
import { SOLANA_RPC_TIMEOUT_MS } from "lib/solana/constants";
import { verifySolanaMainnet } from "lib/solana/mainnet";
import { retryUntilSolanaSlotReached } from "lib/solana/minContextSlot";
import { fetchSolanaRentExemptMinimums, SolanaMessageFeeCache } from "lib/solana/networkCosts";
import { getSolanaRpc } from "lib/solana/rpc";

import { buildGmsolLiquidityTransactions } from "./buildLiquidityTransactions";
import { GmsolLiquidityError } from "./liquidityErrors";
import type { GmsolLiquidityQuote } from "./simulateLiquidity";
import { requireLiquidity, validateGmsolLiquidityPlan } from "./validateLiquidityTransactions";
import { GmsolInsufficientSolError } from "../transactions/errors";

// repr(C) layouts at 7fe4008292ff, including the 8-byte discriminator. They use
// Solana's 8-byte u128 alignment, also verified by Market/GLV/User RPC layouts.
export const GMSOL_LIQUIDITY_ACCOUNT_SIZES = {
  shift: 1056,
  deposit: 2224,
  withdrawal: 2224,
  glvDeposit: 2368,
  glvWithdrawal: 2288,
  user: 520,
  token: TOKEN_ACCOUNT_SIZE,
  token2022: 170,
} as const;

export async function prepareGmsolLiquidityTransactions({
  sdk,
  quote,
  owner,
}: {
  sdk: typeof GmsolSdk;
  quote: GmsolLiquidityQuote;
  owner: string;
}) {
  const rpc = getSolanaRpc();
  const snapshot = structuredClone(quote);
  const [, latest] = await Promise.all([
    verifySolanaMainnet(rpc),
    rpc
      .getLatestBlockhash({ commitment: "confirmed" })
      .send({ abortSignal: AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS) }),
  ]);
  const plan = {
    owner,
    lookupTables: {},
    quote: snapshot,
    recentBlockhash: latest.value.blockhash,
    lastValidBlockHeight: latest.value.lastValidBlockHeight,
    blockhashSlot: latest.context.slot,
    groups: buildGmsolLiquidityTransactions({ sdk, quote: snapshot, owner, recentBlockhash: latest.value.blockhash }),
  };
  const validated = await validateGmsolLiquidityPlan(plan);
  const fundingAccounts = [
    { address: validated.request, size: GMSOL_LIQUIDITY_ACCOUNT_SIZES[snapshot.kind], type: "request" as const },
    ...(validated.preparedUser
      ? [{ address: validated.preparedUser, size: GMSOL_LIQUIDITY_ACCOUNT_SIZES.user, type: "user" as const }]
      : []),
    ...validated.tokenAccounts.map((token) => ({
      ...token,
      size:
        token.program === SOLANA_TOKEN_2022_PROGRAM_ID
          ? GMSOL_LIQUIDITY_ACCOUNT_SIZES.token2022
          : GMSOL_LIQUIDITY_ACCOUNT_SIZES.token,
      type: "token" as const,
    })),
  ];
  const messageFees = new SolanaMessageFeeCache();
  const [accounts, rents, fees] = await Promise.all([
    retryUntilSolanaSlotReached(() =>
      rpc
        .getMultipleAccounts(
          [
            address(owner),
            ...fundingAccounts.map((account) => address(account.address)),
            ...validated.tokenSpends.map((token) => address(token.address)),
          ],
          { encoding: "base64", commitment: "confirmed", minContextSlot: latest.context.slot }
        )
        .send({ abortSignal: AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS) })
    ).then(({ value }) => {
      requireLiquidity(
        value.length === 1 + fundingAccounts.length + validated.tokenSpends.length,
        "Incomplete pool funding account response"
      );
      return value;
    }),
    fetchSolanaRentExemptMinimums(
      Object.fromEntries([["wallet", 0], ...fundingAccounts.map(({ size }) => [String(size), size])])
    ),
    Promise.all(
      validated.transactions.map(async ({ tx }) => {
        const fee = await messageFees.fetch(
          getBase64Decoder().decode(tx.messageBytes) as TransactionMessageBytesBase64,
          latest.context.slot
        );
        if (fee === null) throw new GmsolLiquidityError("expired", "Solana liquidity blockhash expired");
        return fee;
      })
    ),
  ]);
  const wallet = accounts[0];
  requireLiquidity(
    wallet && !wallet.executable && wallet.owner === SOLANA_SYSTEM_PROGRAM_ID,
    "Solana liquidity wallet account is unavailable"
  );
  const walletRent = rents.wallet;
  const { transactions } = validated;
  const transactionCosts: bigint[] = [...fees];
  let rentLamports = 0n;
  fundingAccounts.forEach((funding, index) => {
    const account = accounts[index + 1];
    if (!account || isSolanaEmptyAccount(account)) {
      const required = rents[funding.size];
      const missingRent = required > (account?.lamports ?? 0n) ? required - (account?.lamports ?? 0n) : 0n;
      const firstUse = transactions.findIndex((transaction) =>
        funding.type === "token"
          ? transaction.tokenAccounts.includes(funding.address)
          : funding.type === "user"
            ? transaction.preparedUser === funding.address
            : transaction.createsRequest
      );
      requireLiquidity(firstUse >= 0, "Missing pool funding instruction");
      transactionCosts[firstUse] += missingRent;
      rentLamports += missingRent;
      return;
    }
    requireLiquidity(!account.executable, "Invalid Solana liquidity funding account");
    if (funding.type === "token") {
      decodeSolanaTokenBalance({
        account,
        token: {
          address: funding.mint,
          tokenProgram: funding.program as typeof SOLANA_TOKEN_2022_PROGRAM_ID | typeof SOLANA_TOKEN_PROGRAM_ID,
        },
        owner: address(funding.owner),
        ata: address(funding.address),
      });
    } else if (funding.type === "user") {
      requireLiquidity(account.owner === GMSOL_STORE_PROGRAM_ID, "Invalid Solana liquidity user account");
      const user = sdk.User.decode_from_base64(account.data[0]);
      try {
        requireLiquidity(
          user.owner_address() === owner && user.store_address() === GMSOL_STORE_ADDRESS,
          "Solana liquidity user belongs to another wallet"
        );
      } finally {
        user.free();
      }
    } else throw new Error("Solana liquidity request address is already in use");
  });
  for (const [index, spend] of validated.tokenSpends.entries()) {
    const account = accounts[1 + fundingAccounts.length + index];
    if (!account)
      throw new GmsolLiquidityError("insufficientToken", "Insufficient token balance for Solana liquidity request");
    const balance = decodeSolanaTokenBalance({
      account,
      token: {
        address: spend.mint,
        tokenProgram: spend.program as typeof SOLANA_TOKEN_2022_PROGRAM_ID | typeof SOLANA_TOKEN_PROGRAM_ID,
      },
      owner: address(owner),
      ata: address(spend.address),
    });
    if (balance < spend.amount)
      throw new GmsolLiquidityError("insufficientToken", "Insufficient token balance for Solana liquidity request");
  }
  for (const [index, transaction] of transactions.entries()) {
    transactionCosts[index] +=
      transaction.wrapLamports + (transaction.createsRequest ? validated.executionLamports : 0n);
  }
  const networkFee = fees.reduce((total, fee) => total + fee, 0n);
  const requiredLamports =
    walletRent + rentLamports + networkFee + validated.executionLamports + validated.wrapLamports;
  if (wallet.lamports < requiredLamports) throw new GmsolInsufficientSolError();
  return {
    ...plan,
    request: validated.request,
    funding: {
      walletLamports: wallet.lamports,
      walletRent,
      rentLamports,
      networkFee,
      executionLamports: validated.executionLamports,
      wrapLamports: validated.wrapLamports,
      requiredLamports,
      transactionCosts,
    },
  };
}

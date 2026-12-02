import type * as GmsolSdk from "@gmsol-labs/gmsol-sdk";
import { address, getBase64Decoder, type TransactionMessageBytesBase64 } from "@solana/kit";

import {
  GMSOL_STORE_ADDRESS,
  GMSOL_STORE_PROGRAM_ID,
  SOLANA_SYSTEM_PROGRAM_ID,
  SOLANA_TOKEN_2022_PROGRAM_ID,
  SOLANA_TOKEN_PROGRAM_ID,
} from "config/gmsol/program";
import { decodeSolanaTokenBalance } from "lib/solana/balances";
import { retryUntilSolanaSlotReached } from "lib/solana/minContextSlot";
import { getSolanaRpc } from "lib/solana/rpc";

import { buildGmsolLiquidityTransactions } from "./buildLiquidityTransactions";
import { decodeGmsolLiquidityInstruction } from "./decodeLiquidityInstruction";
import { ASSOCIATED_TOKEN_PROGRAM } from "./liquidityAddresses";
import type { GmsolLiquidityQuote } from "./simulateLiquidity";
import {
  decodeLiquidityTransaction,
  requireLiquidity,
  validateGmsolLiquidityPlan,
} from "./validateLiquidityTransactions";

// repr(C) layouts at 7fe4008292ff, including the 8-byte discriminator. They use
// Solana's 8-byte u128 alignment, also verified by Market/GLV/User RPC layouts.
export const GMSOL_LIQUIDITY_ACCOUNT_SIZES = {
  shift: 1056,
  deposit: 2224,
  withdrawal: 2224,
  glvDeposit: 2368,
  glvWithdrawal: 2288,
  user: 520,
  token: 165,
  token2022: 170,
} as const;
const MAINNET_GENESIS = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";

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
  const [genesis, latest] = await Promise.all([
    rpc.getGenesisHash().send({ abortSignal: AbortSignal.timeout(20_000) }),
    rpc.getLatestBlockhash({ commitment: "confirmed" }).send({ abortSignal: AbortSignal.timeout(20_000) }),
  ]);
  requireLiquidity(genesis === MAINNET_GENESIS, "Solana liquidity RPC is not on Mainnet");
  const plan = {
    owner,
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
  const [accounts, walletRent, rentEntries, fees] = await Promise.all([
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
        .send({ abortSignal: AbortSignal.timeout(20_000) })
    ).then(({ value }) => {
      requireLiquidity(
        value.length === 1 + fundingAccounts.length + validated.tokenSpends.length,
        "Incomplete pool funding account response"
      );
      return value;
    }),
    rpc.getMinimumBalanceForRentExemption(0n).send({ abortSignal: AbortSignal.timeout(20_000) }),
    Promise.all(
      [...new Set(fundingAccounts.map((account) => account.size))].map(
        async (size) =>
          [
            size,
            await rpc
              .getMinimumBalanceForRentExemption(BigInt(size))
              .send({ abortSignal: AbortSignal.timeout(20_000) }),
          ] as const
      )
    ),
    Promise.all(
      plan.groups.flat().map(async (bytes) => {
        const { transaction } = decodeLiquidityTransaction(Uint8Array.from(bytes), plan);
        const result = await rpc
          .getFeeForMessage(getBase64Decoder().decode(transaction.messageBytes) as TransactionMessageBytesBase64, {
            commitment: "confirmed",
          })
          .send({ abortSignal: AbortSignal.timeout(20_000) });
        requireLiquidity(result.value !== null, "Solana liquidity blockhash expired");
        return result.value;
      })
    ),
  ]);
  const wallet = accounts[0];
  requireLiquidity(
    wallet && !wallet.executable && wallet.owner === SOLANA_SYSTEM_PROGRAM_ID,
    "Solana liquidity wallet account is unavailable"
  );
  const rent = new Map(rentEntries);
  const transactions = plan.groups.flat().map((bytes) => decodeLiquidityTransaction(Uint8Array.from(bytes), plan));
  const transactionCosts: bigint[] = [...fees];
  let rentLamports = 0n;
  fundingAccounts.forEach((funding, index) => {
    const account = accounts[index + 1];
    if (!account || (account.owner === SOLANA_SYSTEM_PROGRAM_ID && !account.executable && account.data[0] === "")) {
      const required = rent.get(funding.size)!;
      const missingRent = required > (account?.lamports ?? 0n) ? required - (account?.lamports ?? 0n) : 0n;
      const firstUse = transactions.findIndex(({ message }) =>
        message.instructions.some((ix) => {
          if (funding.type === "token")
            return ix.programAddress === ASSOCIATED_TOKEN_PROGRAM && ix.accounts?.[1]?.address === funding.address;
          if (ix.programAddress !== GMSOL_STORE_PROGRAM_ID) return false;
          const decoded = decodeGmsolLiquidityInstruction(
            Uint8Array.from(ix.data as unknown as Uint8Array),
            ix.accounts?.map((entry) => entry.address) ?? []
          );
          return funding.type === "user" ? decoded.name === "prepare_user" : decoded.name !== "prepare_user";
        })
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
    requireLiquidity(account, "Insufficient token balance for Solana liquidity request");
    const balance = decodeSolanaTokenBalance({
      account,
      token: {
        address: spend.mint,
        tokenProgram: spend.program as typeof SOLANA_TOKEN_2022_PROGRAM_ID | typeof SOLANA_TOKEN_PROGRAM_ID,
      },
      owner: address(owner),
      ata: address(spend.address),
    });
    requireLiquidity(balance >= spend.amount, "Insufficient token balance for Solana liquidity request");
  }
  for (const [index, { message }] of transactions.entries()) {
    for (const ix of message.instructions) {
      if (ix.programAddress === SOLANA_SYSTEM_PROGRAM_ID) {
        const data = Uint8Array.from(ix.data as unknown as Uint8Array);
        transactionCosts[index] += new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(4, true);
      } else if (
        ix.programAddress === GMSOL_STORE_PROGRAM_ID &&
        ix.accounts?.some((entry) => entry.address === validated.request)
      ) {
        transactionCosts[index] += validated.executionLamports;
      }
    }
  }
  const networkFee = fees.reduce((total, fee) => total + fee, 0n);
  const requiredLamports =
    walletRent + rentLamports + networkFee + validated.executionLamports + validated.wrapLamports;
  requireLiquidity(
    wallet.lamports >= requiredLamports,
    "Insufficient SOL for liquidity execution fees and account rent"
  );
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

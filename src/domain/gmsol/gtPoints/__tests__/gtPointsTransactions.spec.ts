import {
  AccountRole,
  address,
  decompileTransactionMessage,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  type Instruction,
} from "@solana/kit";
import { describe, expect, it } from "vitest";

import {
  GMSOL_LP_PROGRAM_ID,
  GMSOL_STORE_ADDRESS,
  GMSOL_STORE_PROGRAM_ID,
  GMSOL_TREASURY_CONFIG_ADDRESS,
  GMSOL_TREASURY_PROGRAM_ID,
  GMSOL_TREASURY_VAULT_CONFIG_ADDRESS,
  SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID,
  SOLANA_COMPUTE_BUDGET_PROGRAM_ID,
  SOLANA_SYSTEM_PROGRAM_ID,
  SOLANA_TOKEN_2022_PROGRAM_ID,
  SOLANA_TOKEN_PROGRAM_ID,
} from "config/gmsol/program";
import { GT_EXCHANGE_VAULT_CONFIRMED_BIT } from "domain/gmsol/gtPoints/decoders/gtExchangeDecoder";
import { GmsolInsufficientSolError } from "domain/gmsol/transactions/errors";
import { GMSOL_RENT_ACCOUNT_SIZES } from "domain/gmsol/transactions/solReserve";
import { TOKEN_ACCOUNT_SIZE } from "lib/solana/balances";


import { buildCompleteGtExchangeGroup, COMPLETE_GT_EXCHANGE_DISCRIMINATOR } from "../actions/claimGtAccountRent";
import { buildGmsolClaimGtInstruction, CLAIM_GT_DISCRIMINATOR } from "../actions/claimStakingGt";
import {
  buildCreateAtaIdempotentInstruction,
  buildGmsolPrepareUserInstruction,
  compileGmsolBatchTransaction,
  evaluateGmsolBatchSolBudget,
  formatGmsolGtActionError,
  GmsolBatchComputeLimitError,
  isGmsolInsufficientSolError,
  resolveSimulatedComputeLimit,
} from "../actions/sendGmsolProgramBatch";
import { buildGmsolUnstakeLpInstruction, UNSTAKE_LP_DISCRIMINATOR } from "../actions/unstakeGmsolLp";
import type { EncodedSolanaAccount } from "../decoders/storeGtDecoder";

const OWNER = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const OTHER = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const GLOBAL_STATE = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
const CONTROLLER = "8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR";
const POSITION_A = "3AVi9Tg9Uo68tJfuvoKvqKNWKkC5wPdSSdeBnizKZ6jT";
const POSITION_B = "6dM9wd7J2W4w3YhB5E9R1k7n2vP8qT4xZ1mC3rF5sH7j";
const POSITION_VAULT = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const GT_USER = "2wmVCSfPxGPjrnMMn7rchp4uaeoTqN39mXFC2zhPdri9";
const EVENT_AUTHORITY = "8a4wJ2bMiH6XWDZ7biTnejkss8VG7GMwd9Mg6F5fDfHF";
const LP_MINT_2022 = "CXb5fcw233199999999999999999999999999999999";
const USER_LP_ATA = "Ahg5fcw233199999999999999999999999999999999";
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const RECENT_BLOCKHASH = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";

describe("Solana GT Points & Staking transaction builders", () => {
  it("encodes claim_gt and unstake_lp discriminators, u64 arguments, and Token-2022 accounts", () => {
    const claimIx = buildGmsolClaimGtInstruction({
      owner: OWNER,
      globalState: GLOBAL_STATE,
      controller: CONTROLLER,
      position: POSITION_A,
      gtUser: GT_USER,
      eventAuthority: EVENT_AUTHORITY,
      positionId: 42n,
    });

    expect(claimIx.programAddress).toBe(GMSOL_LP_PROGRAM_ID);
    expect(claimIx.accounts?.map((a) => a.address)).toEqual([
      GLOBAL_STATE,
      CONTROLLER,
      GMSOL_STORE_ADDRESS,
      GMSOL_STORE_PROGRAM_ID,
      POSITION_A,
      OWNER,
      GT_USER,
      EVENT_AUTHORITY,
    ]);
    expect(claimIx.data?.slice(0, 8)).toEqual(CLAIM_GT_DISCRIMINATOR);
    expect(new DataView(claimIx.data!.buffer, claimIx.data!.byteOffset).getBigUint64(8, true)).toBe(42n);

    const unstakeIx = buildGmsolUnstakeLpInstruction({
      owner: OWNER,
      globalState: GLOBAL_STATE,
      controller: CONTROLLER,
      lpMint: LP_MINT_2022,
      position: POSITION_A,
      positionVault: POSITION_VAULT,
      gtUser: GT_USER,
      userLpToken: USER_LP_ATA,
      eventAuthority: EVENT_AUTHORITY,
      tokenProgram: SOLANA_TOKEN_2022_PROGRAM_ID,
      positionId: 42n,
      unstakeAmount: 1_500_000_000n,
    });

    expect(unstakeIx.programAddress).toBe(GMSOL_LP_PROGRAM_ID);
    expect(unstakeIx.accounts).toHaveLength(12);
    expect(unstakeIx.accounts?.[7]).toEqual({ address: address(OWNER), role: AccountRole.WRITABLE_SIGNER });
    expect(unstakeIx.accounts?.[11]).toEqual({
      address: address(SOLANA_TOKEN_2022_PROGRAM_ID),
      role: AccountRole.READONLY,
    });
    expect(unstakeIx.data?.slice(0, 8)).toEqual(UNSTAKE_LP_DISCRIMINATOR);
    const unstakeView = new DataView(unstakeIx.data!.buffer, unstakeIx.data!.byteOffset);
    expect(unstakeView.getBigUint64(8, true)).toBe(42n);
    expect(unstakeView.getBigUint64(16, true)).toBe(1_500_000_000n);
  });

  it("builds complete_gt_exchange remaining accounts in GtBank order, preps only non-zero ATAs, and rejects third-party rentReceiver", async () => {
    const tokenProgramByMint = new Map<string, string>([
      [USDC_MINT, SOLANA_TOKEN_PROGRAM_ID],
      [LP_MINT_2022, SOLANA_TOKEN_2022_PROGRAM_ID],
    ]);

    const group = await buildCompleteGtExchangeGroup({
      owner: OWNER,
      exchangeAddress: POSITION_A,
      decodedExchange: {
        exchange: POSITION_A,
        programOwner: GMSOL_STORE_PROGRAM_ID,
        store: GMSOL_STORE_ADDRESS,
        owner: OWNER,
        rentReceiver: OWNER,
        vault: POSITION_VAULT,
        amount: 500_000n,
        lamports: 2_394_240n,
      },
      decodedVault: {
        programOwner: GMSOL_STORE_PROGRAM_ID,
        store: GMSOL_STORE_ADDRESS,
        flags: GT_EXCHANGE_VAULT_CONFIRMED_BIT,
        createdAt: 1_750_000_000,
      },
      gtBankAddress: CONTROLLER,
      decodedGtBank: {
        treasuryVaultConfig: GMSOL_TREASURY_VAULT_CONFIG_ADDRESS,
        gtExchangeVault: POSITION_VAULT,
        remainingConfirmedGtAmount: 500_000n,
        tokens: [USDC_MINT, LP_MINT_2022],
        nonZeroTokens: [LP_MINT_2022],
      },
      tokenProgramByMint,
    });

    expect(group.actionInstruction.programAddress).toBe(GMSOL_TREASURY_PROGRAM_ID);
    expect(group.actionInstruction.data).toEqual(COMPLETE_GT_EXCHANGE_DISCRIMINATOR);
    // 10 base accounts + 3 * 2 remaining accounts = 16
    expect(group.actionInstruction.accounts).toHaveLength(16);
    expect(group.actionInstruction.accounts?.slice(0, 4).map((a) => a.address)).toEqual([
      OWNER,
      GMSOL_STORE_ADDRESS,
      GMSOL_TREASURY_CONFIG_ADDRESS,
      GMSOL_TREASURY_VAULT_CONFIG_ADDRESS,
    ]);
    // Only LP_MINT_2022 had a non-zero balance, so only 1 ATA prep instruction is emitted under Token-2022.
    expect(group.prepInstructions).toHaveLength(1);
    expect(group.prepInstructions[0].accounts?.[5].address).toBe(SOLANA_TOKEN_2022_PROGRAM_ID);

    await expect(
      buildCompleteGtExchangeGroup({
        owner: OWNER,
        exchangeAddress: POSITION_A,
        decodedExchange: {
          exchange: POSITION_A,
          programOwner: GMSOL_STORE_PROGRAM_ID,
          store: GMSOL_STORE_ADDRESS,
          owner: OWNER,
          rentReceiver: OTHER,
          vault: POSITION_VAULT,
          amount: 0n,
          lamports: 2_394_240n,
        },
        decodedVault: {
          programOwner: GMSOL_STORE_PROGRAM_ID,
          store: GMSOL_STORE_ADDRESS,
          flags: GT_EXCHANGE_VAULT_CONFIRMED_BIT,
          createdAt: 1_750_000_000,
        },
        gtBankAddress: CONTROLLER,
        decodedGtBank: {
          treasuryVaultConfig: GMSOL_TREASURY_VAULT_CONFIG_ADDRESS,
          gtExchangeVault: POSITION_VAULT,
          remainingConfirmedGtAmount: 0n,
          tokens: [],
          nonZeroTokens: [],
        },
        tokenProgramByMint,
      })
    ).rejects.toThrow(/third-party payer/i);
  });

  it("deduplicates prepare_user and ATA creation across a compiled multi-position batch", () => {
    const prepareUser = buildGmsolPrepareUserInstruction({ owner: OWNER, userPda: GT_USER });
    const createAta = buildCreateAtaIdempotentInstruction({
      payer: OWNER,
      ata: USER_LP_ATA,
      owner: OWNER,
      mint: LP_MINT_2022,
      tokenProgram: SOLANA_TOKEN_2022_PROGRAM_ID,
    });

    const bytes = compileGmsolBatchTransaction({
      owner: OWNER,
      recentBlockhash: RECENT_BLOCKHASH,
      lastValidBlockHeight: 100n,
      computeUnits: 250_000,
      groups: [POSITION_A, POSITION_B].map((pos, idx) => ({
        itemId: pos,
        prepInstructions: [prepareUser, createAta],
        prepAccounts: [
          { address: GT_USER, kind: "user" },
          { address: USER_LP_ATA, kind: "tokenAccount", tokenProgram: SOLANA_TOKEN_2022_PROGRAM_ID },
        ],
        actionInstruction: buildGmsolClaimGtInstruction({
          owner: OWNER,
          globalState: GLOBAL_STATE,
          controller: CONTROLLER,
          position: pos,
          gtUser: GT_USER,
          eventAuthority: EVENT_AUTHORITY,
          positionId: BigInt(idx + 1),
        }),
      })),
    });

    const tx = getTransactionDecoder().decode(bytes);
    const compiled = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
    const decompiled = decompileTransactionMessage(compiled, { lastValidBlockHeight: 100n });

    // 2 ComputeBudget + 1 prepare_user + 1 createAta + 2 claim_gt = 6 instructions
    expect(([...decompiled.instructions] as readonly Instruction[]).map((ix) => ix.programAddress)).toEqual([
      SOLANA_COMPUTE_BUDGET_PROGRAM_ID,
      SOLANA_COMPUTE_BUDGET_PROGRAM_ID,
      GMSOL_STORE_PROGRAM_ID,
      SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID,
      GMSOL_LP_PROGRAM_ID,
      GMSOL_LP_PROGRAM_ID,
    ]);
  });

  it("enforces TRD-113 / TRD-158 SOL budget without double-counting existing accounts or mislabeling program errors", () => {
    const rent = { wallet: 890_880n, tokenAccount: 2_039_280n, user: 4_508_160n };
    const existingAccounts = new Map<string, EncodedSolanaAccount | null>([
      [
        GT_USER,
        {
          owner: address(GMSOL_STORE_PROGRAM_ID),
          executable: false,
          lamports: rent.user,
          space: BigInt(GMSOL_RENT_ACCOUNT_SIZES.user),
          rentEpoch: 0n,
          data: ["", "base64"],
        },
      ],
      [USER_LP_ATA, null],
    ]);

    // Existing GT_USER adds 0n; missing USER_LP_ATA adds 2,039,280n; fee is 20,000n; wallet reserve is 890,880n => required = 2,950,160n
    const shortBudget = evaluateGmsolBatchSolBudget({
      walletLamports: 2_950_159n,
      networkFees: [20_000n],
      prepAccounts: [
        { address: GT_USER, kind: "user" },
        { address: USER_LP_ATA, kind: "tokenAccount", tokenProgram: SOLANA_TOKEN_2022_PROGRAM_ID },
      ],
      existingAccountsByAddress: existingAccounts,
      rent,
    });
    expect(shortBudget.prepRentLamports).toBe(2_039_280n);
    expect(shortBudget.requiredLamports).toBe(2_950_160n);
    expect(shortBudget.isSufficient).toBe(false);

    // Once USER_LP_ATA also exists on chain under Token-2022, required drops to wallet (890,880) + fee (20,000) = 910,880n
    existingAccounts.set(USER_LP_ATA, {
      owner: address(SOLANA_TOKEN_2022_PROGRAM_ID),
      executable: false,
      lamports: rent.tokenAccount,
      space: BigInt(TOKEN_ACCOUNT_SIZE),
      rentEpoch: 0n,
      data: ["", "base64"],
    });
    const existingBudget = evaluateGmsolBatchSolBudget({
      walletLamports: 910_880n,
      networkFees: [20_000n],
      prepAccounts: [
        { address: GT_USER, kind: "user" },
        { address: USER_LP_ATA, kind: "tokenAccount", tokenProgram: SOLANA_TOKEN_2022_PROGRAM_ID },
      ],
      existingAccountsByAddress: existingAccounts,
      rent,
    });
    expect(existingBudget.prepRentLamports).toBe(0n);
    expect(existingBudget.isSufficient).toBe(true);

    // Error classification: System insufficient lamports -> GmsolInsufficientSolError; SPL Custom(1) without System transfer -> regular Error; Compute limit -> GmsolBatchComputeLimitError
    let solErr: unknown;
    try {
      resolveSimulatedComputeLimit({
        err: { InstructionError: [2, { Custom: 1 }] },
        logs: [
          `Program ${SOLANA_SYSTEM_PROGRAM_ID} invoke [1]`,
          "Transfer: insufficient lamports 100, need 2039280",
          `Program ${SOLANA_SYSTEM_PROGRAM_ID} failed: custom program error: 0x1`,
        ],
      });
    } catch (error) {
      solErr = error;
    }
    expect(solErr).toBeInstanceOf(GmsolInsufficientSolError);
    expect(formatGmsolGtActionError(solErr)).toBe("Insufficient SOL in your wallet for gas.");

    let programErr: unknown;
    try {
      resolveSimulatedComputeLimit({
        err: { InstructionError: [2, { Custom: 1 }] },
        logs: [
          `Program ${SOLANA_TOKEN_PROGRAM_ID} invoke [1]`,
          "Program log: Error: insufficient funds",
          `Program ${SOLANA_TOKEN_PROGRAM_ID} failed: custom program error: 0x1`,
        ],
      });
    } catch (error) {
      programErr = error;
    }
    expect(programErr).toBeInstanceOf(Error);
    expect(isGmsolInsufficientSolError(programErr)).toBe(false);

    expect(() =>
      resolveSimulatedComputeLimit({
        err: { InstructionError: [0, "ComputationalBudgetExceeded"] },
        logs: [],
      })
    ).toThrow(GmsolBatchComputeLimitError);
  });
});

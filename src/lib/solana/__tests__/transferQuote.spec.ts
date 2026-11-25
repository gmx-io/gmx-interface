import { getCompiledTransactionMessageDecoder, getTransactionDecoder, type ReadonlyUint8Array } from "@solana/kit";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID,
  SOLANA_COMPUTE_BUDGET_PROGRAM_ID,
  SOLANA_SYSTEM_PROGRAM_ID,
  SOLANA_TOKEN_PROGRAM_ID,
} from "config/gmsol/program";

import { prepareSolanaTransfer, quoteSolanaTransfer } from "../transfer";

// Real mainnet rent for the 165-byte account an SPL mint's associated token account holds.
const ATA_RENT_LAMPORTS = 2_039_280n;
const RENT_EXEMPT_MINIMUM_LAMPORTS = 890_880n;
const BASE_FEE_LAMPORTS = 5_000n;

const owner = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const recipient = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const sourceAta = "5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1";
const destinationAta = "2wmVCSfPxGPjrnMMn7rchp4uaeoTqN39mXFC2zhPdri9";
const usdcMint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

const rpcState = vi.hoisted(() => ({
  balance: 0n,
  ownerAccountMissing: false,
  recipientAccountMissing: false,
}));

vi.mock("config/ab", () => ({ getIsSolanaNetworkEnabled: () => true }));
vi.mock("../balances", () => ({
  fetchSolanaBalances: async () => ({ [usdcMint]: 1_000_000n }),
  getSolanaAssociatedTokenAddress: async ({ owner: accountOwner }: { owner: string }) =>
    accountOwner === owner ? sourceAta : destinationAta,
}));

const sourceAccount = {
  owner: SOLANA_TOKEN_PROGRAM_ID,
  executable: false,
  lamports: ATA_RENT_LAMPORTS,
  // 165 bytes: the size of an associated token account for a mint without extensions.
  data: [btoa(String.fromCharCode(...new Uint8Array(165))), "base64"] as const,
};

vi.mock("../rpc", () => ({
  fetchSolanaAccounts: async () => [
    rpcState.ownerAccountMissing
      ? null
      : { owner: SOLANA_SYSTEM_PROGRAM_ID, executable: false, lamports: rpcState.balance, data: ["", "base64"] },
    rpcState.recipientAccountMissing
      ? null
      : { owner: SOLANA_SYSTEM_PROGRAM_ID, executable: false, lamports: 1_000_000n, data: ["", "base64"] },
    sourceAccount,
    null,
  ],
  getSolanaRpc: () => ({
    getLatestBlockhash: () => ({
      send: async () => ({
        context: { slot: 1n },
        value: { blockhash: "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N", lastValidBlockHeight: 100n },
      }),
    }),
    getMinimumBalanceForRentExemption: (size: bigint) => ({
      send: async () => (size === 165n ? ATA_RENT_LAMPORTS : RENT_EXEMPT_MINIMUM_LAMPORTS),
    }),
    getFeeForMessage: (message: string) => ({
      send: async () => ({ value: feeForMessage(message) }),
    }),
    simulateTransaction: (wire: string) => ({
      send: async () => ({ context: { slot: 1n }, value: simulate(wire) }),
    }),
  }),
}));

// --- An independent model of what the network checks before it accepts the transaction. ---

type CompiledMessage = {
  staticAccounts: readonly string[];
  instructions: readonly { programAddressIndex: number; data?: ReadonlyUint8Array }[];
};

function decodeBase64(value: string) {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}

function decodeMessage(bytes: ReadonlyUint8Array): CompiledMessage {
  return getCompiledTransactionMessageDecoder().decode(bytes) as unknown as CompiledMessage;
}

function readBudgets(message: CompiledMessage) {
  let units = 0;
  let price = 0n;
  for (const instruction of message.instructions) {
    if (message.staticAccounts[instruction.programAddressIndex] !== SOLANA_COMPUTE_BUDGET_PROGRAM_ID) continue;
    const data = instruction.data!;
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (data[0] === 2) units = view.getUint32(1, true);
    if (data[0] === 3) price = view.getBigUint64(1, true);
  }
  return { units, price };
}

function lamportsSpent(message: CompiledMessage) {
  let lamports = 0n;
  let createsTokenAccount = false;
  for (const instruction of message.instructions) {
    const program = message.staticAccounts[instruction.programAddressIndex];
    if (program === SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID) createsTokenAccount = true;
    if (program !== SOLANA_SYSTEM_PROGRAM_ID) continue;
    const data = instruction.data!;
    // The system transfer tag is a u32; the lamport amount follows it.
    if (data[0] !== 2) continue;
    lamports += new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(4, true);
  }
  return { lamports, createsTokenAccount };
}

/** The fee is the signature fee plus the priority fee the message's compute budget asks for. */
function feeOf(message: CompiledMessage) {
  const { units, price } = readBudgets(message);
  return BASE_FEE_LAMPORTS + (BigInt(units) * price) / 1_000_000n;
}

function feeForMessage(message: string) {
  return feeOf(decodeMessage(decodeBase64(message)));
}

function simulate(wire: string) {
  if (rpcState.ownerAccountMissing) return { err: "AccountNotFound", logs: null, unitsConsumed: null };
  const message = decodeMessage(getTransactionDecoder().decode(decodeBase64(wire)).messageBytes);
  const { lamports, createsTokenAccount } = lamportsSpent(message);
  const spent = lamports + feeOf(message) + (createsTokenAccount ? ATA_RENT_LAMPORTS : 0n);
  if (rpcState.balance < spent) return { err: "InsufficientFundsForFee", logs: null, unitsConsumed: null };
  // An account left with more than zero but less than its rent-exempt minimum fails the rent check.
  const left = rpcState.balance - spent;
  if (left > 0n && left < RENT_EXEMPT_MINIMUM_LAMPORTS) {
    return { err: "InsufficientFundsForRent", logs: null, unitsConsumed: null };
  }
  return { err: null, logs: null, unitsConsumed: 1_000n };
}

const nativeToken = {
  address: "So11111111111111111111111111111111111111112",
  decimals: 9,
  isNative: true,
};
const usdcToken = {
  address: usdcMint,
  decimals: 6,
  isNative: false,
  tokenProgram: SOLANA_TOKEN_PROGRAM_ID,
};

describe("prepareSolanaTransfer SOL accounting TRD-213", () => {
  beforeEach(() => {
    rpcState.balance = 0n;
    rpcState.ownerAccountMissing = false;
    rpcState.recipientAccountMissing = false;
  });

  it("measures the probe without the priority fee, so a wallet funded for exactly the quoted fee still sends", async () => {
    // 0.05 SOL, holding back the quoted fee and the rent-exempt minimum: the wallet's own Max.
    rpcState.balance = 50_000_000n;
    const amount = 49_104_060n;

    const plan = await prepareSolanaTransfer({ owner, recipient, token: nativeToken, amount });

    // 1,000 measured units + 20% margin at 50,000 micro-lamports is 60 lamports on top of the signature fee.
    expect(plan.networkFee).toBe(5_060n);
  });

  it("reports the token account rent while the wallet is too short of SOL to pay it", async () => {
    rpcState.balance = 1_000_000n;

    // The quote keeps the rent and the fee, so the form can show what is missing and keep Send disabled.
    // The probe cannot run without the fee, so the fee falls back to the transfer's full compute limit.
    await expect(
      prepareSolanaTransfer({ owner, recipient, token: usdcToken, amount: 1_000_000n, allowInsufficientSol: true })
    ).resolves.toMatchObject({ networkFee: 15_000n, rentLamports: ATA_RENT_LAMPORTS, createsTokenAccount: true });

    // A send is not a quote: the same shortfall still fails it.
    await expect(
      prepareSolanaTransfer({ owner, recipient, token: usdcToken, amount: 1_000_000n })
    ).rejects.toThrow("Insufficient SOL in your wallet for gas");
  });

  it("still quotes recipient token account rent when the sender has zero SOL and no native account", async () => {
    rpcState.ownerAccountMissing = true;

    await expect(
      quoteSolanaTransfer({ owner, recipient, token: usdcToken, amount: 1_000_000n })
    ).resolves.toEqual({ networkFee: 15_000n, rentLamports: ATA_RENT_LAMPORTS, createsTokenAccount: true });

    await expect(
      prepareSolanaTransfer({ owner, recipient, token: usdcToken, amount: 1_000_000n })
    ).rejects.toThrow("Insufficient SOL in your wallet for gas");
  });

  it("estimates the native transfer fee once the recipient is valid, before an amount is entered", async () => {
    rpcState.balance = 50_000_000n;

    await expect(quoteSolanaTransfer({ owner, recipient, token: nativeToken })).resolves.toEqual({
      networkFee: 5_060n,
      rentLamports: 0n,
      createsTokenAccount: false,
    });

    // A recipient with no account yet still gets a fee estimate instead of failing the rent-exempt check.
    rpcState.recipientAccountMissing = true;
    await expect(quoteSolanaTransfer({ owner, recipient, token: nativeToken })).resolves.toEqual({
      networkFee: 5_060n,
      rentLamports: 0n,
      createsTokenAccount: false,
    });

    // Signing still requires a positive exact amount.
    await expect(
      prepareSolanaTransfer({ owner, recipient, token: nativeToken, amount: 0n })
    ).rejects.toThrow("Enter an amount greater than zero");
  });
});

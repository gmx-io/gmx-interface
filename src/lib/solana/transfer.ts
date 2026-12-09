import {
  AccountRole,
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  createTransactionMessage,
  getBase64Decoder,
  getBase64EncodedWireTransaction,
  getCompiledTransactionMessageDecoder,
  getPublicKeyFromAddress,
  getSignatureFromTransaction,
  getTransactionDecoder,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  signature as solanaSignature,
  verifySignature,
  type Blockhash,
  type Instruction,
  type TransactionError as SolanaTransactionError,
  type TransactionMessageBytesBase64,
} from "@solana/kit";

import { getIsSolanaNetworkEnabled } from "config/ab";
import { SOLANA_SYSTEM_PROGRAM_ID, SOLANA_TOKEN_2022_PROGRAM_ID, SOLANA_TOKEN_PROGRAM_ID } from "config/gmsol/program";

import { isValidSolanaAddress } from "./address";
import { fetchSolanaBalances, getSolanaAssociatedTokenAddress } from "./balances";
import { copySolanaBytes, isSameSolanaBytes } from "./bytes";
import { LIGHTHOUSE_PROGRAM, validateSolanaLighthouseInstruction } from "./lighthouse";
import { fetchSolanaAccounts, getSolanaRpc } from "./rpc";
import { getIsSolanaPreflightFailure, withSolanaWalletPromptTimeout } from "./sendSignedTransaction";
import { fetchSolanaSignatureStatus, isSolanaStatusConfirmed } from "./transactionExpiry";
import {
  formatSolanaSimulationError,
  isSolanaInsufficientFunds,
  readIsSolanaPayerUnfunded,
} from "./transactionFailure";
import {
  computeBudgetInstructions,
  createAssociatedTokenAccountInstruction,
  SOLANA_TRANSFER_COMPUTE_UNIT_PRICE,
  systemTransferInstruction,
  tokenTransferCheckedInstruction,
} from "./transferInstructions";

const RPC_TIMEOUT_MS = 20_000;
const rpcOptions = () => ({ abortSignal: AbortSignal.timeout(RPC_TIMEOUT_MS) });
const MESSAGE_ERROR = "Wallet returned a different transaction message";
// Every SOL shortfall, before signing or at preflight, reports the same message as a gmsol order.
const SOLANA_INSUFFICIENT_SOL_ERROR = "Insufficient SOL in your wallet for gas";
// Generous limit for the first simulation; the sent transfer uses what it consumed plus a margin.
const SIMULATION_COMPUTE_UNIT_LIMIT = 200_000;
const MIN_COMPUTE_UNIT_LIMIT = 1_000;
const RESEND_INTERVAL_MS = 2_000;
// A blockhash lives about 150 blocks (~60-90 s); resending past that window cannot land.
const RESEND_WINDOW_MS = 120_000;
export const SOLANA_TRANSFER_RESEND_INTERVAL_MS = RESEND_INTERVAL_MS;

/** An account's data arrives as base64; its decoded size is what the rent exemption is keyed on. */
function getBase64ByteLength(value: string) {
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  return (value.length / 4) * 3 - padding;
}

export type SolanaTransferToken = {
  // Native SOL keeps NATIVE_TOKEN_ADDRESS; SPL tokens use their mint.
  address: string;
  decimals: number;
  isNative: boolean;
  tokenProgram?: string;
};

export type SolanaTransferPlan = {
  owner: string;
  recipient: string;
  token: SolanaTransferToken;
  amount: bigint;
  networkFee: bigint;
  // Lamports the recipient's token account takes when the transfer creates it; 0 otherwise.
  rentLamports: bigint;
  createsTokenAccount: boolean;
  lastValidBlockHeight: bigint;
  // The slot the blockhash was read at; diagnostics must not read an account from an older node.
  blockhashSlot: bigint;
  // The unsigned transaction the selected wallet signs; the sent request is exactly this plan.
  bytes: Uint8Array;
};

export class SolanaTransferError extends Error {
  constructor(
    message: string,
    readonly signature: string | undefined = undefined
  ) {
    super(message);
    this.name = "SolanaTransferError";
  }
}

export { isValidSolanaAddress };

export function getSolanaTransferTokenProgram(token: SolanaTransferToken) {
  return token.isNative ? SOLANA_SYSTEM_PROGRAM_ID : token.tokenProgram ?? SOLANA_TOKEN_PROGRAM_ID;
}

function compileTransfer({
  owner,
  instructions,
  blockhash,
  lastValidBlockHeight,
}: {
  owner: string;
  instructions: Instruction[];
  blockhash: Blockhash;
  lastValidBlockHeight: bigint;
}) {
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (tx) => setTransactionMessageFeePayer(address(owner), tx),
    (tx) => setTransactionMessageLifetimeUsingBlockhash({ blockhash, lastValidBlockHeight }, tx),
    (tx) => appendTransactionMessageInstructions(instructions, tx)
  );
  return compileTransaction(message);
}

export type SolanaTransferQuote = Pick<
  SolanaTransferPlan,
  "networkFee" | "rentLamports" | "createsTokenAccount"
>;

async function buildSolanaTransfer({
  owner,
  recipient,
  token,
  amount,
  allowInsufficientSol,
  estimateNativeFee,
}: {
  owner: string;
  recipient: string;
  token: SolanaTransferToken;
  amount: bigint | undefined;
  allowInsufficientSol: boolean;
  estimateNativeFee: boolean;
}): Promise<SolanaTransferPlan> {
  if (!getIsSolanaNetworkEnabled()) throw new SolanaTransferError("Solana network is disabled");
  if (!isValidSolanaAddress(owner)) throw new SolanaTransferError("Connect a Solana wallet before sending");
  if (!isValidSolanaAddress(recipient)) throw new SolanaTransferError("Enter a valid Solana address");
  if (recipient === owner) throw new SolanaTransferError("The recipient is the same as your wallet");
  const isEstimatingNativeFee = estimateNativeFee && token.isNative && (amount === undefined || amount <= 0n);
  if (!isEstimatingNativeFee && (amount === undefined || amount <= 0n)) {
    throw new SolanaTransferError("Enter an amount greater than zero");
  }

  const tokenProgram = getSolanaTransferTokenProgram(token);
  const tokenAddresses = token.isNative
    ? []
    : await Promise.all(
        [owner, recipient].map((accountOwner) =>
          getSolanaAssociatedTokenAddress({ owner: accountOwner, mint: token.address, tokenProgram })
        )
      );
  const rpc = getSolanaRpc();
  const [lifetime, accounts, recipientRentExemptMinimum, balances] = await Promise.all([
    rpc.getLatestBlockhash({ commitment: "confirmed" }).send(rpcOptions()),
    fetchSolanaAccounts([address(owner), address(recipient), ...tokenAddresses.map((key) => address(key))]),
    rpc.getMinimumBalanceForRentExemption(0n, { commitment: "confirmed" }).send(rpcOptions()),
    token.isNative
      ? Promise.resolve(undefined)
      : fetchSolanaBalances({
          owner,
          tokens: [
            {
              address: token.address,
              tokenProgram:
                tokenProgram === SOLANA_TOKEN_2022_PROGRAM_ID ? SOLANA_TOKEN_2022_PROGRAM_ID : SOLANA_TOKEN_PROGRAM_ID,
            },
          ],
        }),
  ]);
  const [ownerAccount, recipientAccount] = accounts;
  // An unfunded wallet has no account at all, so the network reports the same shortfall as a missing fee.
  // A quote still continues so the form can show the recipient token account rent while keeping Send blocked.
  if (!ownerAccount && !allowInsufficientSol) {
    throw new SolanaTransferError(SOLANA_INSUFFICIENT_SOL_ERROR);
  }
  if (ownerAccount && (ownerAccount.owner !== SOLANA_SYSTEM_PROGRAM_ID || ownerAccount.executable)) {
    throw new SolanaTransferError("Invalid Solana wallet account");
  }
  if (recipientAccount?.executable) throw new SolanaTransferError("The recipient is a program account");
  if (recipientAccount && recipientAccount.owner !== SOLANA_SYSTEM_PROGRAM_ID) {
    throw new SolanaTransferError("The recipient is a token account. Enter the wallet address instead");
  }

  const transferAmount = isEstimatingNativeFee ? (recipientAccount ? 1n : recipientRentExemptMinimum) : amount!;

  const instructions: Instruction[] = [];
  let createsTokenAccount = false;
  // The wallet's own account for the mint; its size sets the rent of the account the transfer creates.
  let sourceTokenAccountSize = 0;
  if (token.isNative) {
    // A new system account must start rent-exempt, or the network rejects the transfer.
    if (!recipientAccount && transferAmount < recipientRentExemptMinimum) {
      throw new SolanaTransferError("Amount is below the rent-exempt minimum for a new Solana account");
    }
    instructions.push(systemTransferInstruction({ owner, recipient, lamports: transferAmount }));
  } else {
    const [source, destination] = tokenAddresses;
    const sourceAccount = accounts[2];
    // An account at the ATA address is only a token account when the mint's program owns it, as balances.ts checks.
    if (!sourceAccount || sourceAccount.owner !== tokenProgram || sourceAccount.executable) {
      throw new SolanaTransferError("No token account for this mint in the connected wallet");
    }
    sourceTokenAccountSize = getBase64ByteLength(sourceAccount.data[0]);
    if (accounts[3] && (accounts[3].owner !== tokenProgram || accounts[3].executable)) {
      throw new SolanaTransferError("The recipient's token account is not valid for this mint");
    }
    if (!accounts[3]) {
      createsTokenAccount = true;
      instructions.push(
        createAssociatedTokenAccountInstruction({
          payer: owner,
          tokenAccount: destination,
          recipient,
          mint: token.address,
          tokenProgram,
        })
      );
    }
    instructions.push(
      tokenTransferCheckedInstruction({
        source,
        mint: token.address,
        destination,
        owner,
        amount: transferAmount,
        decimals: token.decimals,
        tokenProgram,
      })
    );
  }

  // Checked before the simulations: a token shortfall fails them with an opaque program error.
  if (!token.isNative) {
    const balance = balances?.[token.address];
    if (balance === undefined) throw new SolanaTransferError("Unable to read the token balance");
    if (transferAmount > balance) throw new SolanaTransferError("Insufficient token balance");
  }

  const compileWithBudget = (units: number, microLamportsPerUnit = SOLANA_TRANSFER_COMPUTE_UNIT_PRICE) =>
    compileTransfer({
      owner,
      // The transfer sets its own compute budget, so the wallet has no reason to add one and change the message.
      instructions: [
        ...computeBudgetInstructions({ units, microLamportsPerUnit }),
        ...instructions,
      ],
      blockhash: lifetime.value.blockhash,
      lastValidBlockHeight: lifetime.value.lastValidBlockHeight,
    });
  const simulate = (transaction: ReturnType<typeof compileWithBudget>) =>
    rpc
      .simulateTransaction(getBase64EncodedWireTransaction(transaction), {
        encoding: "base64",
        commitment: "confirmed",
        sigVerify: false,
        replaceRecentBlockhash: false,
      })
      .send(rpcOptions());
  const insufficientSolError = () => new SolanaTransferError(SOLANA_INSUFFICIENT_SOL_ERROR);
  // A short SOL balance fails in simulation before any explicit check can run, so report it as such. Any
  // other simulation error is thrown here; a shortfall is returned so the caller decides whether to fail.
  const checkSimulation = (value: {
    err: SolanaTransactionError | null;
    logs: readonly string[] | null;
  }) => {
    if (value.err === null) return false;
    if (isSolanaInsufficientFunds({ error: value.err, logs: value.logs })) return true;
    throw new SolanaTransferError(`Solana simulation failed: ${formatSolanaSimulationError(value.err)}`);
  };

  let units = SIMULATION_COMPUTE_UNIT_LIMIT;
  let probeShortOfSol = !ownerAccount;
  if (ownerAccount) {
    // Measure the compute without a priority fee: a probe at the full price needs more lamports than the
    // transfer it measures, so it would reject a wallet that can pay the real fee exactly.
    const probe = await simulate(compileWithBudget(SIMULATION_COMPUTE_UNIT_LIMIT, 0n));
    probeShortOfSol = checkSimulation(probe.value);
    const consumed = Number(probe.value.unitsConsumed ?? BigInt(SIMULATION_COMPUTE_UNIT_LIMIT));
    units = Math.min(SIMULATION_COMPUTE_UNIT_LIMIT, Math.max(MIN_COMPUTE_UNIT_LIMIT, Math.ceil(consumed * 1.2)));
  }

  const compiled = compileWithBudget(units);
  const messageBytes = getBase64Decoder().decode(compiled.messageBytes) as TransactionMessageBytesBase64;
  // The fee covers the signature and the priority fee the compute budget sets; the wallet signs exactly this.
  const [fee, simulation] = await Promise.all([
    rpc.getFeeForMessage(messageBytes, { commitment: "confirmed" }).send(rpcOptions()),
    ownerAccount ? simulate(compiled) : Promise.resolve(undefined),
  ]);
  if (fee.value === null) throw new SolanaTransferError("Cannot estimate network fees for this blockhash");
  const shortOfSol = probeShortOfSol || (simulation ? checkSimulation(simulation.value) : true);

  // A new associated account for the mint has the same size as the wallet's own account for it, so the rent
  // follows from that size. It is independent of the balance: the form must still show it while the wallet
  // is too short of SOL to pass the simulation, which is exactly when the shortfall matters.
  const rentLamports = createsTokenAccount
    ? await rpc
        .getMinimumBalanceForRentExemption(BigInt(sourceTokenAccountSize), { commitment: "confirmed" })
        .send(rpcOptions())
    : 0n;
  const requiredSolLamports = fee.value + rentLamports + (token.isNative ? transferAmount : 0n);
  if (shortOfSol || (ownerAccount?.lamports ?? 0n) < requiredSolLamports) {
    // A quote keeps the fee and the rent: the form reads the same shortfall from them and keeps Send disabled.
    if (!allowInsufficientSol) throw insufficientSolError();
  }

  return {
    owner,
    recipient,
    token,
    amount: transferAmount,
    networkFee: fee.value,
    rentLamports,
    createsTokenAccount,
    lastValidBlockHeight: lifetime.value.lastValidBlockHeight,
    blockhashSlot: lifetime.context.slot,
    bytes: copySolanaBytes(getTransactionEncoder().encode(compiled)),
  };
}

/**
 * Quotes fee and recipient token-account rent without producing signable bytes. For native SOL, an omitted
 * amount still estimates the transfer fee once the recipient is valid so Max can fill the amount.
 */
export async function quoteSolanaTransfer({
  owner,
  recipient,
  token,
  amount,
}: {
  owner: string;
  recipient: string;
  token: SolanaTransferToken;
  amount?: bigint;
}): Promise<SolanaTransferQuote> {
  const plan = await buildSolanaTransfer({
    owner,
    recipient,
    token,
    amount,
    allowInsufficientSol: true,
    estimateNativeFee: true,
  });
  return {
    networkFee: plan.networkFee,
    rentLamports: plan.rentLamports,
    createsTokenAccount: plan.createsTokenAccount,
  };
}

/**
 * Builds and checks a wallet-to-wallet transfer of native SOL or an SPL token. A missing recipient token
 * account is created by the transfer itself, and its rent is reported for the SOL check.
 */
export async function prepareSolanaTransfer({
  owner,
  recipient,
  token,
  amount,
  allowInsufficientSol = false,
}: {
  owner: string;
  recipient: string;
  token: SolanaTransferToken;
  amount: bigint;
  // A quote reports a SOL shortfall instead of failing, so the form can still show the fee and the rent.
  allowInsufficientSol?: boolean;
}): Promise<SolanaTransferPlan> {
  return buildSolanaTransfer({
    owner,
    recipient,
    token,
    amount,
    allowInsufficientSol,
    estimateNativeFee: false,
  });
}

/** Wallet-signed bytes must carry the reviewed transfer, with only additive read-only Lighthouse assertions. */
export function validateSolanaSignedTransfer({
  originalBytes,
  signedBytes,
  owner,
}: {
  originalBytes: Uint8Array;
  signedBytes: Uint8Array;
  owner: string;
}) {
  const decoder = getTransactionDecoder();
  const original = decoder.decode(originalBytes);
  const signed = decoder.decode(signedBytes);
  if (isSameSolanaBytes(original.messageBytes, signed.messageBytes)) return signed;

  const before = getCompiledTransactionMessageDecoder().decode(original.messageBytes);
  const after = getCompiledTransactionMessageDecoder().decode(signed.messageBytes);
  // The reason names what the wallet changed, so a rejected wallet can be identified from the error.
  const reject = (reason: string): never => {
    throw new SolanaTransferError(`${MESSAGE_ERROR} (${reason})`);
  };
  const lookups = (after as { addressTableLookups?: readonly unknown[] }).addressTableLookups ?? [];
  if (lookups.length > 0) reject("added address lookup tables");
  if (after.header.numSignerAccounts !== 1 || after.header.numReadonlySignerAccounts !== 0) reject("changed signers");
  if (after.staticAccounts[0] !== owner) reject("changed fee payer");
  if (before.lifetimeToken !== after.lifetimeToken) reject("changed blockhash");

  // The account set and permissions stay as reviewed; only the read-only Lighthouse program may be added.
  const writableCount = after.staticAccounts.length - after.header.numReadonlyNonSignerAccounts;
  const beforeWritableCount = before.staticAccounts.length - before.header.numReadonlyNonSignerAccounts;
  const added = after.staticAccounts.filter((key) => !before.staticAccounts.includes(key));
  if (before.staticAccounts.some((key) => !after.staticAccounts.includes(key))) reject("changed the accounts");
  if (added.length > 1) reject("changed the accounts");
  if (
    added.length === 1 &&
    (added[0] !== LIGHTHOUSE_PROGRAM || after.staticAccounts.indexOf(added[0]) < writableCount)
  ) {
    reject("changed the accounts");
  }
  const beforeWritable = before.staticAccounts.slice(0, beforeWritableCount);
  const afterWritable = after.staticAccounts.slice(0, writableCount);
  if (
    beforeWritable.some((key) => !afterWritable.includes(key)) ||
    afterWritable.some((key) => !beforeWritable.includes(key))
  ) {
    reject("changed account permissions");
  }

  const originalAccounts = new Set<string>(before.staticAccounts);
  let index = 0;
  let assertions = 0;
  for (const signedInstruction of after.instructions) {
    const program = after.staticAccounts[signedInstruction.programAddressIndex];
    const signedAccounts = signedInstruction.accountIndices ?? [];
    const signedData = signedInstruction.data ?? new Uint8Array();
    if (program === LIGHTHOUSE_PROGRAM) {
      validateSolanaLighthouseInstruction(
        {
          programAddress: address(LIGHTHOUSE_PROGRAM),
          accounts: signedAccounts.map((accountIndex) => ({
            address: address(after.staticAccounts[accountIndex]),
            role: AccountRole.READONLY,
          })),
          data: copySolanaBytes(signedData),
        },
        originalAccounts
      );
      assertions++;
      continue;
    }
    const expected = before.instructions[index++];
    if (!expected) reject(`added an instruction for ${program}`);
    const expectedAccounts = expected.accountIndices ?? [];
    const expectedData = expected.data ?? new Uint8Array();
    if (before.staticAccounts[expected.programAddressIndex] !== program) {
      const addedInstruction = after.instructions.length > before.instructions.length;
      reject(`${addedInstruction ? "added" : "replaced"} an instruction for ${program}`);
    }
    if (
      expectedAccounts.length !== signedAccounts.length ||
      !expectedAccounts.every(
        (accountIndex, position) =>
          before.staticAccounts[accountIndex] === after.staticAccounts[signedAccounts[position]]
      ) ||
      !isSameSolanaBytes(expectedData, signedData)
    ) {
      reject(`changed an instruction for ${program}`);
    }
  }
  if (index !== before.instructions.length) reject("removed an instruction");
  // A changed message is only the reviewed one plus assertions; anything else must be identical.
  if (assertions === 0) reject("changed the message");
  return signed;
}

/** Signs the reviewed plan with the selected wallet and broadcasts it; the caller tracks the signature. */
/**
 * Rebroadcasts the same signed bytes until the caller sees a final status or the deadline passes. RPCs and leaders
 * drop transactions under load, and a send with `maxRetries: 0` is never retried by the RPC itself. The bytes carry one
 * signature, so at most one copy lands.
 */
export async function resendSolanaTransfer({
  wire,
  isPending,
  deadline,
}: {
  wire: ReturnType<typeof getBase64EncodedWireTransaction>;
  isPending: () => boolean;
  deadline: number;
}) {
  const rpc = getSolanaRpc();
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, RESEND_INTERVAL_MS));
    if (Date.now() > deadline || !isPending() || !getIsSolanaNetworkEnabled()) return;
    void rpc
      .sendTransaction(wire, { encoding: "base64", skipPreflight: true, maxRetries: 0n })
      .send(rpcOptions())
      .catch(() => undefined);
  }
}

export async function sendSolanaTransfer({
  plan,
  getWalletAddress,
  signTransaction,
  onBeforeBroadcast,
  isPending,
}: {
  plan: SolanaTransferPlan;
  getWalletAddress: () => string | undefined;
  signTransaction: (bytes: Uint8Array) => Promise<Uint8Array>;
  // Persists the signature before it can land, so a reload during the broadcast still tracks it.
  onBeforeBroadcast: (signature: string) => void;
  // True until the tracker sees a final status; the signed bytes are resent meanwhile.
  isPending: () => boolean;
}): Promise<{ signature: string }> {
  if (!getIsSolanaNetworkEnabled()) throw new SolanaTransferError("Solana network is disabled");
  if (getWalletAddress() !== plan.owner) throw new SolanaTransferError("Connected Solana wallet changed");
  const rpc = getSolanaRpc();
  const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));
  const assertNotExpired = async () => {
    const blockHeight = await rpc.getBlockHeight({ commitment: "confirmed" }).send(rpcOptions());
    if (blockHeight > plan.lastValidBlockHeight) throw new SolanaTransferError("The transfer expired; review it again");
  };
  await assertNotExpired();
  // A wallet prompt that never answers must not leave the form "Sending..." and the pending lock set.
  const signedBytes = await withSolanaWalletPromptTimeout(signTransaction(plan.bytes.slice()));
  if (getWalletAddress() !== plan.owner) throw new SolanaTransferError("Connected Solana wallet changed");
  const signed = validateSolanaSignedTransfer({ originalBytes: plan.bytes, signedBytes, owner: plan.owner });
  const signatureBytes = signed.signatures[address(plan.owner)];
  if (
    !signatureBytes ||
    !(await verifySignature(await getPublicKeyFromAddress(address(plan.owner)), signatureBytes, signed.messageBytes))
  ) {
    throw new SolanaTransferError("Invalid wallet signature");
  }
  const signature = getSignatureFromTransaction(signed);
  await assertNotExpired();
  if (getWalletAddress() !== plan.owner) throw new SolanaTransferError("Connected Solana wallet changed");
  onBeforeBroadcast(signature);
  const wire = getBase64EncodedWireTransaction(signed);
  const startResending = () => void resendSolanaTransfer({ wire, isPending, deadline: Date.now() + RESEND_WINDOW_MS });
  let sent: string;
  try {
    sent = await rpc
      .sendTransaction(wire, {
        encoding: "base64",
        skipPreflight: false,
        preflightCommitment: "confirmed",
        maxRetries: 0n,
      })
      .send(rpcOptions());
  } catch (error) {
    // A preflight rejection proves the transfer did not land; any other failure is ambiguous, so keep its signature.
    if (getIsSolanaPreflightFailure(error)) {
      const failure = { error: error.cause, logs: error.context.logs ?? null };
      // The runtime names an unpaid fee directly; a missing payer account is the same shortfall only when fresh
      // evidence shows the wallet is unfunded, so a node behind the blockhash cannot fake it.
      const shortOfSol =
        isSolanaInsufficientFunds(failure) ||
        (await readIsSolanaPayerUnfunded({
          failure,
          rpc,
          owner: plan.owner,
          minContextSlot: plan.blockhashSlot,
          fee: plan.networkFee,
        }));
      throw new SolanaTransferError(shortOfSol ? SOLANA_INSUFFICIENT_SOL_ERROR : errorMessage(error));
    }
    startResending();
    throw new SolanaTransferError(errorMessage(error), signature);
  }
  startResending();
  if (sent !== signature) throw new SolanaTransferError("RPC returned an unexpected transaction signature", signature);
  return { signature: sent };
}

export type SolanaTransferStatus =
  | { status: "pending" }
  | { status: "confirmed"; slot: bigint }
  // "insufficient-sol": the network refused the transfer for a SOL shortfall the wallet has to fix.
  | { status: "failed"; slot: bigint; failure?: "insufficient-sol" }
  // A finalized block past the blockhash's last valid height, and still no status: the transfer can never land.
  | { status: "dropped" };

export async function fetchSolanaTransferStatus({
  signature,
  lastValidBlockHeight,
}: {
  signature: string;
  lastValidBlockHeight: bigint;
}): Promise<SolanaTransferStatus> {
  const rpc = getSolanaRpc();
  const readStatus = async (): Promise<{ result?: SolanaTransferStatus; contextSlot: bigint }> => {
    const { context, value } = await fetchSolanaSignatureStatus({ rpc, signature: solanaSignature(signature) });
    const status = value[0];
    if (!status) return { contextSlot: context.slot };
    if (!isSolanaStatusConfirmed(status)) {
      // Processed: the transfer landed and is waiting for confirmation.
      return { result: { status: "pending" }, contextSlot: context.slot };
    }
    if (status.err === null) {
      return { result: { status: "confirmed", slot: status.slot }, contextSlot: context.slot };
    }
    // A shortfall is the one failure the wallet can fix, so it is named rather than reported as a generic failure.
    return {
      result: {
        status: "failed",
        slot: status.slot,
        failure: isSolanaInsufficientFunds({ error: status.err, logs: null })
          ? "insufficient-sol"
          : undefined,
      },
      contextSlot: context.slot,
    };
  };

  const status = await readStatus();
  if (status.result) return status.result;
  // Only a finalized height proves expiry; a confirmed block can still be rolled back.
  const finalized = await rpc.getEpochInfo({ commitment: "finalized" }).send(rpcOptions());
  if (finalized.blockHeight <= lastValidBlockHeight) return { status: "pending" };
  // Read the status again after seeing expiry, so a lagging first read never marks a landed transfer as dropped.
  // A node still behind the finalized slot cannot rule the transfer out either; keep it pending until it can.
  const recheck = await readStatus();
  if (recheck.result) return recheck.result;
  return recheck.contextSlot >= finalized.absoluteSlot ? { status: "dropped" } : { status: "pending" };
}

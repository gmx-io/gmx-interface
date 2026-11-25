import {
  AccountRole,
  address,
  appendTransactionMessageInstructions,
  compileTransaction,
  createTransactionMessage,
  getAddressEncoder,
  getBase64Decoder,
  getBase64EncodedWireTransaction,
  getCompiledTransactionMessageDecoder,
  getProgramDerivedAddress,
  getPublicKeyFromAddress,
  getSignatureFromTransaction,
  getTransactionDecoder,
  getTransactionEncoder,
  isAddress,
  isSolanaError,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  signature as solanaSignature,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
  verifySignature,
  type Blockhash,
  type Instruction,
  type TransactionMessageBytesBase64,
} from "@solana/kit";

import { getIsSolanaNetworkEnabled } from "config/ab";
import { SOLANA_SYSTEM_PROGRAM_ID, SOLANA_TOKEN_2022_PROGRAM_ID, SOLANA_TOKEN_PROGRAM_ID } from "config/gmsol/program";

import { fetchSolanaBalances } from "./balances";
import { copySolanaBytes, isSameSolanaBytes } from "./bytes";
import { LIGHTHOUSE_PROGRAM, validateSolanaLighthouseInstruction } from "./lighthouse";
import { fetchSolanaAccounts, getSolanaRpc } from "./rpc";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  computeBudgetInstructions,
  createAssociatedTokenAccountInstruction,
  SOLANA_TRANSFER_COMPUTE_UNIT_PRICE,
  systemTransferInstruction,
  tokenTransferCheckedInstruction,
} from "./transferInstructions";

const RPC_TIMEOUT_MS = 20_000;
const CONFIRM_TIMEOUT_MS = 90_000;
const rpcOptions = () => ({ abortSignal: AbortSignal.timeout(RPC_TIMEOUT_MS) });
const MESSAGE_ERROR = "Wallet returned a different transaction message";
// Generous limit for the first simulation; the sent transfer uses what it consumed plus a margin.
const SIMULATION_COMPUTE_UNIT_LIMIT = 200_000;
const MIN_COMPUTE_UNIT_LIMIT = 1_000;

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
  blockhash: string;
  lastValidBlockHeight: bigint;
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

export function isValidSolanaAddress(value: string) {
  return isAddress(value);
}

export function getSolanaTransferTokenProgram(token: SolanaTransferToken) {
  return token.isNative ? SOLANA_SYSTEM_PROGRAM_ID : token.tokenProgram ?? SOLANA_TOKEN_PROGRAM_ID;
}

export async function getSolanaAssociatedTokenAddress({
  owner,
  mint,
  tokenProgram,
}: {
  owner: string;
  mint: string;
  tokenProgram: string;
}) {
  const encoder = getAddressEncoder();
  const [key] = await getProgramDerivedAddress({
    programAddress: address(ASSOCIATED_TOKEN_PROGRAM_ID),
    seeds: [encoder.encode(address(owner)), encoder.encode(address(tokenProgram)), encoder.encode(address(mint))],
  });
  return key;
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

/**
 * Builds and checks a wallet-to-wallet transfer of native SOL or an SPL token. A missing recipient token
 * account is created by the transfer itself, and its rent is reported for the SOL check.
 */
export async function prepareSolanaTransfer({
  owner,
  recipient,
  token,
  amount,
}: {
  owner: string;
  recipient: string;
  token: SolanaTransferToken;
  amount: bigint;
}): Promise<SolanaTransferPlan> {
  if (!getIsSolanaNetworkEnabled()) throw new SolanaTransferError("Solana network is disabled");
  if (!isValidSolanaAddress(owner)) throw new SolanaTransferError("Connect a Solana wallet before sending");
  if (!isValidSolanaAddress(recipient)) throw new SolanaTransferError("Enter a valid Solana address");
  if (recipient === owner) throw new SolanaTransferError("The recipient is the same as your wallet");
  if (amount <= 0n) throw new SolanaTransferError("Enter an amount greater than zero");

  const tokenProgram = getSolanaTransferTokenProgram(token);
  const tokenAddresses = token.isNative
    ? []
    : await Promise.all(
        [owner, recipient].map((accountOwner) =>
          getSolanaAssociatedTokenAddress({ owner: accountOwner, mint: token.address, tokenProgram })
        )
      );
  const destinationTokenAccount = tokenAddresses[1];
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
  if (!ownerAccount || ownerAccount.owner !== SOLANA_SYSTEM_PROGRAM_ID || ownerAccount.executable) {
    throw new SolanaTransferError("Invalid Solana wallet account");
  }
  if (recipientAccount?.executable) throw new SolanaTransferError("The recipient is a program account");
  if (recipientAccount && recipientAccount.owner !== SOLANA_SYSTEM_PROGRAM_ID) {
    throw new SolanaTransferError("The recipient is a token account. Enter the wallet address instead");
  }

  const instructions: Instruction[] = [];
  let createsTokenAccount = false;
  if (token.isNative) {
    // A new system account must start rent-exempt, or the network rejects the transfer.
    if (!recipientAccount && amount < recipientRentExemptMinimum) {
      throw new SolanaTransferError("Amount is below the rent-exempt minimum for a new Solana account");
    }
    instructions.push(systemTransferInstruction({ owner, recipient, lamports: amount }));
  } else {
    const [source, destination] = tokenAddresses;
    if (!accounts[2]) throw new SolanaTransferError("No token account for this mint in the connected wallet");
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
        amount,
        decimals: token.decimals,
        tokenProgram,
      })
    );
  }

  const simulatedAccounts = [address(owner), ...(createsTokenAccount ? [address(destinationTokenAccount)] : [])];
  const compileWithBudget = (units: number) =>
    compileTransfer({
      owner,
      // The transfer sets its own compute budget, so the wallet has no reason to add one and change the message.
      instructions: [
        ...computeBudgetInstructions({ units, microLamportsPerUnit: SOLANA_TRANSFER_COMPUTE_UNIT_PRICE }),
        ...instructions,
      ],
      blockhash: lifetime.value.blockhash,
      lastValidBlockHeight: lifetime.value.lastValidBlockHeight,
    });
  const simulate = (transaction: ReturnType<typeof compileTransfer>) =>
    rpc
      .simulateTransaction(getBase64EncodedWireTransaction(transaction), {
        encoding: "base64",
        commitment: "confirmed",
        sigVerify: false,
        replaceRecentBlockhash: false,
        accounts: { addresses: simulatedAccounts, encoding: "base64" },
      })
      .send(rpcOptions());

  const probe = await simulate(compileWithBudget(SIMULATION_COMPUTE_UNIT_LIMIT));
  if (probe.value.err !== null) {
    throw new SolanaTransferError(`Solana simulation failed: ${JSON.stringify(probe.value.err)}`);
  }
  const consumed = Number(probe.value.unitsConsumed ?? BigInt(SIMULATION_COMPUTE_UNIT_LIMIT));
  const units = Math.min(SIMULATION_COMPUTE_UNIT_LIMIT, Math.max(MIN_COMPUTE_UNIT_LIMIT, Math.ceil(consumed * 1.2)));

  const compiled = compileWithBudget(units);
  const messageBytes = getBase64Decoder().decode(compiled.messageBytes) as TransactionMessageBytesBase64;
  // The fee covers the signature and the priority fee the compute budget sets; the wallet signs exactly this.
  const [fee, simulation] = await Promise.all([
    rpc.getFeeForMessage(messageBytes, { commitment: "confirmed" }).send(rpcOptions()),
    simulate(compiled),
  ]);
  if (fee.value === null) throw new SolanaTransferError("Cannot estimate network fees for this blockhash");
  if (simulation.value.err !== null) {
    throw new SolanaTransferError(`Solana simulation failed: ${JSON.stringify(simulation.value.err)}`);
  }

  if (!token.isNative) {
    const balance = balances?.[token.address];
    if (balance === undefined) throw new SolanaTransferError("Unable to read the token balance");
    if (amount > balance) throw new SolanaTransferError("Insufficient token balance");
  }

  // The simulation reports the created token account's own rent, so no fixed size is assumed.
  const rentLamports = createsTokenAccount ? simulation.value.accounts?.[1]?.lamports ?? 0n : 0n;
  if (createsTokenAccount && rentLamports === 0n) {
    throw new SolanaTransferError("Unable to estimate the token account rent");
  }
  const requiredSolLamports = fee.value + rentLamports + (token.isNative ? amount : 0n);
  if (ownerAccount.lamports < requiredSolLamports) {
    throw new SolanaTransferError(
      rentLamports > 0n
        ? "Not enough SOL for the amount, the network fee and the token account rent"
        : "Not enough SOL for the amount and the network fee"
    );
  }

  return {
    owner,
    recipient,
    token,
    amount,
    networkFee: fee.value,
    rentLamports,
    createsTokenAccount,
    blockhash: lifetime.value.blockhash,
    lastValidBlockHeight: lifetime.value.lastValidBlockHeight,
    bytes: copySolanaBytes(getTransactionEncoder().encode(compiled)),
  };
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
  const sameMessage = isSameSolanaBytes(original.messageBytes, signed.messageBytes);
  if (!sameMessage) {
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
    const originalAccounts = new Set<string>(before.staticAccounts);
    const writableCount = after.staticAccounts.length - after.header.numReadonlyNonSignerAccounts;
    for (let index = 0; index < writableCount; index++) {
      if (!originalAccounts.has(after.staticAccounts[index])) reject("added a writable account");
    }
    for (let index = 0; index < before.staticAccounts.length - before.header.numReadonlyNonSignerAccounts; index++) {
      if (!after.staticAccounts.slice(0, writableCount).includes(before.staticAccounts[index])) {
        reject("changed account permissions");
      }
    }
    let index = 0;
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
        continue;
      }
      const expected = before.instructions[index++];
      if (!expected) reject(`added an instruction for ${program}`);
      const expectedAccounts = expected.accountIndices ?? [];
      const expectedData = expected.data ?? new Uint8Array();
      if (before.staticAccounts[expected.programAddressIndex] !== program) {
        const added = after.instructions.length > before.instructions.length;
        reject(`${added ? "added" : "replaced"} an instruction for ${program}`);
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
  }
  return signed;
}

/** Signs the reviewed plan with the selected wallet and broadcasts it; the caller tracks the signature. */
export async function sendSolanaTransfer({
  plan,
  getWalletAddress,
  signTransaction,
  onBeforeBroadcast,
}: {
  plan: SolanaTransferPlan;
  getWalletAddress: () => string | undefined;
  signTransaction: (bytes: Uint8Array) => Promise<Uint8Array>;
  // Persists the signature before it can land, so a reload during the broadcast still tracks it.
  onBeforeBroadcast: (signature: string) => void;
}): Promise<{ signature: string }> {
  if (!getIsSolanaNetworkEnabled()) throw new SolanaTransferError("Solana network is disabled");
  if (getWalletAddress() !== plan.owner) throw new SolanaTransferError("Connected Solana wallet changed");
  const rpc = getSolanaRpc();
  const assertNotExpired = async () => {
    const blockHeight = await rpc.getBlockHeight({ commitment: "confirmed" }).send(rpcOptions());
    if (blockHeight > plan.lastValidBlockHeight) throw new SolanaTransferError("The transfer expired; review it again");
  };
  await assertNotExpired();
  const signedBytes = await signTransaction(plan.bytes.slice());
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
  onBeforeBroadcast(signature);
  let sent: string;
  try {
    sent = await rpc
      .sendTransaction(getBase64EncodedWireTransaction(signed), {
        encoding: "base64",
        skipPreflight: false,
        preflightCommitment: "confirmed",
        maxRetries: 0n,
      })
      .send(rpcOptions());
  } catch (error) {
    // A preflight rejection proves the transfer did not land; any other failure is ambiguous, so keep its signature.
    if (isSolanaError(error, SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE)) {
      throw new SolanaTransferError(error instanceof Error ? error.message : String(error));
    }
    throw new SolanaTransferError(error instanceof Error ? error.message : String(error), signature);
  }
  if (sent !== signature) throw new SolanaTransferError("RPC returned an unexpected transaction signature", signature);
  return { signature: sent };
}

export type SolanaTransferStatus =
  | { status: "pending" }
  | { status: "confirmed"; slot: bigint }
  | { status: "failed"; slot: bigint }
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
  const readStatus = async (): Promise<SolanaTransferStatus | undefined> => {
    const { value } = await rpc
      .getSignatureStatuses([solanaSignature(signature)], { searchTransactionHistory: true })
      .send(rpcOptions());
    const status = value[0];
    if (!status) return undefined;
    if (status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized") {
      return { status: status.err === null ? "confirmed" : "failed", slot: status.slot };
    }
    // Processed: the transfer landed and is waiting for confirmation.
    return { status: "pending" };
  };

  const status = await readStatus();
  if (status) return status;
  // Only a finalized height proves expiry; a confirmed block can still be rolled back.
  const finalizedHeight = await rpc.getBlockHeight({ commitment: "finalized" }).send(rpcOptions());
  if (finalizedHeight <= lastValidBlockHeight) return { status: "pending" };
  // Read the status again after seeing expiry, so a lagging first read never marks a landed transfer as dropped.
  return (await readStatus()) ?? { status: "dropped" };
}

export const SOLANA_TRANSFER_CONFIRM_TIMEOUT_MS = CONFIRM_TIMEOUT_MS;

import { t } from "@lingui/macro";
import {
  AccountRole,
  address,
  blockhash,
  compileTransaction,
  getBase64Decoder,
  getBase64EncodedWireTransaction,
  getPublicKeyFromAddress,
  getSignatureFromTransaction,
  getTransactionDecoder,
  getTransactionEncoder,
  isSolanaError,
  SOLANA_ERROR__TRANSACTION_ERROR__ACCOUNT_NOT_FOUND,
  SOLANA_ERROR__TRANSACTION_ERROR__INVALID_ACCOUNT_FOR_FEE,
  verifySignature,
  type Instruction,
  type Signature,
  type TransactionError as SolanaTransactionError,
  type TransactionMessageBytesBase64,
} from "@solana/kit";

import { getIsSolanaNetworkEnabled } from "config/ab";
import { SOLANA_NETWORK_ID } from "config/chains";
import {
  GMSOL_STORE_ADDRESS,
  GMSOL_STORE_PROGRAM_ID,
  SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID,
  SOLANA_COMPUTE_BUDGET_PROGRAM_ID,
  SOLANA_SYSTEM_PROGRAM_ID,
  SOLANA_TOKEN_2022_PROGRAM_ID,
  SOLANA_TOKEN_PROGRAM_ID,
} from "config/gmsol/program";
import { GMSOL_GT_PENDING_BATCH_SUBMISSIONS_LOCAL_STORAGE_KEY } from "config/localStorage";
import { fetchSolanaTradingEnabled } from "domain/gmsol/fetchSolanaTradingEnabled";
import { getGmsolTransactionFailure, GmsolInsufficientSolError } from "domain/gmsol/transactions/errors";
import { GMSOL_COMPUTE_UNIT_PRICE_MICRO_LAMPORTS, GMSOL_RENT_ACCOUNT_SIZES } from "domain/gmsol/transactions/solReserve";
import { validateGmsolWalletTransaction } from "domain/gmsol/transactions/validateWalletTransaction";
import { parseError, type ErrorLike } from "lib/errors";
import { solanaActiveSession, type ActiveSolanaSession } from "lib/solana/activeSession";
import { TOKEN_ACCOUNT_SIZE } from "lib/solana/balances";
import { copySolanaBytes } from "lib/solana/bytes";
import {
  SOLANA_LAMPORTS_PER_SIGNATURE,
  SOLANA_MAX_COMPUTE_UNITS,
  SOLANA_MICRO_LAMPORTS_PER_LAMPORT,
  SOLANA_RPC_TIMEOUT_MS,
  SOLANA_TRANSACTION_SIZE_LIMIT_BYTES,
} from "lib/solana/constants";
import {
  encodeComputeUnitLimit,
  encodeComputeUnitPrice,
  SOLANA_ATA_CREATE_IDEMPOTENT_INSTRUCTION,
} from "lib/solana/instructions";
import { retryUntilSolanaSlotReached } from "lib/solana/minContextSlot";
import { fetchSolanaRentExemptMinimums, SolanaMessageFeeCache } from "lib/solana/networkCosts";
import { getSolanaRpc } from "lib/solana/rpc";
import {
  broadcastSolanaTransaction,
  getIsSolanaPreflightFailure,
  SolanaWalletPromptTimeoutError,
  waitForSolanaConfirmation,
  withSolanaWalletPromptTimeout,
} from "lib/solana/sendSignedTransaction";
import {
  fetchSolanaSignatureStatus,
  isSolanaStatusConfirmed,
  isSolanaTransactionExpired,
} from "lib/solana/transactionExpiry";
import { isSolanaInsufficientFunds, type SolanaTransactionFailure } from "lib/solana/transactionFailure";
import { Storage } from "lib/storage/Storage";
import { bigMath } from "sdk/utils/bigmath";

import type { EncodedSolanaAccount } from "../decoders/storeGtDecoder";

const PREPARE_USER_DISCRIMINATOR = Uint8Array.from([190, 173, 143, 193, 139, 80, 231, 133]);
const MIN_SIMULATED_COMPUTE_UNITS = 50_000;
const DEFAULT_FALLBACK_COMPUTE_UNITS = 300_000;

export type GmsolBatchActionKind = "claimGt" | "unstakeLp" | "claimRent";

export type GmsolPreparedAccountSpec = {
  address: string;
  kind: "tokenAccount" | "user";
  tokenProgram?: string;
};

export type GmsolProgramInstructionGroup = {
  itemId: string;
  prepKey?: string;
  prepInstructions: readonly Instruction[];
  prepAccounts: readonly GmsolPreparedAccountSpec[];
  actionInstruction: Instruction;
};

export type GmsolBatchItemResult = {
  itemId: string;
  status: "confirmed" | "failed" | "pending";
  signature?: string;
  error?: string;
};

export type GmsolProgramBatchOutcome = {
  results: GmsolBatchItemResult[];
  confirmedSignatures: string[];
  error?: Error;
};

// Stored as JSON, so the block height is a decimal string.
type PendingBatchSubmission = {
  signature: string;
  lastValidBlockHeight: string;
  itemIds: string[];
};

// A fresh Storage re-reads localStorage, so a record written by another tab or before a reload is seen.
const createPendingBatchStorage = () =>
  new Storage<Record<string, PendingBatchSubmission | undefined>>(GMSOL_GT_PENDING_BATCH_SUBMISSIONS_LOCAL_STORAGE_KEY);

function getPendingKey(owner: string, actionKind: GmsolBatchActionKind) {
  return `${SOLANA_NETWORK_ID}:${owner}:${actionKind}`;
}

function getPendingBatchSubmission(owner: string, actionKind: GmsolBatchActionKind) {
  return createPendingBatchStorage().get(getPendingKey(owner, actionKind));
}

function setPendingBatchSubmission(
  owner: string,
  actionKind: GmsolBatchActionKind,
  pending: PendingBatchSubmission | undefined
) {
  createPendingBatchStorage().set(getPendingKey(owner, actionKind), pending);
}

// Removes the record only while it still holds this signature.
function clearPendingBatchSubmission(owner: string, actionKind: GmsolBatchActionKind, signature: string) {
  if (getPendingBatchSubmission(owner, actionKind)?.signature === signature) {
    setPendingBatchSubmission(owner, actionKind, undefined);
  }
}

// One action of a kind per owner at a time in this tab; the stored record covers other tabs and reloads.
const inFlightBatchActions = new Set<string>();

/** The outcome of a submitted transaction is not known yet: never shown as failed or as success. */
export class GmsolBatchPendingError extends Error {
  constructor(public readonly signature: string) {
    super(`Solana transaction ${signature} is still pending confirmation`);
    this.name = "GmsolBatchPendingError";
  }
}

export class GmsolBatchInProgressError extends Error {
  constructor() {
    super("A Solana GT action of this kind is already in progress");
    this.name = "GmsolBatchInProgressError";
  }
}

export class GmsolBatchComputeLimitError extends Error {
  constructor(message = "Batch exceeds Solana compute limit") {
    super(message);
    this.name = "GmsolBatchComputeLimitError";
  }
}

export function isGmsolInsufficientSolError(error: unknown): error is GmsolInsufficientSolError {
  return error instanceof GmsolInsufficientSolError;
}

export type GmsolGtActionErrorKind = "pending" | "rejected" | "error";

export function classifyGmsolGtActionError(error: unknown): { kind: GmsolGtActionErrorKind; message: string } {
  if (error instanceof GmsolBatchPendingError) {
    return {
      kind: "pending",
      message: t`Transaction ${error.signature} is still pending confirmation. Check again in a moment before retrying.`,
    };
  }
  if (error instanceof GmsolBatchInProgressError) {
    return { kind: "pending", message: t`This action is already in progress.` };
  }
  if (isGmsolInsufficientSolError(error)) {
    return { kind: "error", message: t`Insufficient SOL in your wallet for gas.` };
  }
  if (error instanceof SolanaWalletPromptTimeoutError) {
    return { kind: "rejected", message: t`The wallet did not respond in time. Nothing was sent.` };
  }
  const parsed = parseError(error as ErrorLike);
  if (parsed?.isUserRejectedError) {
    return { kind: "rejected", message: t`Transaction was rejected in your wallet.` };
  }
  const message = parsed?.errorMessage || (error instanceof Error ? error.message : undefined);
  return { kind: "error", message: message || t`Transaction failed.` };
}

export function formatGmsolGtActionError(error: unknown): string {
  return classifyGmsolGtActionError(error).message;
}

export function buildCreateAtaIdempotentInstruction({
  payer,
  ata,
  owner,
  mint,
  tokenProgram = SOLANA_TOKEN_PROGRAM_ID,
}: {
  payer: string;
  ata: string;
  owner: string;
  mint: string;
  tokenProgram?: string;
}): Instruction {
  return {
    programAddress: address(SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID),
    accounts: [
      { address: address(payer), role: AccountRole.WRITABLE_SIGNER },
      { address: address(ata), role: AccountRole.WRITABLE },
      { address: address(owner), role: AccountRole.READONLY },
      { address: address(mint), role: AccountRole.READONLY },
      { address: address(SOLANA_SYSTEM_PROGRAM_ID), role: AccountRole.READONLY },
      { address: address(tokenProgram), role: AccountRole.READONLY },
    ],
    data: Uint8Array.of(SOLANA_ATA_CREATE_IDEMPOTENT_INSTRUCTION),
  };
}

export function buildGmsolPrepareUserInstruction({
  owner,
  userPda,
}: {
  owner: string;
  userPda: string;
}): Instruction {
  return {
    programAddress: address(GMSOL_STORE_PROGRAM_ID),
    accounts: [
      { address: address(owner), role: AccountRole.WRITABLE_SIGNER },
      { address: address(GMSOL_STORE_ADDRESS), role: AccountRole.READONLY },
      { address: address(userPda), role: AccountRole.WRITABLE },
      { address: address(SOLANA_SYSTEM_PROGRAM_ID), role: AccountRole.READONLY },
    ],
    data: PREPARE_USER_DISCRIMINATOR,
  };
}

function getPrepDedupeKey(ix: Instruction): string {
  if (ix.programAddress === SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID && ix.accounts?.[1]) {
    return `ata:${ix.accounts[1].address}`;
  }
  if (ix.programAddress === GMSOL_STORE_PROGRAM_ID && ix.accounts?.[2]) {
    return `user:${ix.accounts[2].address}`;
  }
  return JSON.stringify([ix.programAddress, ix.accounts ?? [], ix.data ? [...copySolanaBytes(ix.data)] : []]);
}

export function compileGmsolBatchTransaction({
  groups,
  owner,
  recentBlockhash,
  lastValidBlockHeight,
  computeUnits,
  computeUnitPriceMicroLamports = GMSOL_COMPUTE_UNIT_PRICE_MICRO_LAMPORTS,
}: {
  groups: readonly GmsolProgramInstructionGroup[];
  owner: string;
  recentBlockhash: string;
  lastValidBlockHeight: bigint;
  computeUnits: number;
  computeUnitPriceMicroLamports?: bigint;
}): Uint8Array {
  const uniquePreps = new Map<string, Instruction>();
  for (const group of groups) {
    for (const prep of group.prepInstructions) {
      const key = getPrepDedupeKey(prep);
      if (!uniquePreps.has(key)) {
        uniquePreps.set(key, prep);
      }
    }
  }

  const instructions: Instruction[] = [
    {
      programAddress: address(SOLANA_COMPUTE_BUDGET_PROGRAM_ID),
      data: encodeComputeUnitLimit(computeUnits),
    },
    {
      programAddress: address(SOLANA_COMPUTE_BUDGET_PROGRAM_ID),
      data: encodeComputeUnitPrice(computeUnitPriceMicroLamports),
    },
    ...uniquePreps.values(),
    ...groups.map((group) => group.actionInstruction),
  ];

  const tx = compileTransaction({
    version: 0,
    feePayer: { address: address(owner) },
    lifetimeConstraint: {
      blockhash: blockhash(recentBlockhash),
      lastValidBlockHeight,
    },
    instructions,
  });

  return copySolanaBytes(getTransactionEncoder().encode(tx));
}

export function packGmsolProgramInstructionBatches({
  groups,
  owner,
  recentBlockhash,
  lastValidBlockHeight,
}: {
  groups: readonly GmsolProgramInstructionGroup[];
  owner: string;
  recentBlockhash: string;
  lastValidBlockHeight: bigint;
}): GmsolProgramInstructionGroup[][] {
  const batches: GmsolProgramInstructionGroup[][] = [];
  let current: GmsolProgramInstructionGroup[] = [];

  const fits = (candidate: readonly GmsolProgramInstructionGroup[]) => {
    try {
      const bytes = compileGmsolBatchTransaction({
        groups: candidate,
        owner,
        recentBlockhash,
        lastValidBlockHeight,
        computeUnits: Number(SOLANA_MAX_COMPUTE_UNITS),
      });
      return bytes.length <= SOLANA_TRANSACTION_SIZE_LIMIT_BYTES;
    } catch (error) {
      if (error instanceof RangeError) return false;
      throw error;
    }
  };

  for (const group of groups) {
    const candidate = [...current, group];
    if (fits(candidate)) {
      current = candidate;
      continue;
    }
    if (current.length > 0) {
      batches.push(current);
    }
    if (!fits([group])) {
      throw new Error(`Solana transaction exceeds size limit for item ${group.itemId}`);
    }
    current = [group];
  }

  if (current.length > 0) {
    batches.push(current);
  }
  return batches;
}

/**
 * Computes required upfront SOL for a set of remaining batches without crediting
 * any account-close rent that only returns after execution (TRD-113 / TRD-158).
 */
export function evaluateGmsolBatchSolBudget({
  walletLamports,
  networkFees,
  prepAccounts,
  existingAccountsByAddress,
  rent,
}: {
  walletLamports: bigint;
  networkFees: readonly bigint[];
  prepAccounts: readonly GmsolPreparedAccountSpec[];
  existingAccountsByAddress: ReadonlyMap<string, EncodedSolanaAccount | null>;
  rent: { wallet: bigint; tokenAccount: bigint; user: bigint };
}) {
  const uniqueSpecs = new Map<string, GmsolPreparedAccountSpec>();
  for (const spec of prepAccounts) {
    if (!uniqueSpecs.has(spec.address)) {
      uniqueSpecs.set(spec.address, spec);
    }
  }

  let prepRentLamports = 0n;
  for (const spec of uniqueSpecs.values()) {
    const existing = existingAccountsByAddress.get(spec.address) ?? null;
    if (spec.kind === "user") {
      const isInitializedUser =
        existing !== null &&
        existing.owner === GMSOL_STORE_PROGRAM_ID &&
        existing.space === BigInt(GMSOL_RENT_ACCOUNT_SIZES.user);
      if (!isInitializedUser) {
        prepRentLamports += rent.user;
      }
      continue;
    }

    const expectedTokenProgram = spec.tokenProgram;
    const isInitializedTokenAccount =
      existing !== null &&
      (expectedTokenProgram
        ? existing.owner === expectedTokenProgram
        : existing.owner === SOLANA_TOKEN_PROGRAM_ID || existing.owner === SOLANA_TOKEN_2022_PROGRAM_ID) &&
      (existing.space ?? 0n) >= BigInt(TOKEN_ACCOUNT_SIZE);
    if (isInitializedTokenAccount) {
      continue;
    }

    if (
      existing !== null &&
      existing.owner === SOLANA_SYSTEM_PROGRAM_ID &&
      !existing.executable &&
      (existing.space ?? 0n) === 0n &&
      existing.data[0] === ""
    ) {
      const existingLamports = existing.lamports ?? 0n;
      const credit = existingLamports < rent.tokenAccount ? existingLamports : rent.tokenAccount;
      prepRentLamports += rent.tokenAccount - credit;
    } else {
      prepRentLamports += rent.tokenAccount;
    }
  }

  const totalNetworkFees = networkFees.reduce((sum, fee) => sum + fee, 0n);
  const requiredLamports = rent.wallet + totalNetworkFees + prepRentLamports;

  return {
    requiredLamports,
    walletLamports,
    totalNetworkFees,
    prepRentLamports,
    isSufficient: walletLamports >= requiredLamports,
  };
}

export function resolveSimulatedComputeLimit(simulation: {
  err: SolanaTransactionError | null;
  unitsConsumed?: bigint | number;
  logs: readonly string[] | null;
}): number {
  if (simulation.err !== null) {
    const instructionError =
      typeof simulation.err === "object" && "InstructionError" in simulation.err
        ? (simulation.err as { InstructionError: [number, unknown] }).InstructionError[1]
        : undefined;
    if (instructionError === "ComputationalBudgetExceeded") {
      throw new GmsolBatchComputeLimitError();
    }
    const detail = JSON.stringify(simulation.err, (_, value) => (typeof value === "bigint" ? value.toString() : value));
    const fallback = new Error(
      `Solana simulation failed: ${detail}${simulation.logs?.length ? `\n${simulation.logs.join("\n")}` : ""}`
    );
    throw getGmsolTransactionFailure({ error: simulation.err, logs: simulation.logs }, fallback);
  }

  const rawUnits =
    simulation.unitsConsumed !== undefined ? Number(simulation.unitsConsumed) : DEFAULT_FALLBACK_COMPUTE_UNITS;
  const paddedUnits = Math.max(MIN_SIMULATED_COMPUTE_UNITS, Math.ceil(rawUnits * 1.2));
  if (BigInt(paddedUnits) > SOLANA_MAX_COMPUTE_UNITS) {
    throw new GmsolBatchComputeLimitError("Simulated compute units exceed maximum limit with safety margin");
  }
  return paddedUnits;
}

const createRpcOptions = () => ({ abortSignal: AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS) });

const getMessageBase64 = (bytes: Uint8Array) =>
  getBase64Decoder().decode(getTransactionDecoder().decode(bytes).messageBytes) as TransactionMessageBytesBase64;

function estimateFallbackNetworkFee(computeUnits: number) {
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

/**
 * Settles the stored submission of an earlier attempt. Items of a confirmed transaction come back as
 * confirmed, so a retry never rebuilds or re-sends them. A missing status proves nothing until the
 * blockhash has expired; until then the earlier transaction is still pending.
 */
export async function reconcileGmsolBatchSubmission(
  owner: string,
  actionKind: GmsolBatchActionKind
): Promise<GmsolBatchItemResult[]> {
  const pending = getPendingBatchSubmission(owner, actionKind);
  if (!pending) return [];

  const rpc = getSolanaRpc();
  const abortSignal = AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS);
  const readStatus = () =>
    fetchSolanaSignatureStatus({
      rpc,
      signature: pending.signature as Signature,
      abortSignal,
    }).then(({ value }) => value[0]);

  const settle = (status: Awaited<ReturnType<typeof readStatus>>): GmsolBatchItemResult[] => {
    clearPendingBatchSubmission(owner, actionKind, pending.signature);
    // A transaction that landed with an error executed nothing: its items can be built again.
    if (!status || status.err !== null) return [];
    return pending.itemIds.map((itemId) => ({ itemId, status: "confirmed", signature: pending.signature }));
  };

  const status = await readStatus();
  if (status && isSolanaStatusConfirmed(status)) {
    return settle(status);
  }

  const expired = await isSolanaTransactionExpired(
    pending.signature as Signature,
    BigInt(pending.lastValidBlockHeight),
    abortSignal
  );
  if (expired) {
    const finalStatus = await readStatus();
    if (!finalStatus || isSolanaStatusConfirmed(finalStatus)) {
      return settle(finalStatus);
    }
  }

  throw new GmsolBatchPendingError(pending.signature);
}

export type GmsolBatchBuildResult = {
  groups: GmsolProgramInstructionGroup[];
  // Items the builder resolved without sending, e.g. an account that no longer exists.
  results?: GmsolBatchItemResult[];
};

/**
 * Runs one GT action for the connected wallet: settles an earlier pending submission first, builds only
 * the items it did not already confirm, then signs and sends them with the same session.
 */
export async function runGmsolProgramBatchAction({
  actionKind,
  itemIds,
  build,
  onBatchConfirmed,
}: {
  actionKind: GmsolBatchActionKind;
  itemIds: readonly string[];
  build: (params: { session: ActiveSolanaSession; itemIds: string[] }) => Promise<GmsolBatchBuildResult>;
  onBatchConfirmed?: (batchItemIds: readonly string[], signature: string) => Promise<void> | void;
}): Promise<GmsolProgramBatchOutcome> {
  if (!getIsSolanaNetworkEnabled()) {
    throw new Error(t`Solana network is disabled.`);
  }
  const session = solanaActiveSession.getSession();
  if (!session) {
    throw new Error(t`Connect a Solana wallet to continue.`);
  }
  const uniqueIds = [...new Set(itemIds)];
  if (uniqueIds.length === 0) {
    return { results: [], confirmedSignatures: [] };
  }

  const lockKey = getPendingKey(session.owner, actionKind);
  if (inFlightBatchActions.has(lockKey)) {
    throw new GmsolBatchInProgressError();
  }
  inFlightBatchActions.add(lockKey);
  try {
    const reconciled = await reconcileGmsolBatchSubmission(session.owner, actionKind);
    assertActiveSession(session);
    const reconciledSignatures = [...new Set(reconciled.map((result) => result.signature!))];
    if (reconciled.length > 0) {
      await onBatchConfirmed?.(
        reconciled.map((result) => result.itemId),
        reconciledSignatures[0]
      );
    }

    const doneIds = new Set(reconciled.map((result) => result.itemId));
    const remainingIds = uniqueIds.filter((id) => !doneIds.has(id));
    if (remainingIds.length === 0) {
      return { results: reconciled, confirmedSignatures: reconciledSignatures };
    }

    const built = await build({ session, itemIds: remainingIds });
    assertActiveSession(session);
    const builtResults = built.results ?? [];
    const alreadyDoneIds = builtResults.filter((result) => result.status === "confirmed").map((r) => r.itemId);
    if (alreadyDoneIds.length > 0) {
      // Nothing was sent for them, but the cached lists still show them: refresh.
      await onBatchConfirmed?.(alreadyDoneIds, "");
    }
    const outcome =
      built.groups.length > 0
        ? await sendGmsolProgramBatch({ session, actionKind, groups: built.groups, onBatchConfirmed })
        : { results: [], confirmedSignatures: [] };

    const failedBuild = builtResults.find((result) => result.status === "failed");
    return {
      results: [...reconciled, ...builtResults, ...outcome.results],
      confirmedSignatures: [...reconciledSignatures, ...outcome.confirmedSignatures],
      error: outcome.error ?? (failedBuild ? new Error(failedBuild.error) : undefined),
    };
  } finally {
    inFlightBatchActions.delete(lockKey);
  }
}

function assertActiveSession(session: ActiveSolanaSession) {
  if (!getIsSolanaNetworkEnabled() || !solanaActiveSession.getIsCurrent(session)) {
    throw new Error(t`Connected Solana wallet or network changed.`);
  }
}

/** Sends prepared groups for the session they were built with; a changed wallet stops before signing. */
export async function sendGmsolProgramBatch({
  session,
  actionKind,
  groups,
  onBatchConfirmed,
}: {
  session: ActiveSolanaSession;
  actionKind: GmsolBatchActionKind;
  groups: readonly GmsolProgramInstructionGroup[];
  onBatchConfirmed?: (batchItemIds: readonly string[], signature: string) => Promise<void> | void;
}): Promise<GmsolProgramBatchOutcome> {
  assertActiveSession(session);
  const signTransaction = solanaActiveSession.getSigner();
  if (!signTransaction) {
    throw new Error(t`Connect a Solana wallet to continue.`);
  }
  const owner = session.owner;

  if (!(await fetchSolanaTradingEnabled())) {
    throw new Error(t`Solana actions are currently disabled.`);
  }
  assertActiveSession(session);

  if (groups.length === 0) {
    return { results: [], confirmedSignatures: [] };
  }

  const rpc = getSolanaRpc();
  const initialLifetime = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send(createRpcOptions());
  assertActiveSession(session);

  const initialBatches = packGmsolProgramInstructionBatches({
    groups,
    owner,
    recentBlockhash: initialLifetime.value.blockhash,
    lastValidBlockHeight: initialLifetime.value.lastValidBlockHeight,
  });

  const queue: GmsolProgramInstructionGroup[][] = [...initialBatches];
  const resultsById = new Map<string, GmsolBatchItemResult>(
    groups.map((group) => [group.itemId, { itemId: group.itemId, status: "pending" }])
  );
  const confirmedSignatures: string[] = [];
  const messageFees = new SolanaMessageFeeCache();
  let lastConfirmedSlot: bigint | undefined;

  while (queue.length > 0) {
    const batch = queue.shift()!;
    let currentSignature: string | undefined;

    try {
      assertActiveSession(session);

      const { context: lifetimeCtx, value: lifetime } = await retryUntilSolanaSlotReached(() =>
        rpc
          .getLatestBlockhash({ commitment: "confirmed", minContextSlot: lastConfirmedSlot })
          .send(createRpcOptions())
      );
      assertActiveSession(session);

      const minContextSlot =
        lastConfirmedSlot !== undefined && lastConfirmedSlot > lifetimeCtx.slot ? lastConfirmedSlot : lifetimeCtx.slot;

      const remainingBatches = [batch, ...queue];
      const maxCuCompiledBatches = remainingBatches.map((item) =>
        compileGmsolBatchTransaction({
          groups: item,
          owner,
          recentBlockhash: lifetime.blockhash,
          lastValidBlockHeight: lifetime.lastValidBlockHeight,
          computeUnits: Number(SOLANA_MAX_COMPUTE_UNITS),
        })
      );

      const allRemainingPrepSpecs = remainingBatches.flatMap((item) => item.flatMap((group) => group.prepAccounts));
      const uniquePrepAddresses = [...new Set(allRemainingPrepSpecs.map((spec) => spec.address))];
      const accountsToQuery = [address(owner), ...uniquePrepAddresses.map(address)];

      const [accountResponse, rent, feeEstimates] = await Promise.all([
        retryUntilSolanaSlotReached(() =>
          rpc
            .getMultipleAccounts(accountsToQuery, {
              encoding: "base64",
              commitment: "confirmed",
              minContextSlot,
            })
            .send(createRpcOptions())
        ),
        fetchSolanaRentExemptMinimums({
          wallet: GMSOL_RENT_ACCOUNT_SIZES.wallet,
          tokenAccount: GMSOL_RENT_ACCOUNT_SIZES.tokenAccount,
          user: GMSOL_RENT_ACCOUNT_SIZES.user,
        }),
        Promise.all(
          maxCuCompiledBatches.map((compiled) => messageFees.fetch(getMessageBase64(compiled), minContextSlot))
        ),
      ]);
      assertActiveSession(session);

      const ownerAccount = accountResponse.value[0];
      const walletLamports = ownerAccount?.lamports ?? 0n;
      const existingAccountsByAddress = new Map<string, EncodedSolanaAccount | null>();
      uniquePrepAddresses.forEach((prepAddr, idx) => {
        existingAccountsByAddress.set(prepAddr, accountResponse.value[idx + 1] ?? null);
      });

      const resolvedFees = feeEstimates.map(
        (fee) => fee ?? estimateFallbackNetworkFee(Number(SOLANA_MAX_COMPUTE_UNITS))
      );

      const preSimBudget = evaluateGmsolBatchSolBudget({
        walletLamports,
        networkFees: resolvedFees,
        prepAccounts: allRemainingPrepSpecs,
        existingAccountsByAddress,
        rent,
      });
      if (!preSimBudget.isSufficient) {
        throw new GmsolInsufficientSolError({
          budget: {
            simulatedWalletBalance: preSimBudget.walletLamports,
            requiredReserve: preSimBudget.requiredLamports,
          },
        });
      }

      const simTargetTx = getTransactionDecoder().decode(maxCuCompiledBatches[0]);
      const simulation = await retryUntilSolanaSlotReached(() =>
        rpc
          .simulateTransaction(getBase64EncodedWireTransaction(simTargetTx), {
            encoding: "base64",
            commitment: "confirmed",
            minContextSlot,
            sigVerify: false,
            replaceRecentBlockhash: false,
            accounts: { addresses: [address(owner)], encoding: "base64" },
          })
          .send(createRpcOptions())
      );
      assertActiveSession(session);

      const simErr = simulation.value.err;
      if (
        (simErr === "AccountNotFound" ||
          simErr === "InvalidAccountForFee" ||
          isSolanaError(simErr, SOLANA_ERROR__TRANSACTION_ERROR__ACCOUNT_NOT_FOUND) ||
          isSolanaError(simErr, SOLANA_ERROR__TRANSACTION_ERROR__INVALID_ACCOUNT_FOR_FEE)) &&
        walletLamports === 0n
      ) {
        throw new GmsolInsufficientSolError({
          transactionFailure: { error: simErr, logs: simulation.value.logs },
        });
      }

      let sizedUnits: number;
      try {
        sizedUnits = resolveSimulatedComputeLimit({
          err: simulation.value.err,
          unitsConsumed: simulation.value.unitsConsumed,
          logs: simulation.value.logs,
        });
      } catch (simError) {
        if (simError instanceof GmsolBatchComputeLimitError && batch.length > 1) {
          const midpoint = Math.ceil(batch.length / 2);
          queue.unshift(batch.slice(0, midpoint), batch.slice(midpoint));
          continue;
        }
        throw simError;
      }

      // Check post-simulation wallet balance for any remaining later batches in the queue.
      const postWallet = simulation.value.accounts?.[0];
      if (postWallet && queue.length > 0) {
        const preparedInCurrent = new Set(batch.flatMap((group) => group.prepAccounts.map((spec) => spec.address)));
        const laterPrepSpecs = queue
          .flatMap((item) => item.flatMap((group) => group.prepAccounts))
          .filter((spec) => !preparedInCurrent.has(spec.address));
        const laterBudget = evaluateGmsolBatchSolBudget({
          walletLamports: postWallet.lamports,
          networkFees: resolvedFees.slice(1),
          prepAccounts: laterPrepSpecs,
          existingAccountsByAddress,
          rent,
        });
        if (!laterBudget.isSufficient) {
          throw new GmsolInsufficientSolError({
            budget: {
              simulatedWalletBalance: laterBudget.walletLamports,
              requiredReserve: laterBudget.requiredLamports,
            },
          });
        }
      }

      const finalBytes = compileGmsolBatchTransaction({
        groups: batch,
        owner,
        recentBlockhash: lifetime.blockhash,
        lastValidBlockHeight: lifetime.lastValidBlockHeight,
        computeUnits: sizedUnits,
      });

      if (!(await fetchSolanaTradingEnabled())) {
        throw new Error(t`Solana actions are currently disabled.`);
      }
      assertActiveSession(session);

      const signedBytes = await withSolanaWalletPromptTimeout(signTransaction(finalBytes.slice()));
      assertActiveSession(session);

      const { transaction: signedTx } = validateGmsolWalletTransaction({
        originalBytes: finalBytes,
        signedBytes,
        plan: {
          owner,
          lookupTables: {},
          recentBlockhash: lifetime.blockhash,
          lastValidBlockHeight: lifetime.lastValidBlockHeight,
        },
      });

      const ownerSigBytes = signedTx.signatures[address(owner)];
      const isValidSig =
        Boolean(ownerSigBytes) &&
        (await verifySignature(await getPublicKeyFromAddress(address(owner)), ownerSigBytes!, signedTx.messageBytes));
      if (!isValidSig) {
        throw new Error(t`Invalid wallet signature.`);
      }

      const currentBlockHeight = await retryUntilSolanaSlotReached(() =>
        rpc.getBlockHeight({ commitment: "confirmed", minContextSlot }).send(createRpcOptions())
      );
      if (currentBlockHeight > lifetime.lastValidBlockHeight) {
        throw new Error(t`Transaction expired before sending. Please try again.`);
      }

      const signature = getSignatureFromTransaction(signedTx);
      currentSignature = signature;
      const wire = getBase64EncodedWireTransaction(signedTx);
      const batchItemIds = batch.map((group) => group.itemId);

      setPendingBatchSubmission(owner, actionKind, {
        signature,
        lastValidBlockHeight: lifetime.lastValidBlockHeight.toString(),
        itemIds: batchItemIds,
      });

      try {
        await broadcastSolanaTransaction({
          rpc,
          wire,
          minContextSlot,
          abortSignal: AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS),
        });
      } catch (broadcastError) {
        if (getIsSolanaPreflightFailure(broadcastError)) {
          clearPendingBatchSubmission(owner, actionKind, signature);
          const preflightLogs = extractPreflightLogs(broadcastError);
          if (isSolanaInsufficientFunds({ error: broadcastError, logs: preflightLogs })) {
            throw new GmsolInsufficientSolError({
              transactionFailure: { error: broadcastError, logs: preflightLogs },
            });
          }
        }
        throw broadcastError;
      }

      const confirmation = await waitForSolanaConfirmation({
        rpc,
        wire,
        signature,
        lastValidBlockHeight: lifetime.lastValidBlockHeight,
        shouldResend: () => getIsSolanaNetworkEnabled() && solanaActiveSession.getIsCurrent(session),
        fetchTradingEnabled: fetchSolanaTradingEnabled,
      });

      if (confirmation.status === "confirmed") {
        clearPendingBatchSubmission(owner, actionKind, signature);
        lastConfirmedSlot = confirmation.slot;
        confirmedSignatures.push(signature);
        for (const itemId of batchItemIds) {
          resultsById.set(itemId, { itemId, status: "confirmed", signature });
        }
        await onBatchConfirmed?.(batchItemIds, signature);
        continue;
      }

      if (confirmation.status === "failed") {
        clearPendingBatchSubmission(owner, actionKind, signature);
        const failure: SolanaTransactionFailure = {
          error: confirmation.error,
          logs: confirmation.logs,
        };
        throw getGmsolTransactionFailure(failure, new Error(`Transaction failed: ${JSON.stringify(confirmation.error)}`));
      }

      if (confirmation.status === "expired") {
        clearPendingBatchSubmission(owner, actionKind, signature);
        throw new Error(t`The transaction expired before it landed. Nothing was executed.`);
      }

      // Timed out: keep the stored record so a retry settles this signature before building anything.
      throw new GmsolBatchPendingError(signature);
    } catch (rawError) {
      const normalizedError =
        rawError instanceof Error ? rawError : new Error(formatGmsolGtActionError(rawError));
      const message = formatGmsolGtActionError(normalizedError);
      const isPendingTimeout =
        currentSignature !== undefined &&
        getPendingBatchSubmission(owner, actionKind)?.signature === currentSignature;

      for (const group of batch) {
        resultsById.set(group.itemId, {
          itemId: group.itemId,
          status: isPendingTimeout ? "pending" : "failed",
          signature: currentSignature,
          error: message,
        });
      }
      // Later batches were never signed: they stay out of the results as "not sent", not "failed".
      for (const skippedBatch of queue) {
        for (const group of skippedBatch) {
          resultsById.delete(group.itemId);
        }
      }

      return {
        results: [...resultsById.values()],
        confirmedSignatures,
        error: normalizedError,
      };
    }
  }

  return {
    results: [...resultsById.values()],
    confirmedSignatures,
  };
}

function extractPreflightLogs(error: unknown): readonly string[] | null {
  if (typeof error !== "object" || error === null) return null;
  const context = "context" in error ? (error as { context?: unknown }).context : undefined;
  if (typeof context === "object" && context !== null && "logs" in context && Array.isArray(context.logs)) {
    return context.logs.filter((line): line is string => typeof line === "string");
  }
  return null;
}

export function clearPendingGmsolBatchSubmissionsForTests() {
  localStorage.removeItem(GMSOL_GT_PENDING_BATCH_SUBMISSIONS_LOCAL_STORAGE_KEY);
  inFlightBatchActions.clear();
}

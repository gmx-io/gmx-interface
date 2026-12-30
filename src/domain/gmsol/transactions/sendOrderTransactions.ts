import {
  address,
  getBase64Decoder,
  getBase64EncodedWireTransaction,
  getCompiledTransactionMessageEncoder,
  getPublicKeyFromAddress,
  getSignatureFromTransaction,
  getTransactionDecoder,
  getTransactionEncoder,
  isSolanaError,
  SOLANA_ERROR__TRANSACTION_ERROR__ACCOUNT_NOT_FOUND,
  SOLANA_ERROR__TRANSACTION_ERROR__INVALID_ACCOUNT_FOR_FEE,
  verifySignature,
  type Base64EncodedWireTransaction,
  type Signature,
  type TransactionError as SolanaTransactionError,
  type TransactionMessageBytes,
  type TransactionMessageBytesBase64,
} from "@solana/kit";

import { getIsSolanaNetworkEnabled } from "config/ab";
import { GMSOL_LOOKUP_TABLE_ADDRESSES } from "config/gmsol/lookupTables";
import { SOLANA_SYSTEM_PROGRAM_ID } from "config/gmsol/program";
import { GMSOL_NATIVE_TOKEN, GMSOL_TOKENS } from "config/gmsol/tokens";
import { fetchSolanaTradingEnabled } from "domain/gmsol/fetchSolanaTradingEnabled";
import type { OrderErrorContext } from "lib/errors";
import { getIsLocalStoragePersistent } from "lib/localStorage/pinLocalStorage";
import { solanaActiveSession } from "lib/solana/activeSession";
import { fetchSolanaBalances } from "lib/solana/balances";
import { copySolanaBytes, isSameSolanaBytes } from "lib/solana/bytes";
import { SOLANA_RPC_TIMEOUT_MS } from "lib/solana/constants";
import { getIsSolanaSlotNotReached, retryUntilSolanaSlotReached } from "lib/solana/minContextSlot";
import { fetchSolanaRentExemptMinimums, SolanaMessageFeeCache } from "lib/solana/networkCosts";
import { getSolanaRpc, type SolanaRpc } from "lib/solana/rpc";
import {
  broadcastSolanaTransaction,
  getIsSolanaAlreadyProcessed,
  getIsSolanaPreflightFailure,
  waitForSolanaConfirmation,
  withSolanaWalletPromptTimeout,
  type SolanaConfirmation,
} from "lib/solana/sendSignedTransaction";
import type { SolanaTransactionFailure } from "lib/solana/transactionFailure";
import { bigMath } from "sdk/utils/bigmath";

import { getGmsolRemainingSolCosts } from "./accountPreparationCosts";
import { buildGmsolOrderTransactions } from "./buildOrderTransactions";
import { decodeGmsolStoreInstruction } from "./decodeInstruction";
import {
  GmsolInsufficientSolError,
  GmsolPendingSubmissionError,
  GmsolSignatureExpiredError,
  GmsolSubmissionExpiredError,
  GmsolTransactionError,
  hasOnlyPreparationConfirmed,
  getGmsolTransactionFailure,
} from "./errors";
import { fetchGmsolLookupTables } from "./lookupTables";
import { isGmsolMarketKind } from "./orderKinds";
import {
  clearPendingGmsolSubmission,
  getPendingGmsolSubmission,
  setPendingGmsolSubmission,
  withGmsolActiveBatch,
  type GmsolSubmissionOrigin,
  type GmsolSubmissionTarget,
  type PendingGmsolBatchRemainder,
  type PendingGmsolConfirmedOrder,
  type PendingGmsolNextBatchStep,
} from "./pendingSubmission";
import { GMSOL_RENT_ACCOUNT_SIZES, getGmsolSolReserve } from "./solReserve";
import type { GmsolLookupTableAddresses, GmsolOrderAction, GmsolTransactionPlan } from "./types";
import {
  decodeGmsolTransaction,
  getGmsolGroupLifetime,
  requireGmsol,
  validateGmsolTransactionPlan,
} from "./validateTransaction";
import { validateGmsolWalletTransaction } from "./validateWalletTransaction";

const createRpcRequestOptions = () => ({ abortSignal: AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS) });
const WRAPPED_SOL_TOKENS = GMSOL_TOKENS.filter((token) => token.address === GMSOL_NATIVE_TOKEN.wrappedAddress);

async function fetchWrappedSolBalance(owner: string) {
  const balance = (await fetchSolanaBalances({ owner, tokens: WRAPPED_SOL_TOKENS }))[GMSOL_NATIVE_TOKEN.wrappedAddress];
  requireGmsol(balance !== undefined, "Missing wallet WSOL balance");
  return balance;
}

async function assertWrappedSolUnchanged(plan: GmsolTransactionPlan) {
  requireGmsol(
    (await fetchWrappedSolBalance(plan.owner)) === plan.wrappedSolBalance,
    "Wallet WSOL balance changed; rebuild the order before wrapping SOL"
  );
}

export async function prepareGmsolOrderTransactions({ owner, action }: { owner: string; action: GmsolOrderAction }) {
  requireGmsol(getIsSolanaNetworkEnabled(), "Solana network is disabled");
  const intent = structuredClone(action);
  const reusesWrappedSol =
    intent.type === "create" &&
    intent.atomic &&
    intent.orders.some(
      (order) =>
        order.payWithNativeSol &&
        (order.kind === "MarketIncrease" || order.kind === "LimitIncrease") &&
        order.collateralDeltaAmount > 0n
    );
  const [lookupTables, { context, value: lifetime }, wrappedSolBalance] = await Promise.all([
    fetchGmsolLookupTables(),
    getSolanaRpc().getLatestBlockhash({ commitment: "confirmed" }).send(createRpcRequestOptions()),
    reusesWrappedSol ? fetchWrappedSolBalance(owner) : undefined,
  ]);
  const plan = await buildGmsolOrderTransactions({
    owner,
    action: intent,
    recentBlockhash: lifetime.blockhash,
    lastValidBlockHeight: lifetime.lastValidBlockHeight,
    lookupTables,
    wrappedSolBalance,
  });
  return { ...plan, blockhashSlot: context.slot };
}

const getTransactionMessageBase64 = (bytes: Uint8Array) =>
  getBase64Decoder().decode(getTransactionDecoder().decode(bytes).messageBytes) as TransactionMessageBytesBase64;

// The runtime refuses a fee or rent the wallet cannot pay, and the System program logs a transfer it cannot fund.
function requireGmsolSimulationSuccess({ err, logs }: { err: SolanaTransactionError | null; logs: string[] | null }) {
  if (err === null) return;
  const diagnostic = JSON.stringify(err, (_, value) => (typeof value === "bigint" ? value.toString() : value));
  throw getGmsolTransactionFailure({ error: err, logs }, new Error(`Solana simulation failed: ${diagnostic}`));
}

/** Missing/invalid payers are SOL failures only with a fee and fresh evidence of an unfunded wallet. */
async function throwIfGmsolPayerHasNoSol({
  failure,
  rpc,
  owner,
  minContextSlot,
  message,
  messageFees,
}: {
  failure: SolanaTransactionFailure;
  rpc: SolanaRpc;
  owner: string;
  minContextSlot: bigint;
  message: TransactionMessageBytesBase64;
  messageFees: SolanaMessageFeeCache;
}) {
  const { error } = failure;
  if (
    error !== "AccountNotFound" &&
    error !== "InvalidAccountForFee" &&
    !isSolanaError(error, SOLANA_ERROR__TRANSACTION_ERROR__ACCOUNT_NOT_FOUND) &&
    !isSolanaError(error, SOLANA_ERROR__TRANSACTION_ERROR__INVALID_ACCOUNT_FOR_FEE)
  )
    return;
  let unfundedPayer = false;
  try {
    const fee = await messageFees.fetch(message, minContextSlot);
    if (fee === null || fee === 0n) return;
    const { value } = await retryUntilSolanaSlotReached(() =>
      rpc
        .getMultipleAccounts([address(owner)], {
          encoding: "base64",
          commitment: "confirmed",
          minContextSlot,
        })
        .send(createRpcRequestOptions())
    );
    const payer = value[0];
    unfundedPayer =
      value.length === 1 &&
      (payer === null ||
        (payer?.owner === SOLANA_SYSTEM_PROGRAM_ID &&
          payer.executable === false &&
          payer.space === 0n &&
          payer.data[0] === "" &&
          payer.lamports === 0n));
  } catch {
    // Diagnostic reads cannot replace the original failure when the payer cannot be verified.
  }
  if (unfundedPayer) throw new GmsolInsufficientSolError({ transactionFailure: failure });
}

/** Real RPC simulation, including the wallet's post-creation SOL balance; never prompts a wallet. */
async function checkGmsolTransactionBeforeSignature({
  plan,
  bytes,
  signedBatch,
  messageFees,
}: {
  plan: GmsolTransactionPlan;
  bytes: Uint8Array;
  /** What the wallet signed for every transaction of the plan; its fees can differ from the plan's. */
  signedBatch?: Uint8Array[];
  messageFees: SolanaMessageFeeCache;
}) {
  requireGmsol(getIsSolanaNetworkEnabled(), "Solana network is disabled");
  const transactions = plan.groups.flatMap((group, groupIndex) =>
    group.map((candidate) => ({ candidate, groupIndex }))
  );
  const index = transactions.findIndex(({ candidate }) => isSameSolanaBytes(candidate, bytes));
  requireGmsol(index >= 0, "Transaction is not part of the validated plan");
  const { transactionCosts } = await validateGmsolTransactionPlan(plan);
  const { wrapLamports } = transactionCosts[index];
  const [current, ...later] = (signedBatch ?? transactions.map(({ candidate }) => candidate)).slice(index);
  const { lastValidBlockHeight, blockhashSlot } = getGmsolGroupLifetime(plan, transactions[index].groupIndex);
  // A read can reach a node behind this blockhash or the plan's last confirmation, so it requires the later slot.
  const minContextSlot =
    blockhashSlot === undefined || (plan.confirmedSlot !== undefined && plan.confirmedSlot > blockhashSlot)
      ? plan.confirmedSlot
      : blockhashSlot;
  const rpc = getSolanaRpc();
  const transaction = getTransactionDecoder().decode(current);
  const [fees, rent, simulation, blockHeight] = await Promise.all([
    Promise.all(
      [current, ...later].map((item) => messageFees.fetch(getTransactionMessageBase64(item), minContextSlot))
    ),
    fetchSolanaRentExemptMinimums(GMSOL_RENT_ACCOUNT_SIZES),
    retryUntilSolanaSlotReached(() =>
      rpc
        .simulateTransaction(getBase64EncodedWireTransaction(transaction), {
          encoding: "base64",
          commitment: "confirmed",
          minContextSlot,
          sigVerify: false,
          replaceRecentBlockhash: false,
          accounts: { addresses: [address(plan.owner)], encoding: "base64" },
        })
        .send(createRpcRequestOptions())
    ),
    retryUntilSolanaSlotReached(() =>
      rpc.getBlockHeight({ commitment: "confirmed", minContextSlot }).send(createRpcRequestOptions())
    ),
    wrapLamports > 0n && plan.wrappedSolBalance !== undefined ? assertWrappedSolUnchanged(plan) : undefined,
  ]);
  requireGmsol(blockHeight <= lastValidBlockHeight, "Transaction blockhash has expired; rebuild before signing");
  requireGmsol(
    fees.every((fee): fee is bigint => fee !== null),
    "Cannot estimate network fees for this blockhash"
  );
  const simulatedSlot = bigMath.max(simulation.context.slot, minContextSlot ?? 0n);
  await throwIfGmsolPayerHasNoSol({
    failure: { error: simulation.value.err, logs: simulation.value.logs },
    rpc,
    owner: plan.owner,
    minContextSlot: simulatedSlot,
    message: getTransactionMessageBase64(current),
    messageFees,
  });
  // The simulated balance is after this transaction's fee, rent and transfers; later ones can only be estimated.
  requireGmsolSimulationSuccess(simulation.value);
  const postWallet = simulation.value.accounts?.[0];
  requireGmsol(postWallet, "Simulation did not return the wallet balance");
  const remaining = await getGmsolRemainingSolCosts({
    costs: transactionCosts,
    currentIndex: index,
    minContextSlot: simulatedSlot,
    rent,
  });
  const reserve =
    getGmsolSolReserve(
      remaining.costs.map((cost, offset) => ({
        ...cost,
        networkFee: fees[offset + 1],
      })),
      rent
    ) - remaining.rentCredit;
  if (postWallet.lamports < reserve) {
    throw new GmsolInsufficientSolError({
      budget: { simulatedWalletBalance: postWallet.lamports, requiredReserve: reserve },
    });
  }
  return { minContextSlot: simulatedSlot, wrapLamports };
}

// Only the blockhash changes, so order nonces, accounts and amounts stay exactly as validated and signed for.
async function refreshGmsolGroupLifetimes(plan: GmsolTransactionPlan, fromGroup: number) {
  const { context, value } = await retryUntilSolanaSlotReached(() =>
    getSolanaRpc()
      .getLatestBlockhash({ commitment: "confirmed", minContextSlot: plan.confirmedSlot })
      .send(createRpcRequestOptions())
  );
  const lifetime = {
    recentBlockhash: value.blockhash,
    lastValidBlockHeight: value.lastValidBlockHeight,
    blockhashSlot: context.slot,
  };
  for (let groupIndex = fromGroup; groupIndex < plan.groups.length; groupIndex++) {
    const current = { ...plan, ...getGmsolGroupLifetime(plan, groupIndex) };
    plan.groups[groupIndex] = plan.groups[groupIndex].map((bytes) => {
      const { tx, compiled } = decodeGmsolTransaction(bytes, current);
      const messageBytes = getCompiledTransactionMessageEncoder().encode({
        ...compiled,
        lifetimeToken: lifetime.recentBlockhash,
      }) as TransactionMessageBytes;
      const refreshed = copySolanaBytes(getTransactionEncoder().encode({ ...tx, messageBytes }));
      const restored = getCompiledTransactionMessageEncoder().encode({
        ...decodeGmsolTransaction(refreshed, { ...plan, ...lifetime }).compiled,
        lifetimeToken: compiled.lifetimeToken,
      });
      requireGmsol(
        refreshed.length === bytes.length && isSameSolanaBytes(restored, tx.messageBytes),
        "Refreshing the blockhash changed the transaction"
      );
      return refreshed;
    });
    plan.groupLifetimes = { ...plan.groupLifetimes, [groupIndex]: lifetime };
  }
}

async function prepareGmsolPlanTransaction({
  plan,
  messageFees,
  groupIndex,
  index,
  getWalletAddress,
  progress,
  transaction,
  onProgress,
}: Pick<GmsolSendParams, "onProgress"> & {
  plan: GmsolTransactionPlan;
  messageFees: SolanaMessageFeeCache;
  groupIndex: number;
  index: number;
  progress: GmsolSendProgress;
  transaction: GmsolTransactionProgress["transaction"];
  getWalletAddress: () => string | undefined;
}) {
  const bytes = plan.groups[groupIndex][index];
  const groupPlan = { ...plan, ...getGmsolGroupLifetime(plan, groupIndex) };
  requireGmsol(getWalletAddress() === plan.owner, "Connected Solana wallet changed");
  const { wrapLamports, minContextSlot } = await checkGmsolTransactionBeforeSignature({ plan, bytes, messageFees });
  onProgress?.({ type: "simulated", transaction });
  requireGmsol(await fetchSolanaTradingEnabled(), "Solana trading is disabled");
  requireGmsol(
    getIsSolanaNetworkEnabled() && getWalletAddress() === plan.owner,
    "Solana session changed before signing"
  );
  progress.errorContext = "sending";
  onProgress?.({ type: "sending", transaction });
  return { bytes, groupPlan, wrapLamports, minContextSlot };
}

async function prepareDeferredGmsolPlanTransaction({
  plan,
  groupIndex,
  index,
  getWalletAddress,
  progress,
  transaction,
  onProgress,
}: Pick<GmsolSendParams, "onProgress"> & {
  plan: GmsolTransactionPlan;
  groupIndex: number;
  index: number;
  progress: GmsolSendProgress;
  transaction: GmsolTransactionProgress["transaction"];
  getWalletAddress: () => string | undefined;
}): Promise<PreparedGmsolPlanTransaction> {
  const bytes = plan.groups[groupIndex][index];
  const groupPlan = { ...plan, ...getGmsolGroupLifetime(plan, groupIndex) };
  requireGmsol(getWalletAddress() === plan.owner, "Connected Solana wallet changed");
  const { transactionCosts } = await validateGmsolTransactionPlan(plan);
  const flatIndex = plan.groups.slice(0, groupIndex).reduce((sum, group) => sum + group.length, 0) + index;
  const { wrapLamports } = transactionCosts[flatIndex];
  const minContextSlot =
    (groupPlan.blockhashSlot === undefined ||
    (plan.confirmedSlot !== undefined && plan.confirmedSlot > groupPlan.blockhashSlot)
      ? plan.confirmedSlot
      : groupPlan.blockhashSlot) ?? 0n;
  onProgress?.({ type: "simulated", transaction });
  requireGmsol(await fetchSolanaTradingEnabled(), "Solana trading is disabled");
  requireGmsol(
    getIsSolanaNetworkEnabled() && getWalletAddress() === plan.owner,
    "Solana session changed before signing"
  );
  progress.errorContext = "sending";
  onProgress?.({ type: "sending", transaction });
  return { bytes, groupPlan, wrapLamports, minContextSlot };
}

type PreparedGmsolPlanTransaction = Awaited<ReturnType<typeof prepareGmsolPlanTransaction>>;

async function verifyGmsolSignedTransaction({
  prepared,
  signedBytes,
}: {
  prepared: PreparedGmsolPlanTransaction;
  signedBytes: Uint8Array;
}) {
  const { bytes, groupPlan, wrapLamports, minContextSlot } = prepared;
  const { transaction: signed, isChangedByWallet } = validateGmsolWalletTransaction({
    originalBytes: bytes,
    signedBytes,
    plan: groupPlan,
  });
  const signature = signed.signatures[address(groupPlan.owner)];
  requireGmsol(
    signature &&
      (await verifySignature(await getPublicKeyFromAddress(address(groupPlan.owner)), signature, signed.messageBytes)),
    "Invalid wallet signature"
  );
  const options = createRpcRequestOptions();
  const blockHeight = await retryUntilSolanaSlotReached(
    () => getSolanaRpc().getBlockHeight({ commitment: "confirmed", minContextSlot }).send(options),
    options.abortSignal
  );
  if (blockHeight > groupPlan.lastValidBlockHeight) throw new GmsolSignatureExpiredError();
  return { bytes, groupPlan, wrapLamports, minContextSlot, signed, isChangedByWallet };
}

type VerifiedGmsolPlanTransaction = Awaited<ReturnType<typeof verifyGmsolSignedTransaction>>;

async function signGmsolPlanTransaction({
  signTransaction,
  ...params
}: Parameters<typeof prepareGmsolPlanTransaction>[0] & {
  signTransaction: (bytes: Uint8Array) => Promise<Uint8Array>;
}) {
  const prepared = await prepareGmsolPlanTransaction(params);
  const signedBytes = await withSolanaWalletPromptTimeout(signTransaction(prepared.bytes.slice()));
  return verifyGmsolSignedTransaction({ prepared, signedBytes });
}

export type GmsolOrderTrackingRequest = {
  signature: string;
  slot: bigint;
  owner: string;
  orderAddresses: readonly string[];
};

export type GmsolTransactionProgress = { transaction: { index: number; count: number } } & (
  | { type: "simulated" }
  | { type: "sending" }
  | { type: "sent"; signature: string }
  | { type: "confirmed"; signature: string; slot: bigint; trackingRequest: GmsolOrderTrackingRequest | undefined }
);

export type GmsolSendResult = {
  signatures: string[];
  slot: bigint;
  refreshErrors: unknown[];
  trackingRequests: GmsolOrderTrackingRequest[];
  batchContinued?: true | "unknown";
  batchRemainder?: PendingGmsolBatchRemainder;
};

type GmsolSendProgress = {
  errorContext: OrderErrorContext;
  signatures: string[];
  confirmedSignatures: string[];
  preparedSignatures: string[];
  failedSignature: string | undefined;
  refreshErrors: unknown[];
  trackingRequests: GmsolOrderTrackingRequest[];
  slot: bigint;
  wrappedLamports: bigint;
  pendingSignature: string | undefined;
};

type GmsolSendParams = {
  plan: GmsolTransactionPlan;
  origin: GmsolSubmissionOrigin | undefined;
  target?: GmsolSubmissionTarget;
  onProgress?: (progress: GmsolTransactionProgress) => void;
  getWalletAddress: () => string | undefined;
  signTransaction: (bytes: Uint8Array) => Promise<Uint8Array>;
  signAllTransactions?: (transactions: Uint8Array[]) => Promise<Uint8Array[]>;
  onConfirmed: (result: { signature: string; slot: bigint; owner: string }) => Promise<void>;
};

function getProgressObserver(onProgress: GmsolSendParams["onProgress"], refreshErrors: unknown[]) {
  if (!onProgress) return undefined;
  return (event: GmsolTransactionProgress) => {
    try {
      onProgress(event);
    } catch (error) {
      refreshErrors.push(error);
    }
  };
}

const SIGNATURE_NOT_RETAINED_ERROR = "Unable to retain the transaction signature before sending";

/** Checked before the wallet prompt, so nobody signs what can't be sent, and again when the signature is recorded */
function requireRecordableGmsolSubmission(owner: string, progress: GmsolSendProgress) {
  const pending = getPendingGmsolSubmission(owner);
  if (pending && !progress.confirmedSignatures.includes(pending.signature)) {
    progress.pendingSignature = pending.signature;
    progress.errorContext = "pending";
    throw new GmsolPendingSubmissionError({ pendingSignature: pending.signature });
  }
  requireGmsol(getIsLocalStoragePersistent(), SIGNATURE_NOT_RETAINED_ERROR);
}

function requireMatchingLookupTables(plan: GmsolTransactionPlan, liveTables: GmsolLookupTableAddresses) {
  requireGmsol(
    GMSOL_LOOKUP_TABLE_ADDRESSES.every((key) => plan.lookupTables[key]),
    "Configured lookup table contents are missing"
  );
  for (const [key, addresses] of Object.entries(plan.lookupTables)) {
    requireGmsol(
      liveTables[key]?.length === addresses.length &&
        addresses.every((value, index) => liveTables[key][index] === value),
      "Lookup table contents changed; rebuild the transaction"
    );
  }
}

function recordGmsolSubmission({
  plan,
  origin,
  positionKey,
  orderKey,
  batchRemainder,
  progress,
  expectedSignature,
  attempt: { bytes, groupPlan, wrapLamports },
}: GmsolSubmissionTarget & {
  plan: GmsolTransactionPlan;
  origin: GmsolSubmissionOrigin | undefined;
  batchRemainder?: PendingGmsolBatchRemainder;
  progress: GmsolSendProgress;
  expectedSignature: Signature;
  attempt: { bytes: Uint8Array; groupPlan: GmsolTransactionPlan; wrapLamports: bigint };
}) {
  requireRecordableGmsolSubmission(plan.owner, progress);
  const { message } = decodeGmsolTransaction(bytes, groupPlan);
  const orderAddresses: string[] = [];
  for (const instruction of message.instructions) {
    const decoded = decodeGmsolStoreInstruction(instruction, {
      allowExtraAccounts: plan.action.type === "swap" || plan.action.type === "create",
    });
    if (decoded?.name === "create_order_v2") orderAddresses.push(decoded.accounts.order);
  }
  const operation = plan.action.type === "create" && !orderAddresses.length ? "prepare" : plan.action.type;
  setPendingGmsolSubmission(plan.owner, {
    signature: expectedSignature,
    orderAddresses,
    trackExecution:
      (plan.action.type === "create" && plan.action.orders.some((order) => isGmsolMarketKind(order.kind))) ||
      (plan.action.type === "swap" && plan.action.order.kind === "MarketSwap"),
    operation,
    origin,
    positionKey,
    orderKey,
    lastValidBlockHeight: groupPlan.lastValidBlockHeight.toString(),
    ...(operation === "prepare" ? { ownWrapLamports: wrapLamports.toString() } : {}),
    ...(batchRemainder ? { batchRemainder } : {}),
    ...(hasOnlyPreparationConfirmed(progress)
      ? {
          confirmedSignatures: [...progress.confirmedSignatures],
          wrappedLamports: progress.wrappedLamports.toString(),
        }
      : {}),
  });
  requireGmsol(
    getPendingGmsolSubmission(plan.owner)?.signature === expectedSignature,
    SIGNATURE_NOT_RETAINED_ERROR
  );
  progress.pendingSignature = expectedSignature;
  return orderAddresses;
}

async function broadcastGmsolTransaction({
  rpc,
  wire,
  minContextSlot,
  owner,
  expectedSignature,
  isBatchStep = false,
  progress,
  getWalletAddress,
  recordSubmission,
  onRecorded,
  message,
  messageFees,
}: {
  rpc: SolanaRpc;
  wire: Base64EncodedWireTransaction;
  minContextSlot: bigint;
  owner: string;
  expectedSignature: Signature;
  isBatchStep?: boolean;
  progress: GmsolSendProgress;
  getWalletAddress: GmsolSendParams["getWalletAddress"];
  recordSubmission: () => string[];
  onRecorded?: () => Promise<void>;
  message: TransactionMessageBytesBase64;
  messageFees: SolanaMessageFeeCache;
}) {
  const deadline = Date.now() + SOLANA_RPC_TIMEOUT_MS;
  const { abortSignal } = createRpcRequestOptions();
  let orderAddresses: string[] | undefined;
  let ambiguousSend = false;
  try {
    return await retryUntilSolanaSlotReached(async () => {
      requireGmsol(await fetchSolanaTradingEnabled(), "Solana trading is disabled");
      requireGmsol(
        getIsSolanaNetworkEnabled() && getWalletAddress() === owner,
        "Solana session changed before sending"
      );
      if (orderAddresses) {
        requireGmsol(
          getPendingGmsolSubmission(owner)?.signature === expectedSignature,
          SIGNATURE_NOT_RETAINED_ERROR
        );
      } else {
        orderAddresses = recordSubmission();
        if (onRecorded) {
          await onRecorded();
          requireGmsol(
            getIsSolanaNetworkEnabled() && getWalletAddress() === owner,
            "Solana session changed before sending"
          );
          requireGmsol(
            getPendingGmsolSubmission(owner)?.signature === expectedSignature,
            SIGNATURE_NOT_RETAINED_ERROR
          );
        }
      }

      requireGmsol(Date.now() < deadline && !abortSignal.aborted, "Timed out before sending the signed transaction");
      try {
        const sent = await broadcastSolanaTransaction({ rpc, wire, minContextSlot, abortSignal });
        return { sent, orderAddresses };
      } catch (error) {
        // The cluster already processed this exact signed transaction; let confirmation settle its real status.
        if (getIsSolanaAlreadyProcessed(error)) {
          return { sent: expectedSignature, orderAddresses };
        }
        ambiguousSend = !getIsSolanaSlotNotReached(error) && !getIsSolanaPreflightFailure(error);
        throw error;
      }
    }, abortSignal);
  } catch (error) {
    // Keep the checkpoint through lag retries, after any send that might have reached the cluster,
    // and after a session switch on any batch step so the trader still sees the outcome on return.
    const keepForSwitchedBatch = isBatchStep && !(getIsSolanaNetworkEnabled() && getWalletAddress() === owner);
    if (orderAddresses && !ambiguousSend && !keepForSwitchedBatch) {
      clearPendingGmsolSubmission(owner, expectedSignature);
      progress.pendingSignature = undefined;
    }
    if (!ambiguousSend && getIsSolanaPreflightFailure(error)) {
      await throwIfGmsolPayerHasNoSol({
        failure: { error: error.cause, logs: error.context.logs ?? null },
        rpc,
        owner,
        minContextSlot,
        message,
        messageFees,
      });
      throw getGmsolTransactionFailure({ error: error.cause, logs: error.context.logs ?? null }, error);
    }
    throw error;
  }
}

function settleGmsolConfirmation({
  plan,
  progress,
  confirmation,
  sent,
  wrapLamports,
  orderAddresses,
  isBatchStep = false,
  hasUnsentSteps = false,
  onSessionInactive,
  getWalletAddress,
}: {
  plan: GmsolTransactionPlan;
  progress: GmsolSendProgress;
  confirmation: SolanaConfirmation;
  sent: string;
  wrapLamports: bigint;
  orderAddresses: string[];
  isBatchStep?: boolean;
  hasUnsentSteps?: boolean;
  onSessionInactive?: () => void;
  getWalletAddress: GmsolSendParams["getWalletAddress"];
}) {
  if (confirmation.status === "failed") {
    const isSessionActive = !isBatchStep || (getIsSolanaNetworkEnabled() && getWalletAddress() === plan.owner);
    if (!isSessionActive) onSessionInactive?.();
    progress.errorContext = "minting";
    progress.failedSignature = sent;
    if (isSessionActive) {
      progress.pendingSignature = undefined;
      clearPendingGmsolSubmission(plan.owner, sent);
    }
    throw getGmsolTransactionFailure(confirmation, new Error(`Solana transaction failed: ${sent}`));
  }
  if (confirmation.status === "expired") {
    const isSessionActive = !isBatchStep || (getIsSolanaNetworkEnabled() && getWalletAddress() === plan.owner);
    if (!isSessionActive) onSessionInactive?.();
    if (isSessionActive) {
      clearPendingGmsolSubmission(plan.owner, sent);
      progress.pendingSignature = undefined;
      progress.signatures.pop();
    }
    throw new GmsolSubmissionExpiredError(sent);
  }
  requireGmsol(
    confirmation.status === "confirmed",
    `Solana confirmation timed out; check signature ${sent} before retrying`
  );
  progress.slot = confirmation.slot;
  plan.confirmedSlot = progress.slot;
  progress.confirmedSignatures.push(sent);
  if (plan.action.type === "create" && !orderAddresses.length) {
    progress.preparedSignatures.push(sent);
  }
  progress.wrappedLamports += wrapLamports;
  progress.pendingSignature = undefined;
  const isSessionActive = !isBatchStep || (getIsSolanaNetworkEnabled() && getWalletAddress() === plan.owner);
  if (!isSessionActive) onSessionInactive?.();
  if (!hasUnsentSteps && isSessionActive) clearPendingGmsolSubmission(plan.owner, sent);
  if ((plan.action.type === "create" || plan.action.type === "swap") && orderAddresses.length) {
    const trackingRequest = { signature: sent, slot: progress.slot, owner: plan.owner, orderAddresses };
    progress.trackingRequests.push(trackingRequest);
    return trackingRequest;
  }
  return undefined;
}

function notifyGmsolConfirmation({
  progress,
  signature,
  owner,
  onConfirmed,
}: Pick<GmsolSendParams, "onConfirmed"> & {
  progress: GmsolSendProgress;
  signature: string;
  owner: string;
}) {
  return Promise.resolve({ signature, slot: progress.slot, owner })
    .then(onConfirmed)
    .catch((error: unknown) => {
      progress.refreshErrors.push(error);
    });
}

async function broadcastAndConfirmAttempt({
  plan,
  origin,
  positionKey,
  orderKey,
  batchRemainder,
  onRecorded,
  onSessionInactive,
  attempt,
  messageFees,
  progress,
  transaction,
  emitProgress,
  getWalletAddress,
  onConfirmed,
  refreshes,
}: {
  plan: GmsolTransactionPlan;
  origin: GmsolSubmissionOrigin | undefined;
  positionKey: string | undefined;
  orderKey: string | undefined;
  batchRemainder?: PendingGmsolBatchRemainder;
  onRecorded?: () => Promise<void>;
  onSessionInactive?: () => void;
  attempt: VerifiedGmsolPlanTransaction;
  messageFees: SolanaMessageFeeCache;
  progress: GmsolSendProgress;
  transaction: GmsolTransactionProgress["transaction"];
  emitProgress: GmsolSendParams["onProgress"];
  getWalletAddress: GmsolSendParams["getWalletAddress"];
  onConfirmed: GmsolSendParams["onConfirmed"];
  refreshes: Promise<void>[];
}) {
  const { groupPlan, wrapLamports, signed, isChangedByWallet } = attempt;
  const rpc = getSolanaRpc();
  const wire = getBase64EncodedWireTransaction(signed);
  const message = getBase64Decoder().decode(signed.messageBytes) as TransactionMessageBytesBase64;
  let minContextSlot = attempt.minContextSlot;
  progress.errorContext = "simulation";
  if (wrapLamports > 0n && plan.wrappedSolBalance !== undefined) await assertWrappedSolUnchanged(plan);
  if (isChangedByWallet) {
    const options = createRpcRequestOptions();
    const simulation = await retryUntilSolanaSlotReached(
      () =>
        rpc
          .simulateTransaction(wire, {
            encoding: "base64",
            commitment: "confirmed",
            minContextSlot,
            sigVerify: true,
            replaceRecentBlockhash: false,
          })
          .send(options),
      options.abortSignal
    );
    await throwIfGmsolPayerHasNoSol({
      failure: { error: simulation.value.err, logs: simulation.value.logs },
      rpc,
      owner: plan.owner,
      minContextSlot: bigMath.max(minContextSlot, simulation.context.slot),
      message,
      messageFees,
    });
    requireGmsolSimulationSuccess(simulation.value);
    if (simulation.context.slot > minContextSlot) minContextSlot = simulation.context.slot;
  }
  progress.errorContext = "sending";
  const expectedSignature = getSignatureFromTransaction(signed);
  const { sent, orderAddresses } = await broadcastGmsolTransaction({
    rpc,
    wire,
    minContextSlot,
    owner: plan.owner,
    message,
    messageFees,
    expectedSignature,
    isBatchStep: batchRemainder !== undefined,
    progress,
    getWalletAddress,
    onRecorded,
    recordSubmission: () =>
      recordGmsolSubmission({
        plan,
        origin,
        positionKey,
        orderKey,
        batchRemainder,
        progress,
        expectedSignature,
        attempt,
      }),
  });
  requireGmsol(sent === expectedSignature, "RPC returned an unexpected transaction signature");
  progress.signatures.push(sent);
  progress.errorContext = "pending";
  emitProgress?.({ type: "sent", transaction, signature: sent });
  const confirmation = await waitForSolanaConfirmation({
    rpc,
    wire,
    signature: sent,
    lastValidBlockHeight: groupPlan.lastValidBlockHeight,
    shouldResend: () => {
      const active = getIsSolanaNetworkEnabled() && getWalletAddress() === plan.owner;
      if (!active) onSessionInactive?.();
      return active;
    },
    fetchTradingEnabled: fetchSolanaTradingEnabled,
  });
  const trackingRequest = settleGmsolConfirmation({
    plan,
    progress,
    confirmation,
    sent,
    wrapLamports,
    orderAddresses,
    isBatchStep: batchRemainder !== undefined,
    hasUnsentSteps: Boolean(batchRemainder && batchRemainder.unsentCount > 0),
    onSessionInactive,
    getWalletAddress,
  });
  emitProgress?.({ type: "confirmed", transaction, signature: sent, slot: progress.slot, trackingRequest });
  // Not awaited here: the next wallet prompt must not wait for the account refresh.
  refreshes.push(
    notifyGmsolConfirmation({
      progress,
      signature: sent,
      owner: plan.owner,
      onConfirmed,
    })
  );
  return { signature: sent, slot: progress.slot, trackingRequest };
}

async function signPreparedBatch({
  prepared,
  signTransaction,
  signAllTransactions,
}: {
  prepared: PreparedGmsolPlanTransaction[];
  signTransaction: GmsolSendParams["signTransaction"];
  signAllTransactions?: GmsolSendParams["signAllTransactions"];
}): Promise<Uint8Array[]> {
  if (!prepared.length) return [];
  if (signAllTransactions && prepared.length > 1) {
    const signed = await withSolanaWalletPromptTimeout(signAllTransactions(prepared.map((item) => item.bytes.slice())));
    requireGmsol(signed.length === prepared.length, "Wallet returned an unexpected number of signed transactions");
    return signed;
  }
  const signed: Uint8Array[] = [];
  for (const item of prepared) {
    signed.push(await withSolanaWalletPromptTimeout(signTransaction(item.bytes.slice())));
  }
  return signed;
}

export async function sendGmsolOrderTransactions({
  plan: input,
  origin,
  target,
  onProgress,
  getWalletAddress,
  signTransaction,
  signAllTransactions,
  onConfirmed,
}: GmsolSendParams): Promise<GmsolSendResult> {
  const plan = structuredClone(input);
  const { positionKey, orderKey } = target ?? {};
  const progress: GmsolSendProgress = {
    errorContext: "sending",
    signatures: [],
    confirmedSignatures: [],
    preparedSignatures: [],
    failedSignature: undefined,
    refreshErrors: [],
    trackingRequests: [],
    slot: 0n,
    wrappedLamports: 0n,
    pendingSignature: undefined,
  };
  const emitProgress = getProgressObserver(onProgress, progress.refreshErrors);
  const refreshes: Promise<void>[] = [];
  try {
    requireRecordableGmsolSubmission(plan.owner, progress);
    progress.errorContext = "simulation";
    // Tables with an authority are read again before signing, frozen ones are cached; contents must still match.
    requireMatchingLookupTables(plan, await fetchGmsolLookupTables());
    const messageFees = new SolanaMessageFeeCache();
    const transactionRefs = plan.groups.flatMap((group, groupIndex) =>
      group.map((_, index) => ({ groupIndex, index }))
    );
    if (signAllTransactions && transactionRefs.length > 1) {
      const prepared: PreparedGmsolPlanTransaction[] = [];
      for (const [transactionIndex, { groupIndex, index }] of transactionRefs.entries()) {
        progress.errorContext = "simulation";
        const transaction = { index: transactionIndex, count: transactionRefs.length };
        prepared.push(
          groupIndex === 0
            ? await prepareGmsolPlanTransaction({
                plan,
                messageFees,
                groupIndex,
                index,
                progress,
                transaction,
                onProgress: emitProgress,
                getWalletAddress,
              })
            : await prepareDeferredGmsolPlanTransaction({
                plan,
                groupIndex,
                index,
                progress,
                transaction,
                onProgress: emitProgress,
                getWalletAddress,
              })
        );
      }
      const signedBatch = await signPreparedBatch({ prepared, signTransaction, signAllTransactions });
      // Refusing a later transaction once the setup landed would leave the user paying for a setup without its order.
      const verified = await Promise.all(
        prepared.map((item, index) => verifyGmsolSignedTransaction({ prepared: item, signedBytes: signedBatch[index] }))
      );
      const isBatchChangedByWallet = verified.some(({ isChangedByWallet }) => isChangedByWallet);
      for (const [transactionIndex, { groupIndex }] of transactionRefs.entries()) {
        const transaction = { index: transactionIndex, count: transactionRefs.length };
        const attempt = await verifyGmsolSignedTransaction({
          prepared: prepared[transactionIndex],
          signedBytes: signedBatch[transactionIndex],
        });
        if (groupIndex > 0 || (transactionIndex === 0 && isBatchChangedByWallet)) {
          // Later groups could not be simulated before earlier ones confirmed; the first was checked at the plan's fees.
          await checkGmsolTransactionBeforeSignature({ plan, bytes: attempt.bytes, signedBatch, messageFees });
        }
        await broadcastAndConfirmAttempt({
          plan,
          origin,
          positionKey,
          orderKey,
          attempt,
          messageFees,
          progress,
          transaction,
          emitProgress,
          getWalletAddress,
          onConfirmed,
          refreshes,
        });
      }
    } else {
      for (const [transactionIndex, { groupIndex, index }] of transactionRefs.entries()) {
        progress.errorContext = "simulation";
        // A later group's prompt starts after an earlier prompt and confirmation, so it gets a blockhash of its own.
        if (groupIndex > 0 && index === 0) await refreshGmsolGroupLifetimes(plan, groupIndex);
        const transaction = { index: transactionIndex, count: transactionRefs.length };
        const attempt = await signGmsolPlanTransaction({
          plan,
          messageFees,
          groupIndex,
          index,
          progress,
          transaction,
          onProgress: emitProgress,
          getWalletAddress,
          signTransaction,
        });
        await broadcastAndConfirmAttempt({
          plan,
          origin,
          positionKey,
          orderKey,
          attempt,
          messageFees,
          progress,
          transaction,
          emitProgress,
          getWalletAddress,
          onConfirmed,
          refreshes,
        });
      }
    }
  } catch (parentError) {
    throw new GmsolTransactionError({
      parentError,
      errorContext: progress.errorContext,
      submittedSignatures: progress.signatures,
      pendingSignature: progress.pendingSignature,
      failedSignature: progress.failedSignature,
      confirmedSignatures: progress.confirmedSignatures,
      preparedSignatures: progress.preparedSignatures,
      trackingRequests: progress.trackingRequests,
      wrappedLamports: progress.wrappedLamports,
    });
  } finally {
    // A later refusal must not release the lease while a confirmed setup's refresh is still pending.
    await Promise.all(refreshes);
  }
  const { signatures, slot, refreshErrors, trackingRequests } = progress;
  return { signatures, slot, refreshErrors, trackingRequests };
}

/** The orders an action creates or updates, with their trigger prices; a cancel or swap changes no TP/SL row. */
function getChangedOrders(action: GmsolOrderAction, fallbackTriggerPrice?: bigint): PendingGmsolConfirmedOrder[] {
  if (action.type === "create") {
    return action.orders.map((order) => ({
      kind: order.kind,
      ...(order.triggerPrice !== undefined ? { triggerPrice: order.triggerPrice.toString() } : {}),
    }));
  }
  if (action.type === "update") {
    const triggerPrice = action.changes.triggerPrice ?? fallbackTriggerPrice;
    return [
      {
        kind: action.order.kind,
        ...(triggerPrice !== undefined ? { triggerPrice: triggerPrice.toString() } : {}),
      },
    ];
  }
  return [];
}

export function dedupeConfirmedOrders(orders: readonly PendingGmsolConfirmedOrder[]): PendingGmsolConfirmedOrder[] {
  const seen = new Set<string>();
  const unique: PendingGmsolConfirmedOrder[] = [];
  for (const order of orders) {
    const key = `${order.kind}:${order.triggerPrice ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(order);
  }
  return unique;
}

export type GmsolPlanBatchItem = {
  plan: GmsolTransactionPlan;
  origin: GmsolSubmissionOrigin | undefined;
  target?: GmsolSubmissionTarget;
  triggerPrice?: bigint;
  onProgress?: (progress: GmsolTransactionProgress) => void;
  onBroadcastStart?: () => void;
};

export type GmsolPlanBatchResult = {
  results: GmsolSendResult[];
  failedIndex: number | undefined;
  error: GmsolTransactionError | undefined;
};

export async function sendGmsolOrderPlanBatch({
  items,
  getWalletAddress,
  signTransaction,
  signAllTransactions,
  onConfirmed,
}: {
  items: GmsolPlanBatchItem[];
  getWalletAddress: GmsolSendParams["getWalletAddress"];
  signTransaction: GmsolSendParams["signTransaction"];
  signAllTransactions?: GmsolSendParams["signAllTransactions"];
  onConfirmed: GmsolSendParams["onConfirmed"];
}): Promise<GmsolPlanBatchResult> {
  if (!items.length) return { results: [], failedIndex: undefined, error: undefined };
  const plans = items.map((item) => structuredClone(item.plan));
  const owner = plans[0].owner;
  const progress: GmsolSendProgress = {
    errorContext: "sending",
    signatures: [],
    confirmedSignatures: [],
    preparedSignatures: [],
    failedSignature: undefined,
    refreshErrors: [],
    trackingRequests: [],
    slot: 0n,
    wrappedLamports: 0n,
    pendingSignature: undefined,
  };
  const refreshes: Promise<void>[] = [];
  const results: GmsolSendResult[] = [];
  let activeIndex: number | undefined;
  let sessionLeft = false;
  const isSessionActive = () => !sessionLeft && getIsSolanaNetworkEnabled() && getWalletAddress() === owner;
  return withGmsolActiveBatch(owner, isSessionActive, async (batchLock) => {
    const releaseOnSessionLeave = () => {
      sessionLeft = true;
      batchLock.release();
    };
    const stopWatchingSession = solanaActiveSession.subscribe(() => {
      if (!isSessionActive()) releaseOnSessionLeave();
    });
    try {
      requireRecordableGmsolSubmission(owner, progress);
      progress.errorContext = "simulation";
      const liveTables = await fetchGmsolLookupTables();
      const messageFees = new SolanaMessageFeeCache();
      const prepared: PreparedGmsolPlanTransaction[] = [];
      for (const [itemIndex, plan] of plans.entries()) {
        requireGmsol(plan.owner === owner, "Batch order owner mismatch");
        requireGmsol(
          plan.groups.length === 1 && plan.groups[0].length === 1,
          "Batch signing requires single-transaction plans"
        );
        requireMatchingLookupTables(plan, liveTables);
        const emitProgress = getProgressObserver(items[itemIndex].onProgress, progress.refreshErrors);
        prepared.push(
          await prepareGmsolPlanTransaction({
            plan,
            messageFees,
            groupIndex: 0,
            index: 0,
            progress,
            transaction: { index: 0, count: 1 },
            onProgress: emitProgress,
            getWalletAddress,
          })
        );
      }
      for (const item of items) {
        item.onBroadcastStart?.();
      }
      const signedBatch = await signPreparedBatch({ prepared, signTransaction, signAllTransactions });
      const verified: VerifiedGmsolPlanTransaction[] = [];
      for (const [itemIndex, preparedItem] of prepared.entries()) {
        verified.push(
          await verifyGmsolSignedTransaction({ prepared: preparedItem, signedBytes: signedBatch[itemIndex] })
        );
      }
      const verifiedSignatures = verified.map((item) => getSignatureFromTransaction(item.signed));
      for (const [itemIndex, attempt] of verified.entries()) {
        activeIndex = itemIndex;
        const item = items[itemIndex];
        const plan = plans[itemIndex];
        const emitProgress = getProgressObserver(item.onProgress, progress.refreshErrors);
        const isStepCancel = plan.action.type === "cancel";
        const stepOrderKinds = plan.action.type === "create" ? plan.action.orders.map((order) => order.kind) : [];
        const stepUpdateOrderKinds = plan.action.type === "update" ? [plan.action.order.kind] : [];
        const unsentItems = items.slice(itemIndex + 1);
        const nextSignatures = verifiedSignatures.slice(itemIndex + 1);
        const nextSteps: PendingGmsolNextBatchStep[] = [];
        for (let nextIndex = itemIndex + 1; nextIndex < items.length; nextIndex++) {
          const nextPlan = plans[nextIndex];
          const nextCreateKinds =
            nextPlan.action.type === "create" ? nextPlan.action.orders.map((order) => order.kind) : [];
          const nextUpdateKinds = nextPlan.action.type === "update" ? [nextPlan.action.order.kind] : [];
          const nextChangedOrders = getChangedOrders(nextPlan.action, items[nextIndex].triggerPrice);
          nextSteps.push({
            signature: verifiedSignatures[nextIndex],
            ...(nextPlan.action.type === "cancel" ? { isCancel: true } : {}),
            ...(nextCreateKinds.length ? { createKinds: nextCreateKinds } : {}),
            ...(nextUpdateKinds.length ? { updateKinds: nextUpdateKinds } : {}),
            ...(nextChangedOrders.length ? { changedOrders: nextChangedOrders } : {}),
          });
        }
        const unsentOrderKinds = unsentItems.flatMap((unsent) =>
          unsent.plan.action.type === "create" ? unsent.plan.action.orders.map((order) => order.kind) : []
        );
        const unsentUpdateOrderKinds = unsentItems.flatMap((unsent) =>
          unsent.plan.action.type === "update" ? [unsent.plan.action.order.kind] : []
        );
        const unsentCancelCount = unsentItems.filter((unsent) => unsent.plan.action.type === "cancel").length;
        const priorConfirmedOrders = dedupeConfirmedOrders(
          plans
            .slice(0, itemIndex)
            .flatMap((confirmedPlan, confirmedIndex) =>
              getChangedOrders(confirmedPlan.action, items[confirmedIndex].triggerPrice)
            )
        );
        const confirmedOrders = dedupeConfirmedOrders([
          ...priorConfirmedOrders,
          ...getChangedOrders(plan.action, item.triggerPrice),
        ]);
        const priorConfirmedOrderKinds = [...new Set(priorConfirmedOrders.map((order) => order.kind))];
        const confirmedOrderKinds = [...new Set(confirmedOrders.map((order) => order.kind))];
        const batchRemainder: PendingGmsolBatchRemainder | undefined =
          items.length > 1
            ? {
                unsentCount: unsentItems.length,
                ...(itemIndex > 0 ? { hasConfirmedSteps: true } : {}),
                ...(unsentCancelCount ? { unsentCancelCount } : {}),
                ...(unsentOrderKinds.length ? { unsentOrderKinds } : {}),
                ...(unsentUpdateOrderKinds.length ? { unsentUpdateOrderKinds } : {}),
                ...(isStepCancel ? { isStepCancel: true } : {}),
                ...(stepOrderKinds.length ? { stepOrderKinds } : {}),
                ...(stepUpdateOrderKinds.length ? { stepUpdateOrderKinds } : {}),
                ...(nextSignatures.length ? { nextSignatures } : {}),
                ...(nextSteps.length > 1 ? { nextSteps } : {}),
                ...(priorConfirmedOrderKinds.length ? { priorConfirmedOrderKinds } : {}),
                ...(priorConfirmedOrders.length ? { priorConfirmedOrders } : {}),
                ...(confirmedOrderKinds.length ? { confirmedOrderKinds } : {}),
                ...(confirmedOrders.length ? { confirmedOrders } : {}),
              }
            : undefined;
        const { signature, slot, trackingRequest } = await broadcastAndConfirmAttempt({
          plan,
          origin: item.origin,
          positionKey: item.target?.positionKey,
          orderKey: item.target?.orderKey,
          batchRemainder,
          onRecorded: itemIndex === 0 && batchRemainder !== undefined ? batchLock.acquire : undefined,
          onSessionInactive: releaseOnSessionLeave,
          attempt,
          messageFees,
          progress,
          transaction: { index: 0, count: 1 },
          emitProgress,
          getWalletAddress: () => (sessionLeft ? undefined : getWalletAddress()),
          onConfirmed,
          refreshes,
        });
        results.push({
          signatures: [signature],
          slot,
          refreshErrors: progress.refreshErrors,
          trackingRequests: trackingRequest ? [trackingRequest] : [],
        });
      }
      return { results, failedIndex: undefined, error: undefined };
    } catch (parentError) {
      const previous = getPendingGmsolSubmission(owner);
      if (previous && progress.confirmedSignatures.includes(previous.signature) && isSessionActive()) {
        clearPendingGmsolSubmission(owner, previous.signature);
      }
      const error = new GmsolTransactionError({
        parentError,
        errorContext: progress.errorContext,
        submittedSignatures: progress.signatures,
        pendingSignature: progress.pendingSignature,
        failedSignature: progress.failedSignature,
        confirmedSignatures: progress.confirmedSignatures,
        preparedSignatures: progress.preparedSignatures,
        trackingRequests: progress.trackingRequests,
        wrappedLamports: progress.wrappedLamports,
      });
      return { results, failedIndex: activeIndex, error };
    } finally {
      stopWatchingSession();
      batchLock.release();
      await Promise.all(refreshes);
    }
  });
}

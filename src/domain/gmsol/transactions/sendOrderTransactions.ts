import {
  address,
  getBase64Decoder,
  getBase64EncodedWireTransaction,
  getCompiledTransactionMessageEncoder,
  getPublicKeyFromAddress,
  getSignatureFromTransaction,
  getTransactionDecoder,
  getTransactionEncoder,
  verifySignature,
  type Base64EncodedWireTransaction,
  type TransactionError as SolanaTransactionError,
  type TransactionMessageBytes,
  type TransactionMessageBytesBase64,
} from "@solana/kit";

import { getIsSolanaNetworkEnabled } from "config/ab";
import { GMSOL_LOOKUP_TABLE_ADDRESSES } from "config/gmsol/lookupTables";
import { GMSOL_NATIVE_TOKEN, GMSOL_TOKENS } from "config/gmsol/tokens";
import { fetchSolanaTradingEnabled } from "domain/gmsol/fetchSolanaTradingEnabled";
import type { TrackedOrderAction } from "domain/gmsol/orderTracking/reduceOrderLifecycle";
import { fetchSolanaBalances } from "lib/solana/balances";
import { copySolanaBytes, isSameSolanaBytes } from "lib/solana/bytes";
import { SOLANA_RPC_TIMEOUT_MS } from "lib/solana/constants";
import { retryUntilSolanaSlotReached } from "lib/solana/minContextSlot";
import { fetchSolanaMessageFee, fetchSolanaRentExemptMinimums } from "lib/solana/networkCosts";
import { getSolanaRpc, type SolanaRpc } from "lib/solana/rpc";
import {
  broadcastSolanaTransaction,
  getIsSolanaPreflightFailure,
  waitForSolanaConfirmation,
  withSolanaWalletPromptTimeout,
  type SolanaConfirmation,
} from "lib/solana/sendSignedTransaction";

import { buildGmsolOrderTransactions } from "./buildOrderTransactions";
import { decodeGmsolStoreInstruction } from "./decodeInstruction";
import { fetchGmsolLookupTables } from "./lookupTables";
import {
  clearPendingGmsolSubmission,
  getPendingGmsolSubmission,
  setPendingGmsolSubmission,
  GmsolPendingSubmissionError,
  GmsolSubmissionExpiredError,
  type GmsolSubmissionOrigin,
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

export { SolanaWalletPromptTimeoutError as GmsolWalletPromptTimeoutError } from "lib/solana/sendSignedTransaction";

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

export class GmsolInsufficientSolError extends Error {
  constructor() {
    super("Insufficient SOL for network and keeper fees, rent and wrapping");
    this.name = "GmsolInsufficientSolError";
  }
}

// The runtime refuses a fee or rent the wallet cannot pay, and the System program logs a transfer it cannot fund.
function requireGmsolSimulationSuccess({ err, logs }: { err: SolanaTransactionError | null; logs: string[] | null }) {
  if (err === null) return;
  if (
    err === "InsufficientFundsForFee" ||
    (typeof err === "object" && "InsufficientFundsForRent" in err) ||
    logs?.some((line) => line.includes("Transfer: insufficient lamports"))
  ) {
    throw new GmsolInsufficientSolError();
  }
  throw new Error(`Solana simulation failed: ${JSON.stringify(err)}`);
}

/** Real RPC simulation, including the wallet's post-creation SOL balance; never prompts a wallet. */
async function checkGmsolTransactionBeforeSignature({
  plan,
  bytes,
}: {
  plan: GmsolTransactionPlan;
  bytes: Uint8Array;
}) {
  requireGmsol(getIsSolanaNetworkEnabled(), "Solana network is disabled");
  const transactions = plan.groups.flatMap((group, groupIndex) =>
    group.map((candidate) => ({ candidate, groupIndex }))
  );
  const index = transactions.findIndex(({ candidate }) => isSameSolanaBytes(candidate, bytes));
  requireGmsol(index >= 0, "Transaction is not part of the validated plan");
  const { transactionCosts } = await validateGmsolTransactionPlan(plan);
  const { wrapLamports } = transactionCosts[index];
  const later = transactions.slice(index + 1);
  const { lastValidBlockHeight, blockhashSlot } = getGmsolGroupLifetime(plan, transactions[index].groupIndex);
  // A read can reach a node behind this blockhash or the plan's last confirmation, so it requires the later slot.
  const minContextSlot =
    blockhashSlot === undefined || (plan.confirmedSlot !== undefined && plan.confirmedSlot > blockhashSlot)
      ? plan.confirmedSlot
      : blockhashSlot;
  const rpc = getSolanaRpc();
  const transaction = getTransactionDecoder().decode(bytes);
  const [fees, rent, simulation, blockHeight] = await Promise.all([
    Promise.all(
      [bytes, ...later.map(({ candidate }) => candidate)].map((item) =>
        fetchSolanaMessageFee(getTransactionMessageBase64(item), minContextSlot)
      )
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
  // The simulated balance is after this transaction's fee, rent and transfers; later ones can only be estimated.
  requireGmsolSimulationSuccess(simulation.value);
  const postWallet = simulation.value.accounts?.[0];
  requireGmsol(postWallet, "Simulation did not return the wallet balance");
  const reserve = getGmsolSolReserve(
    later.map((_, offset) => ({ ...transactionCosts[index + 1 + offset], networkFee: fees[offset + 1] })),
    rent
  );
  if (postWallet.lamports < reserve) throw new GmsolInsufficientSolError();
  return {
    slot: simulation.context.slot,
    networkFee: fees[0],
    simulatedWalletBalance: postWallet.lamports,
    wrapLamports,
  };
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

async function signGmsolPlanTransaction({
  plan,
  groupIndex,
  index,
  getWalletAddress,
  signTransaction,
}: {
  plan: GmsolTransactionPlan;
  groupIndex: number;
  index: number;
  getWalletAddress: () => string | undefined;
  signTransaction: (bytes: Uint8Array) => Promise<Uint8Array>;
}) {
  const bytes = plan.groups[groupIndex][index];
  const groupPlan = { ...plan, ...getGmsolGroupLifetime(plan, groupIndex) };
  requireGmsol(getWalletAddress() === plan.owner, "Connected Solana wallet changed");
  const { wrapLamports } = await checkGmsolTransactionBeforeSignature({ plan, bytes });
  requireGmsol(await fetchSolanaTradingEnabled(), "Solana trading is disabled");
  requireGmsol(
    getIsSolanaNetworkEnabled() && getWalletAddress() === plan.owner,
    "Solana session changed before signing"
  );
  const signedBytes = await withSolanaWalletPromptTimeout(signTransaction(bytes.slice()));
  const { transaction: signed, hasAssertions } = validateGmsolWalletTransaction({
    originalBytes: bytes,
    signedBytes,
    plan: groupPlan,
  });
  const signature = signed.signatures[address(plan.owner)];
  requireGmsol(
    signature &&
      (await verifySignature(await getPublicKeyFromAddress(address(plan.owner)), signature, signed.messageBytes)),
    "Invalid wallet signature"
  );
  const blockHeight = await getSolanaRpc().getBlockHeight({ commitment: "confirmed" }).send(createRpcRequestOptions());
  return {
    bytes,
    groupPlan,
    wrapLamports,
    signed,
    hasAssertions,
    expired: blockHeight > groupPlan.lastValidBlockHeight,
  };
}

/** A broadcast timeout is ambiguous. Reconcile these signatures before constructing a new order. */
export class GmsolTransactionError extends Error {
  readonly wrappedLamports: bigint;

  constructor(
    readonly originalError: unknown,
    readonly submittedSignatures: readonly string[],
    readonly pendingSignature: string | undefined,
    readonly orders: readonly TrackedOrderAction[] = [],
    readonly trackingRequests: readonly GmsolOrderTrackingRequest[] = [],
    readonly failedSignature: string | undefined = undefined,
    readonly confirmedSignatures: readonly string[] = [],
    { wrappedLamports = 0n }: { wrappedLamports?: bigint } = {}
  ) {
    const detail = originalError instanceof Error ? originalError.message : String(originalError);
    super(pendingSignature ? `${detail}; check signature ${pendingSignature} before retrying` : detail);
    this.name = "GmsolTransactionError";
    this.wrappedLamports = wrappedLamports;
  }
}

export type GmsolOrderTrackingRequest = {
  signature: string;
  slot: bigint;
  owner: string;
  orderAddresses: readonly string[];
};

export type GmsolSendResult = {
  signatures: string[];
  slot: bigint;
  refreshErrors: unknown[];
  orders: TrackedOrderAction[];
  trackingErrors: unknown[];
  trackingRequests: GmsolOrderTrackingRequest[];
};

type GmsolSendProgress = {
  signatures: string[];
  confirmedSignatures: string[];
  failedSignature: string | undefined;
  refreshErrors: unknown[];
  orders: TrackedOrderAction[];
  trackingErrors: unknown[];
  trackingRequests: GmsolOrderTrackingRequest[];
  slot: bigint;
  wrappedLamports: bigint;
  pendingSignature: string | undefined;
};

type GmsolSendParams = {
  plan: GmsolTransactionPlan;
  origin?: GmsolSubmissionOrigin;
  getWalletAddress: () => string | undefined;
  signTransaction: (bytes: Uint8Array) => Promise<Uint8Array>;
  onConfirmed: (result: { signature: string; slot: bigint; owner: string }) => Promise<void>;
  onSubmitted?: (result: GmsolSendResult) => void;
};

function requireNoPendingGmsolSubmission(owner: string, progress: GmsolSendProgress) {
  const pending = getPendingGmsolSubmission(owner);
  if (pending) {
    progress.pendingSignature = pending.signature;
    throw new GmsolPendingSubmissionError(pending.signature);
  }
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
  progress,
  expectedSignature,
  attempt: { bytes, groupPlan, wrapLamports },
}: {
  plan: GmsolTransactionPlan;
  origin: GmsolSubmissionOrigin | undefined;
  progress: GmsolSendProgress;
  expectedSignature: string;
  attempt: { bytes: Uint8Array; groupPlan: GmsolTransactionPlan; wrapLamports: bigint };
}) {
  requireNoPendingGmsolSubmission(plan.owner, progress);
  progress.pendingSignature = expectedSignature;
  const { message } = decodeGmsolTransaction(bytes, groupPlan);
  const orderAddresses: string[] = [];
  for (const instruction of message.instructions) {
    const decoded = decodeGmsolStoreInstruction(instruction);
    if (decoded?.name === "create_order_v2") orderAddresses.push(decoded.accounts.order);
  }
  const operation = plan.action.type === "create" && !orderAddresses.length ? "prepare" : plan.action.type;
  setPendingGmsolSubmission(plan.owner, {
    signature: expectedSignature,
    orderAddresses,
    trackExecution:
      plan.action.type === "create" &&
      plan.action.orders.some((order) => order.kind === "MarketIncrease" || order.kind === "MarketDecrease"),
    operation,
    origin,
    lastValidBlockHeight: groupPlan.lastValidBlockHeight.toString(),
    ...(operation === "prepare" ? { ownWrapLamports: wrapLamports.toString() } : {}),
    ...(progress.confirmedSignatures.length > 0 && !progress.trackingRequests.length
      ? {
          confirmedSignatures: [...progress.confirmedSignatures],
          wrappedLamports: progress.wrappedLamports.toString(),
        }
      : {}),
  });
  requireGmsol(
    getPendingGmsolSubmission(plan.owner)?.signature === expectedSignature,
    "Unable to retain the transaction signature before sending"
  );
  return orderAddresses;
}

function broadcastRecordedGmsolTransaction({
  rpc,
  wire,
  owner,
  expectedSignature,
  progress,
}: {
  rpc: SolanaRpc;
  wire: Base64EncodedWireTransaction;
  owner: string;
  expectedSignature: string;
  progress: GmsolSendProgress;
}) {
  return broadcastSolanaTransaction({ rpc, wire }).catch((error: unknown) => {
    if (getIsSolanaPreflightFailure(error)) {
      clearPendingGmsolSubmission(owner, expectedSignature);
      progress.pendingSignature = undefined;
    }
    throw error;
  });
}

function settleGmsolConfirmation({
  plan,
  progress,
  confirmation,
  sent,
  wrapLamports,
  orderAddresses,
}: {
  plan: GmsolTransactionPlan;
  progress: GmsolSendProgress;
  confirmation: SolanaConfirmation;
  sent: string;
  wrapLamports: bigint;
  orderAddresses: string[];
}) {
  if (confirmation.status === "failed") {
    progress.failedSignature = sent;
    progress.pendingSignature = undefined;
    clearPendingGmsolSubmission(plan.owner, sent);
    throw new Error(`Solana transaction failed: ${sent}`);
  }
  if (confirmation.status === "expired") {
    clearPendingGmsolSubmission(plan.owner, sent);
    progress.pendingSignature = undefined;
    progress.signatures.pop();
    throw new GmsolSubmissionExpiredError(sent);
  }
  requireGmsol(
    confirmation.status === "confirmed",
    `Solana confirmation timed out; check signature ${sent} before retrying`
  );
  progress.slot = confirmation.slot;
  plan.confirmedSlot = progress.slot;
  progress.confirmedSignatures.push(sent);
  progress.wrappedLamports += wrapLamports;
  progress.pendingSignature = undefined;
  clearPendingGmsolSubmission(plan.owner, sent);
  if (plan.action.type === "create" && orderAddresses.length) {
    progress.trackingRequests.push({ signature: sent, slot: progress.slot, owner: plan.owner, orderAddresses });
  }
}

function notifyGmsolConfirmation({
  progress,
  signature,
  owner,
  transactionCount,
  onSubmitted,
  onConfirmed,
}: Pick<GmsolSendParams, "onSubmitted" | "onConfirmed"> & {
  progress: GmsolSendProgress;
  signature: string;
  owner: string;
  transactionCount: number;
}) {
  if (progress.confirmedSignatures.length === transactionCount) {
    try {
      onSubmitted?.({
        signatures: [...progress.signatures],
        slot: progress.slot,
        refreshErrors: progress.refreshErrors,
        orders: progress.orders,
        trackingErrors: progress.trackingErrors,
        trackingRequests: progress.trackingRequests,
      });
    } catch (error) {
      progress.refreshErrors.push(error);
    }
  }
  return Promise.resolve({ signature, slot: progress.slot, owner })
    .then(onConfirmed)
    .catch((error: unknown) => {
      progress.refreshErrors.push(error);
    });
}

export async function sendGmsolOrderTransactions({
  plan: input,
  origin,
  getWalletAddress,
  signTransaction,
  onConfirmed,
  onSubmitted,
}: GmsolSendParams): Promise<GmsolSendResult> {
  const plan = structuredClone(input);
  const progress: GmsolSendProgress = {
    signatures: [],
    confirmedSignatures: [],
    failedSignature: undefined,
    refreshErrors: [],
    orders: [],
    trackingErrors: [],
    trackingRequests: [],
    slot: 0n,
    wrappedLamports: 0n,
    pendingSignature: undefined,
  };
  try {
    requireNoPendingGmsolSubmission(plan.owner, progress);
    // Tables with an authority are read again before signing, frozen ones are cached; contents must still match.
    requireMatchingLookupTables(plan, await fetchGmsolLookupTables());
    const transactionRefs = plan.groups.flatMap((group, groupIndex) =>
      group.map((_, index) => ({ groupIndex, index }))
    );
    const refreshes: Promise<void>[] = [];
    for (const { groupIndex, index } of transactionRefs) {
      // A later group's prompt starts after an earlier prompt and confirmation, so it gets a blockhash of its own.
      if (groupIndex > 0 && index === 0) await refreshGmsolGroupLifetimes(plan, groupIndex);
      const signing = { plan, groupIndex, index, getWalletAddress, signTransaction };
      let attempt = await signGmsolPlanTransaction(signing);
      if (attempt.expired) {
        // Not broadcast or recorded yet, so a fresh blockhash and one more signature cannot duplicate it.
        await refreshGmsolGroupLifetimes(plan, groupIndex);
        attempt = await signGmsolPlanTransaction(signing);
      }
      requireGmsol(!attempt.expired, "Signed transaction expired; rebuild and sign again");
      const { groupPlan, wrapLamports, signed, hasAssertions } = attempt;
      const rpc = getSolanaRpc();
      const wire = getBase64EncodedWireTransaction(signed);
      if (wrapLamports > 0n && plan.wrappedSolBalance !== undefined) await assertWrappedSolUnchanged(plan);
      if (hasAssertions) {
        const simulation = await rpc
          .simulateTransaction(wire, {
            encoding: "base64",
            commitment: "confirmed",
            sigVerify: true,
            replaceRecentBlockhash: false,
          })
          .send(createRpcRequestOptions());
        requireGmsolSimulationSuccess(simulation.value);
      }
      // Read immediately before EVERY first broadcast, including after a slow wallet prompt.
      requireGmsol(await fetchSolanaTradingEnabled(), "Solana trading is disabled");
      requireGmsol(
        getIsSolanaNetworkEnabled() && getWalletAddress() === plan.owner,
        "Solana session changed before sending"
      );
      const expectedSignature = getSignatureFromTransaction(signed);
      const orderAddresses = recordGmsolSubmission({ plan, origin, progress, expectedSignature, attempt });
      const sent = await broadcastRecordedGmsolTransaction({
        rpc,
        wire,
        owner: plan.owner,
        expectedSignature,
        progress,
      });
      requireGmsol(sent === expectedSignature, "RPC returned an unexpected transaction signature");
      progress.signatures.push(sent);
      const confirmation = await waitForSolanaConfirmation({
        rpc,
        wire,
        signature: sent,
        lastValidBlockHeight: groupPlan.lastValidBlockHeight,
        shouldResend: () => getIsSolanaNetworkEnabled() && getWalletAddress() === plan.owner,
      });
      settleGmsolConfirmation({ plan, progress, confirmation, sent, wrapLamports, orderAddresses });
      // Not awaited here: the next wallet prompt must not wait for the account refresh.
      refreshes.push(
        notifyGmsolConfirmation({
          progress,
          signature: sent,
          owner: plan.owner,
          transactionCount: transactionRefs.length,
          onSubmitted,
          onConfirmed,
        })
      );
    }
    await Promise.all(refreshes);
    const { signatures, slot, refreshErrors, orders, trackingErrors, trackingRequests } = progress;
    return { signatures, slot, refreshErrors, orders, trackingErrors, trackingRequests };
  } catch (error) {
    throw new GmsolTransactionError(
      error,
      progress.signatures,
      progress.pendingSignature,
      progress.orders,
      progress.trackingRequests,
      progress.failedSignature,
      progress.confirmedSignatures,
      { wrappedLamports: progress.wrappedLamports }
    );
  }
}

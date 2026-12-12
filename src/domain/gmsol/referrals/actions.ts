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
import {
  GMSOL_STORE_ADDRESS,
  GMSOL_STORE_PROGRAM_ID,
  SOLANA_COMPUTE_BUDGET_PROGRAM_ID,
  SOLANA_SYSTEM_PROGRAM_ID,
} from "config/gmsol/program";
import { fetchSolanaTradingEnabled } from "domain/gmsol/fetchSolanaTradingEnabled";
import { getGmsolUserAddress } from "domain/gmsol/transactions/addresses";
import { getGmsolTransactionFailure, GmsolInsufficientSolError } from "domain/gmsol/transactions/errors";
import { GMSOL_COMPUTE_UNIT_PRICE_MICRO_LAMPORTS, GMSOL_RENT_ACCOUNT_SIZES } from "domain/gmsol/transactions/solReserve";
import { decodeGmsolTransaction, requireGmsol } from "domain/gmsol/transactions/validateTransaction";
import { validateGmsolWalletTransaction } from "domain/gmsol/transactions/validateWalletTransaction";
import {
  encodeSolanaReferralCodeBytes,
  getSolanaReferralCodeValidationError,
  SOLANA_REFERRAL_CODE_BYTE_LENGTH,
} from "domain/referrals/solana/solanaReferralCode";
import type { ErrorLike } from "lib/errors";
import { metrics } from "lib/metrics";
import { solanaActiveSession, type ActiveSolanaSession } from "lib/solana/activeSession";
import { copySolanaBytes, isSameSolanaBytes } from "lib/solana/bytes";
import {
  SOLANA_LAMPORTS_PER_SIGNATURE,
  SOLANA_MAX_COMPUTE_UNITS,
  SOLANA_MICRO_LAMPORTS_PER_LAMPORT,
  SOLANA_RPC_TIMEOUT_MS,
} from "lib/solana/constants";
import {
  encodeComputeUnitLimit,
  encodeComputeUnitPrice,
  SOLANA_COMPUTE_BUDGET_INSTRUCTION,
} from "lib/solana/instructions";
import { retryUntilSolanaSlotReached } from "lib/solana/minContextSlot";
import { fetchSolanaRentExemptMinimums, SolanaMessageFeeCache } from "lib/solana/networkCosts";
import { fetchSolanaAccounts, getSolanaRpc, SolanaRpcForbiddenError } from "lib/solana/rpc";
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
import { bigMath } from "sdk/utils/bigmath";

import {
  decodeGmsolReferralCodeV2,
  decodeGmsolUserHeader,
  getGmsolReferralCodeAddress,
  REFERRAL_CODE_V2_ACCOUNT_SIZE,
  USER_HEADER_ACCOUNT_SIZE,
  type EncodedSolanaAccount,
} from "./decoders";

export const PREPARE_USER_DISCRIMINATOR = Uint8Array.from([190, 173, 143, 193, 139, 80, 231, 133]);
export const INITIALIZE_REFERRAL_CODE_DISCRIMINATOR = Uint8Array.from([79, 123, 26, 247, 241, 74, 176, 20]);
export const SET_REFERRER_DISCRIMINATOR = Uint8Array.from([115, 251, 55, 0, 166, 189, 25, 74]);

const MIN_SIMULATED_COMPUTE_UNITS = 50_000;
const DEFAULT_FALLBACK_COMPUTE_UNITS = 200_000;

export type GmsolReferralActionKind = "applyReferralCode" | "createReferralCode";

export class GmsolReferralUserFacingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GmsolReferralUserFacingError";
  }
}

type PendingReferralSubmission = {
  signature: string;
  lastValidBlockHeight: bigint;
  code: string;
};

const pendingReferralSubmissions = new Map<string, PendingReferralSubmission>();

export function clearPendingReferralSubmissionsForTest() {
  pendingReferralSubmissions.clear();
}

export function buildGmsolPrepareUserInstruction({
  owner,
  userPda,
  storeAddress = GMSOL_STORE_ADDRESS,
}: {
  owner: string;
  userPda: string;
  storeAddress?: string;
}): Instruction {
  return {
    programAddress: address(GMSOL_STORE_PROGRAM_ID),
    accounts: [
      { address: address(owner), role: AccountRole.WRITABLE_SIGNER },
      { address: address(storeAddress), role: AccountRole.READONLY },
      { address: address(userPda), role: AccountRole.WRITABLE },
      { address: address(SOLANA_SYSTEM_PROGRAM_ID), role: AccountRole.READONLY },
    ],
    data: PREPARE_USER_DISCRIMINATOR,
  };
}

function encodeCodeInstructionData(discriminator: Uint8Array, codeBytes: Uint8Array): Uint8Array {
  if (codeBytes.length !== SOLANA_REFERRAL_CODE_BYTE_LENGTH) {
    throw new Error(`Invalid referral code byte length: ${codeBytes.length}`);
  }
  const payload = new Uint8Array(discriminator.length + SOLANA_REFERRAL_CODE_BYTE_LENGTH);
  payload.set(discriminator, 0);
  payload.set(codeBytes, discriminator.length);
  return payload;
}

export function buildGmsolInitializeReferralCodeInstruction({
  owner,
  userPda,
  referralCodePda,
  codeBytes,
  storeAddress = GMSOL_STORE_ADDRESS,
}: {
  owner: string;
  userPda: string;
  referralCodePda: string;
  codeBytes: Uint8Array;
  storeAddress?: string;
}): Instruction {
  // Verified against gmsol_store IDL (`InitializeReferralCode`): owner, store, referral_code, user, system_program.
  return {
    programAddress: address(GMSOL_STORE_PROGRAM_ID),
    accounts: [
      { address: address(owner), role: AccountRole.WRITABLE_SIGNER },
      { address: address(storeAddress), role: AccountRole.READONLY },
      { address: address(referralCodePda), role: AccountRole.WRITABLE },
      { address: address(userPda), role: AccountRole.WRITABLE },
      { address: address(SOLANA_SYSTEM_PROGRAM_ID), role: AccountRole.READONLY },
    ],
    data: encodeCodeInstructionData(INITIALIZE_REFERRAL_CODE_DISCRIMINATOR, codeBytes),
  };
}

export function buildGmsolSetReferrerInstruction({
  owner,
  userPda,
  referralCodePda,
  referrerUserPda,
  codeBytes,
  storeAddress = GMSOL_STORE_ADDRESS,
}: {
  owner: string;
  userPda: string;
  referralCodePda: string;
  referrerUserPda: string;
  codeBytes: Uint8Array;
  storeAddress?: string;
}): Instruction {
  // Verified against gmsol_store IDL (`SetReferrer`): owner, store, user, referral_code, referrer_user.
  return {
    programAddress: address(GMSOL_STORE_PROGRAM_ID),
    accounts: [
      { address: address(owner), role: AccountRole.WRITABLE_SIGNER },
      { address: address(storeAddress), role: AccountRole.READONLY },
      { address: address(userPda), role: AccountRole.WRITABLE },
      { address: address(referralCodePda), role: AccountRole.READONLY },
      { address: address(referrerUserPda), role: AccountRole.WRITABLE },
    ],
    data: encodeCodeInstructionData(SET_REFERRER_DISCRIMINATOR, codeBytes),
  };
}

export type GmsolReferralRentSpec = {
  address: string;
  kind: "user" | "referralCode";
};

/**
 * Evaluates upfront SOL required for a Solana referral transaction:
 * wallet rent-exempt reserve + network fee + rent for newly created `UserHeader` / `ReferralCodeV2` accounts,
 * crediting any lamports already sitting on an uninitialized System-owned target PDA so rent is never double-counted.
 */
export function evaluateGmsolReferralSolBudget({
  walletLamports,
  networkFee,
  createdAccounts,
  existingAccountsByAddress,
  rent,
}: {
  walletLamports: bigint;
  networkFee: bigint;
  createdAccounts: readonly GmsolReferralRentSpec[];
  existingAccountsByAddress: ReadonlyMap<string, EncodedSolanaAccount | null>;
  rent: { wallet: bigint; user: bigint; referralCode: bigint };
}) {
  let accountRentLamports = 0n;
  const seen = new Set<string>();

  for (const spec of createdAccounts) {
    if (seen.has(spec.address)) continue;
    seen.add(spec.address);

    const existing = existingAccountsByAddress.get(spec.address) ?? null;
    const targetSize = spec.kind === "user" ? USER_HEADER_ACCOUNT_SIZE : REFERRAL_CODE_V2_ACCOUNT_SIZE;
    const targetRent = spec.kind === "user" ? rent.user : rent.referralCode;

    const isAlreadyInitialized =
      existing !== null &&
      existing.owner === GMSOL_STORE_PROGRAM_ID &&
      (existing.space ?? BigInt(targetSize)) >= BigInt(targetSize);
    if (isAlreadyInitialized) {
      continue;
    }

    if (
      existing !== null &&
      existing.owner === SOLANA_SYSTEM_PROGRAM_ID &&
      !existing.executable &&
      (existing.space ?? 0n) === 0n
    ) {
      const preFunded = existing.lamports ?? 0n;
      const credit = preFunded < targetRent ? preFunded : targetRent;
      accountRentLamports += targetRent - credit;
    } else {
      accountRentLamports += targetRent;
    }
  }

  const requiredLamports = rent.wallet + networkFee + accountRentLamports;
  return {
    walletLamports,
    networkFee,
    accountRentLamports,
    requiredLamports,
    isSufficient: walletLamports >= requiredLamports,
  };
}

export function compileGmsolReferralTransaction({
  owner,
  recentBlockhash,
  lastValidBlockHeight,
  computeUnits,
  needsPrepareUser,
  userPda,
  actionInstruction,
  computeUnitPriceMicroLamports = GMSOL_COMPUTE_UNIT_PRICE_MICRO_LAMPORTS,
}: {
  owner: string;
  recentBlockhash: string;
  lastValidBlockHeight: bigint;
  computeUnits: number;
  needsPrepareUser: boolean;
  userPda: string;
  actionInstruction: Instruction;
  computeUnitPriceMicroLamports?: bigint;
}): Uint8Array {
  const instructions: Instruction[] = [
    {
      programAddress: address(SOLANA_COMPUTE_BUDGET_PROGRAM_ID),
      data: encodeComputeUnitLimit(computeUnits),
    },
    {
      programAddress: address(SOLANA_COMPUTE_BUDGET_PROGRAM_ID),
      data: encodeComputeUnitPrice(computeUnitPriceMicroLamports),
    },
    ...(needsPrepareUser ? [buildGmsolPrepareUserInstruction({ owner, userPda })] : []),
    actionInstruction,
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

/**
 * Verifies the compiled unsigned v0 transaction strictly contains only expected ComputeBudget
 * and `gmsol-store` referral instructions with `owner` as sole signer and fee payer.
 */
export function validateGmsolReferralUnsignedTransaction({
  bytes,
  owner,
  recentBlockhash,
  lastValidBlockHeight,
  actionKind,
}: {
  bytes: Uint8Array;
  owner: string;
  recentBlockhash: string;
  lastValidBlockHeight: bigint;
  actionKind: GmsolReferralActionKind;
}) {
  const decoded = decodeGmsolTransaction(bytes, {
    owner,
    lookupTables: {},
    recentBlockhash,
    lastValidBlockHeight,
  });

  const instructions = decoded.message.instructions;
  requireGmsol(instructions.length >= 3 && instructions.length <= 4, "Unexpected referral instruction count");

  let sawAction = false;
  let sawPrepare = false;

  for (const ix of instructions) {
    if (ix.programAddress === SOLANA_COMPUTE_BUDGET_PROGRAM_ID) {
      const data = ix.data ? copySolanaBytes(ix.data) : new Uint8Array();
      requireGmsol(
        data[0] === SOLANA_COMPUTE_BUDGET_INSTRUCTION.setComputeUnitLimit ||
          data[0] === SOLANA_COMPUTE_BUDGET_INSTRUCTION.setComputeUnitPrice,
        "Unexpected ComputeBudget instruction"
      );
      continue;
    }

    requireGmsol(ix.programAddress === GMSOL_STORE_PROGRAM_ID, "Unexpected program in referral transaction");
    const data = ix.data ? copySolanaBytes(ix.data) : new Uint8Array();
    const disc = data.subarray(0, 8);

    if (isSameSolanaBytes(disc, PREPARE_USER_DISCRIMINATOR)) {
      requireGmsol(!sawPrepare && !sawAction && data.length === 8, "Unexpected prepare_user placement");
      requireGmsol(
        ix.accounts?.length === 4 &&
          ix.accounts[0]?.address === owner &&
          ix.accounts[1]?.address === GMSOL_STORE_ADDRESS,
        "Invalid prepare_user accounts"
      );
      sawPrepare = true;
      continue;
    }

    const expectedDisc =
      actionKind === "applyReferralCode" ? SET_REFERRER_DISCRIMINATOR : INITIALIZE_REFERRAL_CODE_DISCRIMINATOR;
    requireGmsol(
      !sawAction && data.length === 16 && isSameSolanaBytes(disc, expectedDisc),
      "Unexpected gmsol referral instruction"
    );
    requireGmsol(
      ix.accounts?.length === 5 &&
        ix.accounts[0]?.address === owner &&
        ix.accounts[1]?.address === GMSOL_STORE_ADDRESS,
      "Invalid gmsol referral instruction accounts"
    );
    sawAction = true;
  }

  requireGmsol(sawAction, "Missing gmsol referral action instruction");
}

function isWalletRejectionError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  if (code === 4001 || code === "ACTION_REJECTED") return true;
  const message = error instanceof Error ? error.message : String((error as { message?: unknown }).message ?? "");
  return /user rejected|rejected the request|user declined|user canceled|user cancelled|denied transaction signature/i.test(
    message
  );
}

function extractLogsFromError(error: unknown): readonly string[] | null {
  if (!error || typeof error !== "object") return null;
  const context = (error as { context?: { logs?: unknown }; data?: { logs?: unknown } }).context;
  if (Array.isArray(context?.logs)) {
    return context.logs.filter((line): line is string => typeof line === "string");
  }
  const data = (error as { data?: { logs?: unknown } }).data;
  if (Array.isArray(data?.logs)) {
    return data.logs.filter((line): line is string => typeof line === "string");
  }
  return null;
}

/**
 * Maps Solana referral transaction errors to localized user-facing messages.
 * Strictly maps `GmsolInsufficientSolError` to `"Insufficient SOL in your wallet for gas."`
 * without misclassifying contract errors, wallet rejections, timeouts, or RPC errors.
 */
export function formatGmsolReferralActionError(error: unknown): string {
  if (error instanceof GmsolInsufficientSolError) {
    return t`Insufficient SOL in your wallet for gas.`;
  }
  if (error instanceof GmsolReferralUserFacingError) {
    return error.message;
  }
  if (error instanceof SolanaWalletPromptTimeoutError) {
    return t`Wallet signature request timed out. Please try again.`;
  }
  if (isWalletRejectionError(error)) {
    return t`Transaction rejected in wallet`;
  }
  if (error instanceof SolanaRpcForbiddenError) {
    return t`Solana network request failed. Please try again.`;
  }

  const rawMessage = error instanceof Error ? error.message : String(error ?? "");
  if (/ReferralCodeHasBeenSet/i.test(rawMessage)) {
    return t`You already created a referral code`;
  }
  if (/ReferrerHasBeenSet/i.test(rawMessage)) {
    return t`A referral code is already applied to this wallet`;
  }
  if (/SelfReferral/i.test(rawMessage)) {
    return t`Own referral code not allowed`;
  }
  if (/MutualReferral/i.test(rawMessage)) {
    return t`Circular referral is not allowed`;
  }
  if (/ReferralCodeMismatched/i.test(rawMessage)) {
    return t`Referral code does not exist`;
  }
  if (/already in use/i.test(rawMessage) && /referral_code|Allocate: account/i.test(rawMessage)) {
    return t`Referral code already taken`;
  }

  return t`Failed to submit referral transaction. Please try again.`;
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

function getPendingKey(owner: string, actionKind: GmsolReferralActionKind) {
  return `${owner}:${actionKind}`;
}

export type GmsolReferralActionCallbacks = {
  onSent?: (signature: string) => void;
};

export type GmsolReferralActionResult = {
  signature?: string;
};

async function reconcilePendingReferralSubmission(
  owner: string,
  actionKind: GmsolReferralActionKind,
  requestedCode: string
): Promise<{ state: "confirmed_same_code"; signature: string } | { state: "clear" }> {
  const key = getPendingKey(owner, actionKind);
  const pending = pendingReferralSubmissions.get(key);
  if (!pending) {
    return { state: "clear" };
  }

  const rpc = getSolanaRpc();
  const abortSignal = AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS);
  const readStatus = () =>
    fetchSolanaSignatureStatus({
      rpc,
      signature: pending.signature as Signature,
      abortSignal,
    }).then(({ value }) => value[0]);

  const status = await readStatus();
  if (status && isSolanaStatusConfirmed(status)) {
    pendingReferralSubmissions.delete(key);
    return !status.err && pending.code === requestedCode
      ? { state: "confirmed_same_code", signature: pending.signature }
      : { state: "clear" };
  }

  const expired = await isSolanaTransactionExpired(
    pending.signature as Signature,
    pending.lastValidBlockHeight,
    abortSignal
  );
  if (expired) {
    const finalStatus = await readStatus();
    pendingReferralSubmissions.delete(key);
    if (finalStatus && isSolanaStatusConfirmed(finalStatus) && !finalStatus.err && pending.code === requestedCode) {
      return { state: "confirmed_same_code", signature: pending.signature };
    }
    return { state: "clear" };
  }

  throw new GmsolReferralUserFacingError(
    t`Your previous referral transaction is still confirming. Please wait before retrying.`
  );
}

function assertActiveSession(session: ActiveSolanaSession) {
  if (!getIsSolanaNetworkEnabled() || !solanaActiveSession.getIsCurrent(session)) {
    throw new GmsolReferralUserFacingError(t`Connected Solana wallet or network changed.`);
  }
}

function resolveSimulatedUnits(simulation: {
  err: SolanaTransactionError | null;
  unitsConsumed?: bigint | number;
  logs: readonly string[] | null;
}): number {
  if (simulation.err !== null) {
    const detail = JSON.stringify(simulation.err, (_, value) => (typeof value === "bigint" ? value.toString() : value));
    const fallback = new Error(
      `Solana simulation failed: ${detail}${simulation.logs?.length ? `\n${simulation.logs.join("\n")}` : ""}`
    );
    throw getGmsolTransactionFailure({ error: simulation.err, logs: simulation.logs }, fallback);
  }

  const rawUnits =
    simulation.unitsConsumed !== undefined ? Number(simulation.unitsConsumed) : DEFAULT_FALLBACK_COMPUTE_UNITS;
  return Math.min(Number(SOLANA_MAX_COMPUTE_UNITS), Math.max(MIN_SIMULATED_COMPUTE_UNITS, Math.ceil(rawUnits * 1.2)));
}

async function executeReferralTransaction({
  actionKind,
  code,
  onSent,
}: {
  actionKind: GmsolReferralActionKind;
  code: string;
  onSent?: (signature: string) => void;
}): Promise<GmsolReferralActionResult> {
  if (!getIsSolanaNetworkEnabled()) {
    throw new GmsolReferralUserFacingError(t`Solana network is disabled.`);
  }

  const trimmedCode = code.trim();
  const codeValidationError = getSolanaReferralCodeValidationError(trimmedCode);
  if (codeValidationError) {
    throw new GmsolReferralUserFacingError(codeValidationError);
  }
  const codeBytes = encodeSolanaReferralCodeBytes(trimmedCode);
  if (!codeBytes) {
    throw new GmsolReferralUserFacingError(t`Invalid referral code`);
  }

  const session = solanaActiveSession.getSession();
  const signTransaction = solanaActiveSession.getSigner();
  if (!session || !signTransaction) {
    throw new GmsolReferralUserFacingError(t`Connect a Solana wallet to continue.`);
  }
  const owner = session.owner;

  if (!(await fetchSolanaTradingEnabled())) {
    throw new GmsolReferralUserFacingError(t`Solana actions are currently disabled.`);
  }
  assertActiveSession(session);

  const pendingState = await reconcilePendingReferralSubmission(owner, actionKind, trimmedCode);
  if (pendingState.state === "confirmed_same_code") {
    return { signature: pendingState.signature };
  }
  assertActiveSession(session);

  const [userPda, referralCodePda] = await Promise.all([
    getGmsolUserAddress(owner),
    getGmsolReferralCodeAddress(codeBytes),
  ]);

  const [userAccount, referralCodeAccount] = await fetchSolanaAccounts([address(userPda), address(referralCodePda)]);
  assertActiveSession(session);

  const decodedUser = userAccount
    ? decodeGmsolUserHeader(userAccount, { owner, store: GMSOL_STORE_ADDRESS })
    : undefined;
  const needsPrepareUser = !decodedUser;

  let actionInstruction: Instruction;
  const createdAccounts: GmsolReferralRentSpec[] = needsPrepareUser ? [{ address: userPda, kind: "user" }] : [];

  if (actionKind === "applyReferralCode") {
    if (decodedUser?.referrer) {
      throw new GmsolReferralUserFacingError(t`A referral code is already applied to this wallet`);
    }
    if (!referralCodeAccount) {
      throw new GmsolReferralUserFacingError(t`Referral code does not exist`);
    }

    const decodedCode = decodeGmsolReferralCodeV2(referralCodeAccount, { store: GMSOL_STORE_ADDRESS });
    if (decodedCode.owner === owner) {
      throw new GmsolReferralUserFacingError(t`Own referral code not allowed`);
    }

    const referrerUserPda = await getGmsolUserAddress(decodedCode.owner);
    const [referrerUserAccount] = await fetchSolanaAccounts([address(referrerUserPda)]);
    assertActiveSession(session);

    const decodedReferrerUser = referrerUserAccount
      ? decodeGmsolUserHeader(referrerUserAccount, { owner: decodedCode.owner, store: GMSOL_STORE_ADDRESS })
      : undefined;
    if (!decodedReferrerUser) {
      throw new GmsolReferralUserFacingError(t`Referral code does not exist`);
    }
    if (decodedReferrerUser.referrer === owner) {
      throw new GmsolReferralUserFacingError(t`Circular referral is not allowed`);
    }

    actionInstruction = buildGmsolSetReferrerInstruction({
      owner,
      userPda,
      referralCodePda,
      referrerUserPda,
      codeBytes,
    });
  } else {
    if (decodedUser?.referralCodeAddress) {
      throw new GmsolReferralUserFacingError(t`You already created a referral code`);
    }
    if (referralCodeAccount) {
      throw new GmsolReferralUserFacingError(t`Referral code already taken`);
    }

    createdAccounts.push({ address: referralCodePda, kind: "referralCode" });
    actionInstruction = buildGmsolInitializeReferralCodeInstruction({
      owner,
      userPda,
      referralCodePda,
      codeBytes,
    });
  }

  const rpc = getSolanaRpc();
  const messageFees = new SolanaMessageFeeCache();

  const { context: lifetimeCtx, value: lifetime } = await rpc
    .getLatestBlockhash({ commitment: "confirmed" })
    .send(createRpcOptions());
  assertActiveSession(session);

  const minContextSlot = lifetimeCtx.slot;
  const maxCuBytes = compileGmsolReferralTransaction({
    owner,
    recentBlockhash: lifetime.blockhash,
    lastValidBlockHeight: lifetime.lastValidBlockHeight,
    computeUnits: Number(SOLANA_MAX_COMPUTE_UNITS),
    needsPrepareUser,
    userPda,
    actionInstruction,
  });

  const rentTargetAddresses = createdAccounts.map((spec) => spec.address);
  const accountsToQuery = [address(owner), ...rentTargetAddresses.map(address)];

  const [accountResponse, rent, estimatedFee] = await Promise.all([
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
      user: USER_HEADER_ACCOUNT_SIZE,
      referralCode: REFERRAL_CODE_V2_ACCOUNT_SIZE,
    }),
    messageFees.fetch(getMessageBase64(maxCuBytes), minContextSlot),
  ]);
  assertActiveSession(session);

  const walletLamports = accountResponse.value[0]?.lamports ?? 0n;
  const existingAccountsByAddress = new Map<string, EncodedSolanaAccount | null>();
  rentTargetAddresses.forEach((targetAddr, index) => {
    existingAccountsByAddress.set(targetAddr, accountResponse.value[index + 1] ?? null);
  });

  const networkFee = estimatedFee ?? estimateFallbackNetworkFee(Number(SOLANA_MAX_COMPUTE_UNITS));
  const preSimBudget = evaluateGmsolReferralSolBudget({
    walletLamports,
    networkFee,
    createdAccounts,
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

  const simTargetTx = getTransactionDecoder().decode(maxCuBytes);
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

  const sizedUnits = resolveSimulatedUnits({
    err: simulation.value.err,
    unitsConsumed: simulation.value.unitsConsumed,
    logs: simulation.value.logs,
  });

  const postWallet = simulation.value.accounts?.[0];
  if (postWallet && postWallet.lamports < rent.wallet) {
    throw new GmsolInsufficientSolError({
      budget: {
        simulatedWalletBalance: postWallet.lamports,
        requiredReserve: rent.wallet,
      },
    });
  }

  const finalBytes = compileGmsolReferralTransaction({
    owner,
    recentBlockhash: lifetime.blockhash,
    lastValidBlockHeight: lifetime.lastValidBlockHeight,
    computeUnits: sizedUnits,
    needsPrepareUser,
    userPda,
    actionInstruction,
  });

  validateGmsolReferralUnsignedTransaction({
    bytes: finalBytes,
    owner,
    recentBlockhash: lifetime.blockhash,
    lastValidBlockHeight: lifetime.lastValidBlockHeight,
    actionKind,
  });

  if (!(await fetchSolanaTradingEnabled())) {
    throw new GmsolReferralUserFacingError(t`Solana actions are currently disabled.`);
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
    throw new GmsolReferralUserFacingError(t`Invalid wallet signature.`);
  }

  const currentBlockHeight = await retryUntilSolanaSlotReached(() =>
    rpc.getBlockHeight({ commitment: "confirmed", minContextSlot }).send(createRpcOptions())
  );
  if (currentBlockHeight > lifetime.lastValidBlockHeight) {
    throw new GmsolReferralUserFacingError(t`Transaction expired before sending. Please try again.`);
  }

  const signature = getSignatureFromTransaction(signedTx);
  const wire = getBase64EncodedWireTransaction(signedTx);
  const pendingKey = getPendingKey(owner, actionKind);

  pendingReferralSubmissions.set(pendingKey, {
    signature,
    lastValidBlockHeight: lifetime.lastValidBlockHeight,
    code: trimmedCode,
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
      pendingReferralSubmissions.delete(pendingKey);
      const preflightLogs = extractLogsFromError(broadcastError);
      if (isSolanaInsufficientFunds({ error: broadcastError, logs: preflightLogs })) {
        throw new GmsolInsufficientSolError({
          transactionFailure: { error: broadcastError, logs: preflightLogs },
        });
      }
    }
    throw broadcastError;
  }

  onSent?.(signature);

  const confirmation = await waitForSolanaConfirmation({
    rpc,
    wire,
    signature,
    lastValidBlockHeight: lifetime.lastValidBlockHeight,
    shouldResend: () => getIsSolanaNetworkEnabled() && solanaActiveSession.getIsCurrent(session),
    fetchTradingEnabled: fetchSolanaTradingEnabled,
  });

  if (confirmation.status === "confirmed") {
    pendingReferralSubmissions.delete(pendingKey);
    return { signature };
  }

  if (confirmation.status === "failed") {
    pendingReferralSubmissions.delete(pendingKey);
    const failure: SolanaTransactionFailure = {
      error: confirmation.error,
      logs: confirmation.logs,
    };
    throw getGmsolTransactionFailure(
      failure,
      new Error(
        `Transaction failed: ${JSON.stringify(confirmation.error)}${confirmation.logs?.length ? `\n${confirmation.logs.join("\n")}` : ""}`
      )
    );
  }

  if (confirmation.status === "expired") {
    pendingReferralSubmissions.delete(pendingKey);
    throw new GmsolReferralUserFacingError(t`The transaction expired before confirmation. Nothing was executed.`);
  }

  // `timedOut`: outcome is uncertain — keep pendingReferralSubmissions entry so retries reconcile status first.
  throw new GmsolReferralUserFacingError(
    t`Transaction confirmation timed out. Please wait a moment for the network status to update before retrying.`
  );
}

/**
 * Rethrows with the localized message the toast shows, keeping the original error as `cause`
 * and reporting unexpected failures to metrics (not wallet rejections, low SOL or prechecks the user can fix).
 */
function toReferralActionError(error: unknown, actionKind: GmsolReferralActionKind): Error {
  const userFacingError = Object.assign(new Error(formatGmsolReferralActionError(error)), { cause: error });
  const isExpected =
    error instanceof GmsolReferralUserFacingError ||
    error instanceof GmsolInsufficientSolError ||
    isWalletRejectionError(error);

  if (!isExpected && error) {
    metrics.pushError(error as ErrorLike | string, `solana.referrals.${actionKind}`);
  }

  return userFacingError;
}

export async function applyGmsolReferralCode(
  code: string,
  callbacks?: GmsolReferralActionCallbacks
): Promise<GmsolReferralActionResult> {
  try {
    return await executeReferralTransaction({ actionKind: "applyReferralCode", code, onSent: callbacks?.onSent });
  } catch (error) {
    throw toReferralActionError(error, "applyReferralCode");
  }
}

export async function createGmsolReferralCode(
  code: string,
  callbacks?: GmsolReferralActionCallbacks
): Promise<GmsolReferralActionResult> {
  try {
    return await executeReferralTransaction({ actionKind: "createReferralCode", code, onSent: callbacks?.onSent });
  } catch (error) {
    throw toReferralActionError(error, "createReferralCode");
  }
}

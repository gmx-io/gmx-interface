import {
  address,
  getBase64EncodedWireTransaction,
  getCompiledTransactionMessageEncoder,
  getTransactionEncoder,
  type TransactionMessageBytes,
  getPublicKeyFromAddress,
  getSignatureFromTransaction,
  verifySignature,
} from "@solana/kit";

import { getIsSolanaNetworkEnabled } from "config/ab";
import { getSolanaRpcUrl } from "config/rpc";
import { SOLANA_RPC_TIMEOUT_MS } from "lib/solana/constants";
import { verifySolanaMainnet } from "lib/solana/mainnet";
import { retryUntilSolanaSlotReached } from "lib/solana/minContextSlot";
import { getSolanaRpc } from "lib/solana/rpc";
import {
  broadcastSolanaTransaction,
  getIsSolanaPreflightFailure,
  waitForSolanaConfirmation,
  withSolanaWalletPromptTimeout,
} from "lib/solana/sendSignedTransaction";

import { GmsolLiquidityError } from "./liquidityErrors";
import { fetchSolanaTradingEnabled } from "../fetchSolanaTradingEnabled";
import {
  clearGmsolLiquiditySubmission,
  confirmLiquidityRequest,
  getGmsolLiquiditySubmission,
  GmsolLiquidityPendingError,
  saveGmsolLiquiditySubmission,
} from "./liquiditySubmission";
import { poolHoldingsSlotTracker } from "./PoolHoldingsSlotTracker";
import type { prepareGmsolLiquidityTransactions } from "./prepareLiquidityTransactions";
import { requireLiquidity, validateGmsolLiquidityPlan } from "./validateLiquidityTransactions";
import { GmsolInsufficientSolError } from "../transactions/errors";
import { decodeGmsolTransaction } from "../transactions/validateTransaction";
import { validateGmsolWalletTransaction } from "../transactions/validateWalletTransaction";

type PreparedPlan = Awaited<ReturnType<typeof prepareGmsolLiquidityTransactions>>;
const options = () => ({ abortSignal: AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS) });

type SendLiquidityOptions = {
  plan: PreparedPlan;
  isCurrentSession: () => boolean;
  isIntentCurrent: () => boolean;
  signTransaction: (bytes: Uint8Array) => Promise<Uint8Array>;
  onProgress?: (progress: { stage: "simulating" | "signing" | "confirming"; signature?: string }) => void;
};

class GmsolLiquiditySender {
  readonly activeOwners = new Set<string>();

  /** Request confirmation means accepted by the program, not keeper execution or received LP tokens. */
  async send({ plan: input, isCurrentSession, isIntentCurrent, signTransaction, onProgress }: SendLiquidityOptions) {
    const plan = structuredClone(input);
    requireLiquidity(!this.activeOwners.has(plan.owner), "A pool transaction is already in progress");
    this.activeOwners.add(plan.owner);
    const assertSession = () =>
      requireLiquidity(
        getIsSolanaNetworkEnabled() && isCurrentSession() && isIntentCurrent(),
        "Solana wallet, network or pool quote changed"
      );
    const rpcUrl = getSolanaRpcUrl();
    const identity = {
      owner: plan.owner,
      request: plan.request,
      kind: plan.quote.kind,
      market: plan.quote.kind === "shift" ? plan.quote.params.from_market_token : plan.quote.params.market_token,
      toMarket: plan.quote.kind === "shift" ? plan.quote.params.to_market_token : undefined,
      glv:
        plan.quote.kind === "glvDeposit" || plan.quote.kind === "glvWithdrawal"
          ? plan.quote.params.glv_token
          : undefined,
    };
    try {
      const existing = getGmsolLiquiditySubmission(plan.owner);
      if (existing) throw new GmsolLiquidityPendingError(existing);
      const validated = await validateGmsolLiquidityPlan(plan);
      const rpc = getSolanaRpc();
      await verifySolanaMainnet(rpc);
      const original = validated.transaction;
      assertSession();
      if (!(await fetchSolanaTradingEnabled()))
        throw new GmsolLiquidityError("unavailable", "Solana trading is disabled");
      // Refresh the lifetime without rebuilding the SDK request nonce or reviewed instructions.
      const latest = await retryUntilSolanaSlotReached(() =>
        rpc.getLatestBlockhash({ commitment: "confirmed", minContextSlot: plan.blockhashSlot }).send(options())
      );
      plan.recentBlockhash = latest.value.blockhash;
      plan.lastValidBlockHeight = latest.value.lastValidBlockHeight;
      const confirmedSlot = latest.context.slot;
      const messageBytes = getCompiledTransactionMessageEncoder().encode({
        ...original.compiled,
        lifetimeToken: latest.value.blockhash,
      }) as TransactionMessageBytes;
      const bytes = Uint8Array.from(
        getTransactionEncoder().encode({ ...original.tx, messageBytes }) as unknown as Uint8Array
      );
      const { tx: transaction } = decodeGmsolTransaction(bytes, plan);
      onProgress?.({ stage: "simulating" });
      const simulate = async (signed: typeof transaction, sigVerify: boolean) => {
        const [simulation, height] = await Promise.all([
          rpc
            .simulateTransaction(getBase64EncodedWireTransaction(signed), {
              encoding: "base64",
              commitment: "confirmed",
              minContextSlot: confirmedSlot,
              sigVerify,
              replaceRecentBlockhash: false,
              accounts: { addresses: [address(plan.owner)], encoding: "base64" },
            })
            .send(options()),
          rpc.getBlockHeight({ commitment: "confirmed", minContextSlot: confirmedSlot }).send(options()),
        ]);
        if (height > plan.lastValidBlockHeight)
          throw new GmsolLiquidityError("expired", "Pool transaction expired; rebuild before signing");
        requireLiquidity(
          simulation.value.err === null,
          `Pool transaction simulation failed: ${JSON.stringify(simulation.value.err)}`
        );
        if (!simulation.value.accounts?.[0] || simulation.value.accounts[0].lamports < plan.funding.walletRent)
          throw new GmsolInsufficientSolError();
      };
      await simulate(transaction, false);
      assertSession();
      onProgress?.({ stage: "signing" });
      const signedBytes = await withSolanaWalletPromptTimeout(signTransaction(bytes.slice()));
      assertSession();
      const { transaction: signed } = validateGmsolWalletTransaction({
        originalBytes: bytes,
        signedBytes,
        plan,
      });
      const walletSignature = signed.signatures[address(plan.owner)];
      requireLiquidity(
        walletSignature &&
          (await verifySignature(
            await getPublicKeyFromAddress(address(plan.owner)),
            walletSignature,
            signed.messageBytes
          )),
        "Invalid pool wallet signature"
      );
      // Verify the actual signed bytes, including wallet-added assertions and live token balances.
      await simulate(signed, true);
      if (!(await fetchSolanaTradingEnabled()))
        throw new GmsolLiquidityError("unavailable", "Solana trading is disabled");
      assertSession();
      const signature = getSignatureFromTransaction(signed);
      const previous = getGmsolLiquiditySubmission(plan.owner);
      requireLiquidity(!previous, "Another pool transaction is pending");
      const submission = {
        broadcastSlot: confirmedSlot.toString(),
        identity,
        owner: plan.owner,
        request: plan.request,
        kind: "request" as const,
        signature,
        lastValidBlockHeight: plan.lastValidBlockHeight.toString(),
      };
      saveGmsolLiquiditySubmission(submission);
      onProgress?.({ stage: "confirming", signature });
      const wire = getBase64EncodedWireTransaction(signed);
      const broadcast = async () => {
        const sent = await broadcastSolanaTransaction({
          rpc,
          wire,
          minContextSlot: confirmedSlot,
          abortSignal: AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS),
        });
        requireLiquidity(sent === signature, "RPC returned an unexpected pool transaction signature");
      };
      try {
        await broadcast();
      } catch (error) {
        // A definite first-send preflight rejection never reached the network; timeouts remain pending.
        if (getIsSolanaPreflightFailure(error)) {
          clearGmsolLiquiditySubmission(plan.owner, plan.request);
          throw error;
        }
        // A transport failure can hide acceptance. Reconcile and resend identical signed bytes only.
      }
      // Transport owns same-signature resends and chain confirmation. Pools owns
      // the durable request record and subsequent keeper execution.
      const result = await waitForSolanaConfirmation({
        rpc,
        wire,
        signature,
        lastValidBlockHeight: plan.lastValidBlockHeight,
        fetchTradingEnabled: fetchSolanaTradingEnabled,
        shouldResend: () => {
          try {
            if (!getIsSolanaNetworkEnabled() || !isCurrentSession()) return false;
            const pending = getGmsolLiquiditySubmission(plan.owner);
            return pending?.request === plan.request && pending.signature === signature;
          } catch {
            return false;
          }
        },
      });
      const pending = getGmsolLiquiditySubmission(plan.owner);
      requireLiquidity(
        pending?.request === plan.request && pending.signature === signature,
        "Pending pool transaction record changed; reconcile before retrying"
      );
      if (result.status === "timedOut") throw new GmsolLiquidityPendingError(pending);
      if (result.status === "failed" || result.status === "expired") {
        clearGmsolLiquiditySubmission(plan.owner, plan.request);
        throw new GmsolLiquidityError(
          result.status === "failed" ? "failed" : "expired",
          result.status === "failed"
            ? "Pool transaction failed on chain"
            : "Pool transaction expired before confirmation"
        );
      }
      poolHoldingsSlotTracker.requireSlot(plan.owner, result.slot, rpcUrl);
      saveGmsolLiquiditySubmission(confirmLiquidityRequest(pending, result.slot));
      return { owner: plan.owner, request: plan.request, signature, slot: result.slot };
    } finally {
      this.activeOwners.delete(plan.owner);
    }
  }
}

const gmsolLiquiditySender = new GmsolLiquiditySender();
export function sendGmsolLiquidityTransactions(options: SendLiquidityOptions) {
  return gmsolLiquiditySender.send(options);
}

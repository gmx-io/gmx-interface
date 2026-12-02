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
import { GMSOL_STORE_PROGRAM_ID, SOLANA_SYSTEM_PROGRAM_ID } from "config/gmsol/program";
import { getSolanaRpcUrl } from "config/rpc";
import { SOLANA_RPC_TIMEOUT_MS } from "lib/solana/constants";
import { retryUntilSolanaSlotReached } from "lib/solana/minContextSlot";
import { getSolanaRpc } from "lib/solana/rpc";
import {
  broadcastSolanaTransaction,
  getIsSolanaPreflightFailure,
  waitForSolanaConfirmation,
  withSolanaWalletPromptTimeout,
} from "lib/solana/sendSignedTransaction";

import { fetchSolanaTradingEnabled } from "../fetchSolanaTradingEnabled";
import { decodeGmsolLiquidityInstruction, LiquidityInstructionReader } from "./decodeLiquidityInstruction";
import {
  clearGmsolLiquiditySubmission,
  getGmsolLiquiditySubmission,
  GmsolLiquidityPendingError,
  saveGmsolLiquiditySubmission,
} from "./liquiditySubmission";
import { poolHoldingsSlotTracker } from "./PoolHoldingsSlotTracker";
import type { prepareGmsolLiquidityTransactions } from "./prepareLiquidityTransactions";
import {
  decodeLiquidityTransaction,
  requireLiquidity,
  validateGmsolLiquidityPlan,
} from "./validateLiquidityTransactions";
import { validateGmsolLiquidityWalletTransaction } from "./validateLiquidityWalletTransaction";

type PreparedPlan = Awaited<ReturnType<typeof prepareGmsolLiquidityTransactions>>;
const options = () => ({ abortSignal: AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS) });

type SendLiquidityOptions = {
  plan: PreparedPlan;
  isCurrentSession: () => boolean;
  signTransaction: (bytes: Uint8Array) => Promise<Uint8Array>;
  onProgress?: (progress: { stage: "simulating" | "signing" | "confirming"; signature?: string }) => void;
};

class GmsolLiquiditySender {
  readonly activeOwners = new Set<string>();

  /** Request confirmation means accepted by the program, not keeper execution or received LP tokens. */
  async send({ plan: input, isCurrentSession, signTransaction, onProgress }: SendLiquidityOptions) {
    const plan = structuredClone(input);
    requireLiquidity(!this.activeOwners.has(plan.owner), "A pool transaction is already in progress");
    this.activeOwners.add(plan.owner);
    const assertSession = () =>
      requireLiquidity(
        getIsSolanaNetworkEnabled() && isCurrentSession(),
        "Solana wallet, network or pool quote changed"
      );
    const rpcUrl = getSolanaRpcUrl();
    let confirmedSlot = plan.blockhashSlot;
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
    const confirmedSignatures: string[] = [];
    let wrappedLamports = 0n;
    try {
      const existing = getGmsolLiquiditySubmission(plan.owner);
      if (existing) throw new GmsolLiquidityPendingError(existing);
      await validateGmsolLiquidityPlan(plan);
      const rpc = getSolanaRpc();
      requireLiquidity(
        (await rpc.getGenesisHash().send(options())) === "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
        "Solana liquidity RPC is not on Mainnet"
      );
      const candidates = plan.groups.flat();
      requireLiquidity(plan.funding.transactionCosts.length === candidates.length, "Missing pool funding budget");
      for (const [index, candidate] of candidates.entries()) {
        assertSession();
        requireLiquidity(await fetchSolanaTradingEnabled(), "Solana trading is disabled");
        // Refresh the lifetime without rebuilding the SDK request nonce or reviewed instructions.
        const original = decodeLiquidityTransaction(Uint8Array.from(candidate), input);
        const latest = await retryUntilSolanaSlotReached(() =>
          rpc.getLatestBlockhash({ commitment: "confirmed", minContextSlot: confirmedSlot }).send(options())
        );
        plan.recentBlockhash = latest.value.blockhash;
        plan.lastValidBlockHeight = latest.value.lastValidBlockHeight;
        confirmedSlot = latest.context.slot;
        const messageBytes = getCompiledTransactionMessageEncoder().encode({
          ...original.compiled,
          lifetimeToken: latest.value.blockhash,
        }) as TransactionMessageBytes;
        const bytes = Uint8Array.from(
          getTransactionEncoder().encode({ ...original.transaction, messageBytes }) as unknown as Uint8Array
        );
        const { transaction, message } = decodeLiquidityTransaction(bytes, plan);
        const createsRequest = message.instructions.some(
          (ix) =>
            ix.programAddress === GMSOL_STORE_PROGRAM_ID &&
            decodeGmsolLiquidityInstruction(
              Uint8Array.from(ix.data as unknown as Uint8Array),
              ix.accounts?.map((a) => a.address) ?? []
            ).name !== "prepare_user"
        );
        let ownWrapLamports = 0n;
        for (const ix of message.instructions) {
          if (ix.programAddress === SOLANA_SYSTEM_PROGRAM_ID) {
            const reader = new LiquidityInstructionReader(Uint8Array.from(ix.data as unknown as Uint8Array));
            reader.uint(4);
            ownWrapLamports += reader.uint(8);
          }
        }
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
          requireLiquidity(height <= plan.lastValidBlockHeight, "Pool transaction expired; rebuild before signing");
          requireLiquidity(
            simulation.value.err === null,
            `Pool transaction simulation failed: ${JSON.stringify(simulation.value.err)}`
          );
          requireLiquidity(
            simulation.value.accounts?.[0] &&
              simulation.value.accounts[0].lamports >=
                plan.funding.walletRent +
                  plan.funding.transactionCosts.slice(index + 1).reduce((total, cost) => total + cost, 0n),
            "Insufficient SOL after pool fees and account rent"
          );
        };
        await simulate(transaction, false);
        assertSession();
        onProgress?.({ stage: "signing" });
        const signedBytes = await withSolanaWalletPromptTimeout(signTransaction(bytes.slice()));
        assertSession();
        const { transaction: signed } = validateGmsolLiquidityWalletTransaction({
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
        requireLiquidity(await fetchSolanaTradingEnabled(), "Solana trading is disabled");
        assertSession();
        const signature = getSignatureFromTransaction(signed);
        const previous = getGmsolLiquiditySubmission(plan.owner);
        requireLiquidity(
          !previous || (!previous.signature && previous.request === plan.request),
          "Another pool transaction is pending"
        );
        saveGmsolLiquiditySubmission({
          identity,
          owner: plan.owner,
          request: plan.request,
          kind: createsRequest ? "request" : "prepare",
          signature,
          lastValidBlockHeight: plan.lastValidBlockHeight.toString(),
          confirmedSignatures: [...confirmedSignatures],
          wrappedLamports: wrappedLamports.toString(),
          ownWrapLamports: ownWrapLamports.toString(),
        });
        onProgress?.({ stage: "confirming", signature });
        const wire = getBase64EncodedWireTransaction(signed);
        const broadcast = async () => {
          const sent = await broadcastSolanaTransaction({ rpc, wire, minContextSlot: confirmedSlot });
          requireLiquidity(sent === signature, "RPC returned an unexpected pool transaction signature");
        };
        try {
          await broadcast();
        } catch (error) {
          // A definite first-send preflight rejection never reached the network; timeouts remain pending.
          if (getIsSolanaPreflightFailure(error)) {
            if (confirmedSignatures.length)
              saveGmsolLiquiditySubmission({
                identity,
                owner: plan.owner,
                request: plan.request,
                kind: "prepare",
                confirmedSignatures: [...confirmedSignatures],
                wrappedLamports: wrappedLamports.toString(),
              });
            else clearGmsolLiquiditySubmission(plan.owner, plan.request);
            throw error;
          }
          // A transport failure can hide acceptance. Reconcile and resend identical signed bytes only.
        }
        // Transport owns same-signature resends and chain confirmation. Pools owns
        // durable preparation/request records and subsequent keeper execution.
        const result = await waitForSolanaConfirmation({
          rpc,
          wire,
          signature,
          lastValidBlockHeight: plan.lastValidBlockHeight,
          shouldResend: () => {
            try {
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
          if (confirmedSignatures.length)
            saveGmsolLiquiditySubmission({
              identity,
              owner: plan.owner,
              request: plan.request,
              kind: "prepare",
              confirmedSignatures: [...confirmedSignatures],
              wrappedLamports: wrappedLamports.toString(),
            });
          else clearGmsolLiquiditySubmission(plan.owner, plan.request);
          throw new Error(
            result.status === "failed"
              ? "Pool transaction failed on chain"
              : "Pool transaction expired before confirmation"
          );
        }
        poolHoldingsSlotTracker.requireSlot(plan.owner, result.slot, rpcUrl);
        confirmedSlot = result.slot;
        confirmedSignatures.push(signature);
        wrappedLamports += ownWrapLamports;
        if (createsRequest)
          return { owner: plan.owner, request: plan.request, signature, slot: confirmedSlot, confirmedSignatures };
        saveGmsolLiquiditySubmission({
          identity,
          owner: plan.owner,
          request: plan.request,
          kind: "prepare",
          confirmedSignatures: [...confirmedSignatures],
          wrappedLamports: wrappedLamports.toString(),
        });
      }
      throw new Error("Pool request was not submitted");
    } finally {
      this.activeOwners.delete(plan.owner);
    }
  }
}

const gmsolLiquiditySender = new GmsolLiquiditySender();
export function sendGmsolLiquidityTransactions(options: SendLiquidityOptions) {
  return gmsolLiquiditySender.send(options);
}

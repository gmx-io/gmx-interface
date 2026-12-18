import { address, signature, getAddressDecoder, getBase58Encoder } from "@solana/kit";

import { GMSOL_STORE_ADDRESS, GMSOL_STORE_PROGRAM_ID } from "config/gmsol/program";
import { getSolanaRpcUrl } from "config/rpc";
import { SOLANA_RPC_TIMEOUT_MS } from "lib/solana/constants";
import { SolanaInstructionReader } from "lib/solana/instructionReader";
import { getSolanaRpc } from "lib/solana/rpc";

import { gmsolLiquidityPda } from "./liquidityAddresses";
import abi from "./liquidityLifecycleAbi.json";
import { requireLiquidity } from "./validateLiquidityTransactions";

export type GmsolLiquidityRequestIdentity = {
  owner: string;
  request: string;
  kind: keyof typeof abi;
  market: string;
  glv?: string;
  toMarket?: string;
};
const EVENT_IX_TAG = [228, 69, 165, 46, 81, 203, 154, 29];
const decodeAddress = (reader: SolanaInstructionReader) => getAddressDecoder().decode(reader.read(32));

// Anchor CPI events from the pinned IDL (7fe4008292ff). An absent account alone
// cannot distinguish execution, cancellation, an RPC lag or an unknown request.
export function decodeGmsolLiquidityRemovedEvent(data: Uint8Array, expected: GmsolLiquidityRequestIdentity) {
  if (!EVENT_IX_TAG.every((v, i) => data[i] === v) || !abi[expected.kind].event.every((v, i) => data[i + 8] === v))
    return undefined;
  const reader = new SolanaInstructionReader(data);
  reader.read(16);
  reader.read(16); // Action id and timestamp.
  const slot = reader.uint(8);
  const store = decodeAddress(reader);
  const request = decodeAddress(reader);
  const market = decodeAddress(reader);
  const glv = expected.kind === "glvDeposit" || expected.kind === "glvWithdrawal" ? decodeAddress(reader) : undefined;
  const owner = decodeAddress(reader);
  const state = reader.uint(1);
  const reasonLength = Number(reader.uint(4));
  const reason = new TextDecoder("utf-8", { fatal: true }).decode(reader.read(reasonLength));
  reader.end();
  if (
    store !== GMSOL_STORE_ADDRESS ||
    request !== expected.request ||
    owner !== expected.owner ||
    market !== expected.market ||
    glv !== expected.glv
  )
    return undefined;
  requireLiquidity(state === 1n || state === 2n, "Unexpected final Solana liquidity state");
  return { status: state === 1n ? ("completed" as const) : ("cancelled" as const), reason, slot };
}

class LiquidityHistoryProgress {
  private cursors = new Map<string, string>();

  get(key: string) {
    return this.cursors.get(key);
  }
  set(key: string, signature: string) {
    this.cursors.set(key, signature);
  }
  delete(key: string) {
    this.cursors.delete(key);
  }
}
const historyCursors = new LiquidityHistoryProgress();
const HISTORY_PAGE_SIZE = 20;
const MAX_HISTORY_TRANSACTIONS = 500;

export async function fetchGmsolLiquidityRequestOutcome(
  expected: GmsolLiquidityRequestIdentity,
  creationSignature?: string
) {
  const rpc = getSolanaRpc();
  const signal = AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS);
  const options = () => ({ abortSignal: signal });
  const historyKey = JSON.stringify([getSolanaRpcUrl(), expected, creationSignature]);
  let before = historyCursors.get(historyKey);
  const authority = await gmsolLiquidityPda("__event_authority", []);
  for (let count = 0; count < MAX_HISTORY_TRANSACTIONS; count += HISTORY_PAGE_SIZE) {
    signal.throwIfAborted();
    const signatures = await rpc
      .getSignaturesForAddress(address(expected.request), {
        commitment: "confirmed",
        limit: HISTORY_PAGE_SIZE,
        ...(before ? { before: signature(before) } : {}),
      })
      .send(options());
    let reachedCreation = false;
    for (const entry of signatures) {
      if (entry.signature === creationSignature) reachedCreation = true;
      if (entry.err !== null) {
        historyCursors.set(historyKey, entry.signature);
        continue;
      }
      const tx = await rpc
        .getTransaction(entry.signature, {
          encoding: "json",
          commitment: "confirmed",
          maxSupportedTransactionVersion: 0,
        })
        .send(options());
      if (!tx?.meta) {
        // A blocked scan must revisit the head so a newer keeper outcome can resolve it.
        historyCursors.delete(historyKey);
        return { status: "pending" as const, historyComplete: false };
      }
      if (tx.meta.err !== null) {
        historyCursors.set(historyKey, entry.signature);
        continue;
      }
      const accounts = [
        ...tx.transaction.message.accountKeys,
        ...(tx.meta.loadedAddresses?.writable ?? []),
        ...(tx.meta.loadedAddresses?.readonly ?? []),
      ];
      for (const group of tx.meta.innerInstructions ?? []) {
        for (const ix of group.instructions) {
          if (
            accounts[ix.programIdIndex] !== GMSOL_STORE_PROGRAM_ID ||
            ix.accounts.length !== 1 ||
            accounts[ix.accounts[0]] !== authority
          )
            continue;
          const event = decodeGmsolLiquidityRemovedEvent(
            Uint8Array.from(getBase58Encoder().encode(ix.data) as unknown as Uint8Array),
            expected
          );
          if (event) {
            historyCursors.delete(historyKey);
            return { ...event, signature: entry.signature };
          }
        }
      }
      historyCursors.set(historyKey, entry.signature);
      if (reachedCreation) break;
    }
    if (reachedCreation || !signatures.length || (!creationSignature && signatures.length < HISTORY_PAGE_SIZE)) {
      historyCursors.delete(historyKey);
      return creationSignature && !reachedCreation
        ? { status: "pending" as const, historyComplete: false }
        : { status: "pending" as const };
    }
    const next = signatures[signatures.length - 1].signature;
    if (next === before) return { status: "pending" as const, historyComplete: false };
    before = next;
    historyCursors.set(historyKey, before);
  }
  return { status: "pending" as const, historyComplete: false };
}

import {
  Address,
  createDefaultRpcTransport,
  createRpc,
  createSolanaRpcApi,
  DEFAULT_RPC_CONFIG,
  type Signature,
  type Slot,
  type SolanaRpcApi,
  type RpcTransport,
  isSolanaError,
  signature as toSignature,
  SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR,
} from "@solana/kit";

import { SOLANA_NETWORK_ID } from "config/chains";
import { getRpcProviders, getSolanaRpcUrl } from "config/rpc";
import { createAnySignal } from "lib/abortSignalHelpers";
import { DEFAULT_FALLBACK_TRACKER_CONFIG } from "lib/FallbackTracker/const";
import { FallbackTracker } from "lib/FallbackTracker/FallbackTracker";
import { NetworkStatusObserver } from "lib/FallbackTracker/NetworkStatusObserver";
import { registerRpcTracker } from "lib/rpc/registry";

const MAX_ACCOUNTS_PER_REQUEST = 100;
const SOLANA_ACCOUNT_BATCH_TIMEOUT_MS = 15_000;
const MAINNET_GENESIS_HASH = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";

// Kit 5 types only declare legacy/v0. Extend receipt reads for the v1 JSON returned
// by mainnet keepers; message construction and signing retain Kit's version limits.
type SolanaReceiptRpcApi = {
  getTransaction(
    signature: Signature,
    config: { encoding: "json"; commitment: "confirmed"; maxSupportedTransactionVersion: 1 }
  ): { meta: { logMessages: readonly string[] | null } | null } | null;
  getBlock(
    slot: Slot,
    config: {
      commitment: "confirmed";
      transactionDetails: "signatures";
      rewards: false;
      maxSupportedTransactionVersion: 1;
    }
  ): { signatures: readonly Signature[] } | null;
};

export function createSolanaRpcClient(transport: RpcTransport) {
  return createRpc({ api: createSolanaRpcApi<SolanaRpcApi & SolanaReceiptRpcApi>(DEFAULT_RPC_CONFIG), transport });
}

type SolanaRpcCheckResult = { responseTime: number; slot: bigint };

export type SolanaRpc = ReturnType<typeof getSolanaRpc>;

export class SolanaRpcForbiddenError extends Error {
  constructor(readonly method: string) {
    super(`Solana RPC ${method} returned 403`);
    this.name = "SolanaRpcForbiddenError";
  }
}

export function rethrowSolanaRpcForbidden(method: string) {
  return (error: unknown): never => {
    throw isSolanaError(error, SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR) && error.context.statusCode === 403
      ? new SolanaRpcForbiddenError(method)
      : error;
  };
}

export class SolanaRpcTracker {
  readonly params = { chainId: SOLANA_NETWORK_ID };
  readonly fallbackTracker: FallbackTracker<SolanaRpcCheckResult>;
  readonly endpoint = getSolanaRpcUrl();
  readonly rpc = createSolanaRpcClient(createDefaultRpcTransport({ url: this.endpoint }));
  genesisHash: string | undefined;

  constructor() {
    this.fallbackTracker = new FallbackTracker({
      ...DEFAULT_FALLBACK_TRACKER_CONFIG,
      trackSingleEndpoint: true,
      trackerKey: "RpcTracker.Solana",
      primary: this.endpoint,
      endpoints: [this.endpoint],
      networkStatusObserver: NetworkStatusObserver.getInstance(),
      checkEndpoint: (_endpoint, signal) => this.checkEndpoint(signal),
      selectNextPrimary: () => this.endpoint,
      selectNextFallbacks: () => [],
    });
  }

  get trackerKey() {
    return this.fallbackTracker.trackerKey;
  }

  getRpcConfig(endpoint: string) {
    return getRpcProviders(SOLANA_NETWORK_ID, "default").find((provider) => provider.url === endpoint);
  }

  async checkEndpoint(signal: AbortSignal): Promise<SolanaRpcCheckResult> {
    const start = Date.now();
    const [, slot] = await Promise.all([
      this.rpc
        .getGenesisHash()
        .send({ abortSignal: signal })
        .then((genesis) => {
          if (signal.aborted) return;
          this.genesisHash = genesis;
          this.assertMainnet();
        }),
      this.rpc.getSlot({ commitment: "confirmed" }).send({ abortSignal: signal }),
    ]);
    if (typeof slot !== "bigint" || slot < 0n) {
      throw new Error("Invalid Solana RPC slot");
    }
    return { responseTime: Date.now() - start, slot };
  }

  getRpc() {
    this.fallbackTracker.getCurrentEndpoints();
    this.assertMainnet();
    return this.rpc;
  }

  assertMainnet() {
    if (this.genesisHash !== undefined && this.genesisHash !== MAINNET_GENESIS_HASH) {
      throw new Error("Solana RPC is not on Mainnet");
    }
  }

  async fetchAccounts(addresses: readonly Address[]) {
    if (!addresses.length) return [];
    const rpc = this.getRpc();
    try {
      const batches = Array.from({ length: Math.ceil(addresses.length / MAX_ACCOUNTS_PER_REQUEST) }, (_, index) =>
        addresses.slice(index * MAX_ACCOUNTS_PER_REQUEST, (index + 1) * MAX_ACCOUNTS_PER_REQUEST)
      );
      const responses = await Promise.all(
        batches.map(async (batch) => {
          const { value } = await rpc
            .getMultipleAccounts(batch, { encoding: "base64", commitment: "confirmed" })
            .send({ abortSignal: AbortSignal.timeout(SOLANA_ACCOUNT_BATCH_TIMEOUT_MS) });
          if (value.length !== batch.length) {
            throw new Error("Solana RPC returned an incomplete account batch");
          }
          return value;
        })
      );
      // A probe may identify the wrong network while account requests are in flight.
      this.assertMainnet();
      return responses.flat();
    } catch (error) {
      this.fallbackTracker.reportFailure(this.endpoint);
      throw error;
    }
  }
}

let tracker: SolanaRpcTracker | undefined;

export function getSolanaRpcTracker() {
  if (!tracker) {
    tracker = new SolanaRpcTracker();
    registerRpcTracker(tracker);
  }
  return tracker;
}

export function getSolanaRpc() {
  return getSolanaRpcTracker().getRpc();
}

export function fetchSolanaTransaction({
  signature,
  signal,
  timeoutMs,
  rpc = getSolanaRpc(),
}: {
  signature: string;
  signal: AbortSignal;
  timeoutMs?: number;
  rpc?: SolanaRpc;
}) {
  return rpc
    .getTransaction(toSignature(signature), {
      encoding: "json",
      commitment: "confirmed",
      maxSupportedTransactionVersion: 1,
    })
    .send({ abortSignal: timeoutMs === undefined ? signal : createAnySignal([signal, AbortSignal.timeout(timeoutMs)]) })
    .catch(rethrowSolanaRpcForbidden("getTransaction"));
}

export function fetchSolanaAccounts(addresses: readonly Address[]) {
  return getSolanaRpcTracker().fetchAccounts(addresses);
}

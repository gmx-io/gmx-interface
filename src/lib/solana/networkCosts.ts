import type { TransactionMessageBytesBase64 } from "@solana/kit";

import { SOLANA_RPC_TIMEOUT_MS } from "./constants";
import { retryUntilSolanaSlotReached } from "./minContextSlot";
import { getSolanaRpc } from "./rpc";

const rentExemptMinimums = new Map<number, Promise<bigint>>();

export async function fetchSolanaRentExemptMinimums<K extends string>(sizes: Record<K, number>) {
  const entries = await Promise.all(
    (Object.entries(sizes) as [K, number][]).map(async ([key, size]) => {
      const lamports = await loadCached({
        cache: rentExemptMinimums,
        key: size,
        load: () =>
          getSolanaRpc()
            .getMinimumBalanceForRentExemption(BigInt(size), { commitment: "confirmed" })
            .send({ abortSignal: AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS) }),
        isFinal: () => true,
      });
      return [key, lamports] as const;
    })
  );
  return Object.fromEntries(entries) as Record<K, bigint>;
}

export class SolanaMessageFeeCache {
  private minContextSlot: bigint | undefined;
  private messageFees: Map<TransactionMessageBytesBase64, Promise<bigint | null>> | undefined;

  /** Null while the RPC does not know the message's blockhash, which is not cached. */
  fetch(message: TransactionMessageBytesBase64, minContextSlot: bigint | undefined) {
    if (!this.messageFees || this.minContextSlot !== minContextSlot) {
      this.minContextSlot = minContextSlot;
      this.messageFees = new Map();
    }
    return loadCached({
      cache: this.messageFees,
      key: message,
      load: async () =>
        (
          await retryUntilSolanaSlotReached(() =>
            getSolanaRpc()
              .getFeeForMessage(message, { commitment: "confirmed", minContextSlot })
              .send({ abortSignal: AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS) })
          )
        ).value,
      isFinal: (fee) => fee !== null,
    });
  }
}

function loadCached<K, V>({
  cache,
  key,
  load,
  isFinal,
}: {
  cache: Map<K, Promise<V>>;
  key: K;
  load: () => Promise<V>;
  isFinal: (value: V) => boolean;
}) {
  let value = cache.get(key);
  if (!value) {
    value = load();
    cache.set(key, value);
    value.then(
      (result) => !isFinal(result) && cache.delete(key),
      () => cache.delete(key)
    );
  }
  return value;
}

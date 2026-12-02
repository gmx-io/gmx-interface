import type { TransactionMessageBytesBase64 } from "@solana/kit";

import { SOLANA_RPC_TIMEOUT_MS } from "./constants";
import { retryUntilSolanaSlotReached } from "./minContextSlot";
import { getSolanaRpc } from "./rpc";

class SolanaNetworkCosts {
  private readonly rentExemptMinimums = new Map<number, Promise<bigint>>();
  private readonly messageFees = new Map<string, Promise<bigint | null>>();

  async fetchRentExemptMinimums<K extends string>(sizes: Record<K, number>) {
    const entries = await Promise.all(
      (Object.entries(sizes) as [K, number][]).map(async ([key, size]) => {
        const lamports = await this.loadCached({
          cache: this.rentExemptMinimums,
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

  /** Null while the RPC does not know the message's blockhash, which is not cached. */
  fetchMessageFee(message: TransactionMessageBytesBase64, minContextSlot: bigint | undefined) {
    return this.loadCached({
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

  loadCached<K, V>({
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
}

const solanaNetworkCosts = new SolanaNetworkCosts();

export function fetchSolanaRentExemptMinimums<K extends string>(sizes: Record<K, number>) {
  return solanaNetworkCosts.fetchRentExemptMinimums(sizes);
}

export function fetchSolanaMessageFee(message: TransactionMessageBytesBase64, minContextSlot: bigint | undefined) {
  return solanaNetworkCosts.fetchMessageFee(message, minContextSlot);
}

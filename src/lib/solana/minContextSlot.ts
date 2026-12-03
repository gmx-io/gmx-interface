import { isSolanaError, SOLANA_ERROR__JSON_RPC__SERVER_ERROR_MIN_CONTEXT_SLOT_NOT_REACHED } from "@solana/kit";

import { sleep, sleepWithSignal } from "lib/sleep";

const RETRIES = 4;
const RETRY_DELAY_MS = 500;

export function getIsSolanaSlotNotReached(error: unknown) {
  return isSolanaError(error, SOLANA_ERROR__JSON_RPC__SERVER_ERROR_MIN_CONTEXT_SLOT_NOT_REACHED);
}

export async function retryUntilSolanaSlotReached<T>(request: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  for (let retry = 0; ; retry++) {
    signal?.throwIfAborted();
    try {
      return await request();
    } catch (error) {
      if (retry === RETRIES || !getIsSolanaSlotNotReached(error)) {
        throw error;
      }
      if (signal) await sleepWithSignal(RETRY_DELAY_MS, signal);
      else await sleep(RETRY_DELAY_MS);
    }
  }
}

import { HttpError } from "sdk/utils/http/http";

import type { GmsolSlotted } from "./fetchGmsolAccountAtSlot";

type AccountSlots = {
  acceptedSlot?: number;
  acceptedData?: unknown;
  requiredSlot?: number;
  requiredAt?: number;
  error?: Error;
};

// A stopped index answers floor reads the same way, so past this window they count as errors, not catching up.
const INDEX_CATCH_UP_MS = 60_000;

function isIndexBehindFloor(error: unknown) {
  return (
    error instanceof HttpError &&
    ((error.statusCode === 503 && error.code === "SLOT_NOT_REACHED") ||
      (error.statusCode === 429 && error.code === "BUSY"))
  );
}

export function getAcceptedGmsolSnapshot<T>({
  requestedSlot,
  floor,
  responseSlot,
  response,
}: {
  requestedSlot: number | undefined;
  floor: number | undefined;
  responseSlot: number | undefined;
  response: T;
}): { slot: number; data: T } | undefined {
  if (responseSlot === undefined) {
    throw new Error("Missing or invalid X-Solana-Slot response header");
  }

  if (requestedSlot !== undefined && responseSlot < requestedSlot) {
    throw new Error("Solana response slot is older than the requested context slot");
  }

  return floor !== undefined && responseSlot < floor ? undefined : { slot: responseSlot, data: response };
}

export class GmsolAccountSlotTracker {
  slots = new Map<string, AccountSlots>();
  listeners = new Set<() => void>();
  readsInFlight = new Map<string, Set<Promise<unknown>>>();

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  notify() {
    this.listeners.forEach((listener) => listener());
  }

  getMinContextSlot(key: string) {
    const state = this.slots.get(key);
    if (state?.acceptedSlot === undefined) return state?.requiredSlot;
    return Math.max(state.acceptedSlot, state.requiredSlot ?? 0);
  }

  isSyncing(key: string | undefined) {
    const state = key ? this.slots.get(key) : undefined;
    return state?.requiredSlot !== undefined && (state.acceptedSlot ?? -1) < state.requiredSlot;
  }

  getError(key: string | undefined) {
    return key ? this.slots.get(key)?.error : undefined;
  }

  fail(key: string, error: unknown) {
    this.slots.set(key, { ...this.slots.get(key), error: error instanceof Error ? error : new Error(String(error)) });
    this.notify();
  }

  requireSlot(key: string, slot: number) {
    const state = this.slots.get(key);
    if (state?.requiredSlot !== undefined && state.requiredSlot >= slot) return;
    this.slots.set(key, { ...state, requiredSlot: slot, requiredAt: Date.now() });
    this.notify();
  }

  isCatchingUp(key: string) {
    const requiredAt = this.slots.get(key)?.requiredAt;
    return this.isSyncing(key) && requiredAt !== undefined && Date.now() - requiredAt <= INDEX_CATCH_UP_MS;
  }

  async acceptsNewerSlotInFlight(key: string) {
    const acceptedSlot = this.slots.get(key)?.acceptedSlot;
    await Promise.allSettled(this.readsInFlight.get(key) ?? []);
    return this.slots.get(key)?.acceptedSlot !== acceptedSlot;
  }

  // A response below its requested slot is invalid; one below only the raised floor cannot replace accepted data.
  read<T>(key: string, fetchSnapshot: (minContextSlot: number | undefined) => Promise<GmsolSlotted<T>>): Promise<T> {
    let reading: Promise<T>;
    try {
      const requestedSlot = this.getMinContextSlot(key);
      reading = fetchSnapshot(requestedSlot)
        .then(
          (response) => ({ response }),
          (error: unknown) => ({ error })
        )
        .then((settled) => {
          const state = this.slots.get(key);
          const floor = this.getMinContextSlot(key);
          const kept = state?.acceptedSlot === undefined ? undefined : { data: state.acceptedData as T };
          try {
            if ("error" in settled) {
              if (kept && floor !== undefined && (requestedSlot === undefined || requestedSlot < floor))
                return kept.data;
              if (kept && this.isCatchingUp(key) && isIndexBehindFloor(settled.error)) {
                if (state?.error) {
                  this.slots.set(key, { ...state, error: undefined });
                  this.notify();
                }
                return kept.data;
              }
              throw settled.error;
            }
            const { slot, data } = settled.response;
            const next = getAcceptedGmsolSnapshot({ requestedSlot, floor, responseSlot: slot, response: data });
            if (!next) return kept ? kept.data : data;
            this.slots.set(key, { ...state, acceptedSlot: next.slot, acceptedData: next.data, error: undefined });
            this.notify();
            return next.data;
          } catch (error) {
            this.fail(key, error);
            throw error;
          }
        });
    } catch (error) {
      reading = Promise.reject(error);
    }
    const reads = this.readsInFlight.get(key) ?? new Set<Promise<unknown>>();
    this.readsInFlight.set(key, reads.add(reading));
    return reading.finally(() => reads.delete(reading));
  }
}

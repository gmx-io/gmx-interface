import { SOLANA_NETWORK_ID } from "config/chains";
import { getSolanaRpcUrl } from "config/rpc";

import type { GmsolPoolHoldings } from "./fetchPoolHoldings";

type HoldingsState = { floor: bigint; accepted?: GmsolPoolHoldings; error?: Error };

// Unlike view state, the floor survives remounts and reloads after pending is cleared.
export class PoolHoldingsSlotTracker {
  private states = new Map<string, HoldingsState>();
  private executionFloors = new Map<string, bigint>();
  private listeners = new Set<() => void>();
  private version = 0;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  getVersion = () => this.version;

  private key(owner: string, rpcUrl: string) {
    return `gmsol-pool-holdings-slot:${SOLANA_NETWORK_ID}:${rpcUrl}:${owner}`;
  }
  private notify() {
    this.version++;
    this.listeners.forEach((listener) => listener());
  }
  private getState(key: string) {
    const state = this.states.get(key) ?? { floor: 0n };
    this.states.set(key, state);
    return state;
  }
  private load(key: string) {
    const stored = localStorage.getItem(key);
    if (stored !== null && !/^\d+$/.test(stored)) throw new Error("Invalid Solana pool holdings slot");
    const state = this.getState(key);
    const floor = stored === null ? 0n : BigInt(stored);
    if (floor > state.floor) {
      state.floor = floor;
      if (state.accepted && state.accepted.minSlot < floor) state.accepted = undefined;
    }
    this.states.set(key, state);
    return state;
  }
  private persist(key: string, state: HoldingsState) {
    localStorage.setItem(key, state.floor.toString());
    if (localStorage.getItem(key) !== state.floor.toString())
      throw new Error("Unable to retain Solana pool holdings slot");
  }
  requireSlot(owner: string, slot: bigint, rpcUrl = getSolanaRpcUrl()) {
    const key = this.key(owner, rpcUrl);
    const state = this.getState(key);
    const executionFloor = this.getRequiredSlot(owner, rpcUrl);
    const nextExecutionFloor = slot > executionFloor ? slot : executionFloor;
    this.executionFloors.set(key, nextExecutionFloor);
    if (slot > state.floor) {
      state.floor = slot;
      state.error = undefined;
    }
    if (state.accepted && state.accepted.minSlot < slot) state.accepted = undefined;
    this.notify();
    // Failure keeps the in-memory floor and must prevent clearing the durable request.
    this.load(key);
    this.persist(key, state);
    localStorage.setItem(`${key}:execution`, nextExecutionFloor.toString());
    if (localStorage.getItem(`${key}:execution`) !== nextExecutionFloor.toString())
      throw new Error("Unable to retain Solana pool execution slot");
  }
  getRequiredSlot(owner: string, rpcUrl: string) {
    try {
      const key = this.key(owner, rpcUrl);
      const stored = localStorage.getItem(`${key}:execution`);
      if (stored !== null && !/^\d+$/.test(stored)) throw new Error("Invalid Solana pool execution slot");
      // Migrate the old combined watermark once. Ordinary holdings polls must
      // not keep invalidating independent valuation and payment snapshots.
      const previous = this.executionFloors.get(key) ?? (stored === null ? this.load(key).floor : 0n);
      const floor = stored === null ? previous : BigInt(stored) > previous ? BigInt(stored) : previous;
      this.executionFloors.set(key, floor);
      return floor;
    } catch (error) {
      const state = this.getState(this.key(owner, rpcUrl));
      state.error = error instanceof Error ? error : new Error(String(error));
      throw error;
    }
  }
  getError(owner: string, rpcUrl: string) {
    return this.states.get(this.key(owner, rpcUrl))?.error;
  }
  isCurrent(owner: string, rpcUrl: string, data: GmsolPoolHoldings | undefined) {
    const accepted = this.states.get(this.key(owner, rpcUrl))?.accepted;
    // SWR may retain the previous object when two responses are deeply equal.
    return (
      data !== undefined &&
      accepted !== undefined &&
      data.minSlot === accepted.minSlot &&
      data.maxSlot === accepted.maxSlot
    );
  }
  async read(owner: string, rpcUrl: string, fetchSnapshot: (minContextSlot: bigint) => Promise<GmsolPoolHoldings>) {
    const key = this.key(owner, rpcUrl);
    const state = this.getState(key);
    try {
      this.load(key);
      const snapshot = await fetchSnapshot(state.floor);
      // A confirmation or another read can raise the floor while this RPC request is in flight.
      this.load(key);
      if (snapshot.minSlot < state.floor || snapshot.maxSlot < snapshot.minSlot)
        throw new Error("Solana pool holdings have not reached the required slot");
      state.floor = snapshot.maxSlot;
      state.accepted = snapshot;
      state.error = undefined;
      this.persist(key, state);
      this.notify();
      return snapshot;
    } catch (error) {
      state.accepted = undefined;
      state.error = error instanceof Error ? error : new Error(String(error));
      this.notify();
      throw error;
    }
  }
}

export const poolHoldingsSlotTracker = new PoolHoldingsSlotTracker();

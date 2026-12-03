import { address, getAddressEncoder, getBase58Decoder } from "@solana/kit";
import { afterEach, expect, it, vi } from "vitest";

import { GMSOL_MARKETS } from "config/gmsol/markets";
import { GMSOL_STORE_ADDRESS, GMSOL_STORE_PROGRAM_ID } from "config/gmsol/program";
import { getSolanaRpcUrl } from "config/rpc";
import { getSolanaRpc } from "lib/solana/rpc";

import { gmsolLiquidityPda } from "../liquidityAddresses";
import abi from "../liquidityLifecycleAbi.json";
import { LiquidityOperations } from "../liquidityOperations";
import { getGmsolLiquiditySubmission, saveGmsolLiquiditySubmission } from "../liquiditySubmission";
import { PoolHoldingsSlotTracker } from "../PoolHoldingsSlotTracker";
import {
  decodeGmsolLiquidityRemovedEvent,
  fetchGmsolLiquidityRequestOutcome,
  type GmsolLiquidityRequestIdentity,
} from "../trackLiquidityRequest";

vi.mock("config/ab", () => ({ getIsSolanaNetworkEnabled: () => true }));
vi.mock("lib/solana/rpc", () => ({ getSolanaRpc: vi.fn() }));
const request = "CTDLvGGXnoxvqLyTpGzdGLg9pD6JexKxKXSV8tqqo8bN";
const market = "So11111111111111111111111111111111111111112";
const encode = (value: string) => Array.from(getAddressEncoder().encode(address(value)) as unknown as Uint8Array);
function event(expected: GmsolLiquidityRequestIdentity, state: number, reason = "", slot = 42) {
  const text = new TextEncoder().encode(reason);
  return Uint8Array.from([
    228,
    69,
    165,
    46,
    81,
    203,
    154,
    29,
    ...abi[expected.kind].event,
    ...new Uint8Array(16),
    slot,
    ...new Uint8Array(7),
    ...encode(GMSOL_STORE_ADDRESS),
    ...encode(expected.request),
    ...encode(expected.market),
    ...(expected.glv ? encode(expected.glv) : []),
    ...encode(expected.owner),
    state,
    text.length,
    0,
    0,
    0,
    ...text,
  ]);
}
it.each(["deposit", "withdrawal", "glvDeposit", "glvWithdrawal", "shift"] as const)(
  "decodes the pinned %s removal event and distinguishes execution from cancellation",
  (kind) => {
    const expected = {
      owner: request,
      request,
      market,
      kind,
      toMarket: kind === "shift" ? request : undefined,
      glv: kind.startsWith("glv") ? market : undefined,
    };
    expect(decodeGmsolLiquidityRemovedEvent(event(expected, 1), expected)).toEqual({
      status: "completed",
      reason: "",
      slot: 42n,
    });
    expect(decodeGmsolLiquidityRemovedEvent(event(expected, 2, "Slippage"), expected)).toEqual({
      status: "cancelled",
      reason: "Slippage",
      slot: 42n,
    });
    expect(decodeGmsolLiquidityRemovedEvent(event(expected, 1), { ...expected, owner: market })).toBeUndefined();
    expect(decodeGmsolLiquidityRemovedEvent(event(expected, 1), { ...expected, request: market })).toBeUndefined();
    const changed = event(expected, 1);
    changed[0]++;
    expect(decodeGmsolLiquidityRemovedEvent(changed, expected)).toBeUndefined();
    expect(() => decodeGmsolLiquidityRemovedEvent(event(expected, 0), expected)).toThrow(/final/);
    expect(() => decodeGmsolLiquidityRemovedEvent(event(expected, 1).slice(0, -1), expected)).toThrow(/Truncated/);
  }
);

it("requires a successful transaction and the store event-authority CPI before reporting execution", async () => {
  const expected = { owner: request, request, market, kind: "deposit" as const };
  const authority = await gmsolLiquidityPda("__event_authority", []);
  const ix = { programIdIndex: 0, accounts: [1], data: getBase58Decoder().decode(event(expected, 1)) };
  const transaction = {
    transaction: { message: { accountKeys: [GMSOL_STORE_PROGRAM_ID, authority, market] } },
    meta: { err: null, innerInstructions: [{ instructions: [ix] }] },
  };
  const readTx = vi.fn().mockReturnValue({ send: vi.fn().mockResolvedValue(transaction) });
  const signatures = vi.fn().mockResolvedValue([{ signature: "keeper", err: null }]);
  vi.mocked(getSolanaRpc).mockReturnValue({
    getSignaturesForAddress: () => ({ send: signatures }),
    getTransaction: readTx,
  } as unknown as ReturnType<typeof getSolanaRpc>);
  expect(await fetchGmsolLiquidityRequestOutcome(expected)).toMatchObject({ status: "completed", signature: "keeper" });
  transaction.meta.err = { InstructionError: [0, "InvalidArgument"] } as never;
  expect(await fetchGmsolLiquidityRequestOutcome(expected)).toEqual({ status: "pending" });
  transaction.meta.err = null;
  ix.programIdIndex = 2;
  expect(await fetchGmsolLiquidityRequestOutcome(expected)).toEqual({ status: "pending" });
  ix.programIdIndex = 0;
  ix.accounts = [2];
  expect(await fetchGmsolLiquidityRequestOutcome(expected)).toEqual({ status: "pending" });
  ix.accounts = [1];
  signatures.mockResolvedValue([{ signature: "failed", err: {} }]);
  readTx.mockClear();
  expect(await fetchGmsolLiquidityRequestOutcome(expected)).toEqual({ status: "pending" });
  expect(readTx).not.toHaveBeenCalled();
  signatures.mockResolvedValue([]);
  expect(await fetchGmsolLiquidityRequestOutcome(expected)).toEqual({ status: "pending" });
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  localStorage.clear();
});

it.each([1, 2])(
  "keeps request state after its view unsubscribes and clears it only for keeper outcome %s",
  async (state) => {
    vi.useFakeTimers();
    const identity = { owner: request, request, market, kind: "deposit" as const };
    const signature = getBase58Decoder().decode(new Uint8Array(64).fill(7));
    const keeper = getBase58Decoder().decode(new Uint8Array(64).fill(8));
    saveGmsolLiquiditySubmission({
      identity,
      owner: request,
      request,
      kind: "request",
      signature,
      lastValidBlockHeight: "150",
      confirmedSignatures: [],
      wrappedLamports: "0",
    });
    const authority = await gmsolLiquidityPda("__event_authority", []);
    const signatures = vi.fn().mockResolvedValue([]);
    vi.mocked(getSolanaRpc).mockReturnValue({
      getSignatureStatuses: () => ({
        send: async () => ({ value: [{ slot: 200n, err: null, confirmationStatus: "confirmed" }] }),
      }),
      getSignaturesForAddress: () => ({ send: signatures }),
      getTransaction: () => ({
        send: async () => ({
          transaction: { message: { accountKeys: [GMSOL_STORE_PROGRAM_ID, authority] } },
          meta: {
            err: null,
            innerInstructions: [
              {
                instructions: [
                  {
                    programIdIndex: 0,
                    accounts: [1],
                    data: getBase58Decoder().decode(event(identity, state, state === 2 ? "Slippage" : "", 242)),
                  },
                ],
              },
            ],
          },
        }),
      }),
    } as unknown as ReturnType<typeof getSolanaRpc>);
    const runtime = new LiquidityOperations();
    const refresh = vi.fn().mockRejectedValue(new Error("RPC offline"));
    const unsubscribe = runtime.subscribe(() => undefined);
    runtime.restore(request, refresh);
    unsubscribe();
    await vi.advanceTimersByTimeAsync(5000);
    await vi.waitFor(() => expect(runtime.get(request).stage).toBe("executionPending"));
    expect(getGmsolLiquiditySubmission(request)?.signature).toBe(signature);
    signatures.mockResolvedValue([
      { signature: keeper, err: null },
      { signature, err: null },
    ]);
    const setItem = localStorage.setItem.bind(localStorage);
    const storage = vi.spyOn(localStorage, "setItem").mockImplementation((key, value) => {
      if (key.startsWith("gmsol-pool-holdings-slot:") && value === "242") throw new Error("Storage unavailable");
      setItem(key, value);
    });
    try {
      await vi.advanceTimersByTimeAsync(5000);
      expect(getGmsolLiquiditySubmission(request)?.signature).toBe(signature);
      expect(runtime.get(request).stage).toBe("executionPending");
    } finally {
      storage.mockRestore();
    }
    await vi.advanceTimersByTimeAsync(5000);
    await vi.waitFor(() => expect(runtime.get(request).stage).toBe(state === 1 ? "completed" : "cancelled"));
    expect(runtime.get(request)).toMatchObject({
      stage: state === 1 ? "completed" : "cancelled",
      submission: undefined,
      terminalSignature: keeper,
      creationSignature: signature,
      terminalIdentity: identity,
    });
    expect(runtime.get(request).error).toContain("could not be refreshed");
    expect(getGmsolLiquiditySubmission(request)).toBeUndefined();
    // A new runtime after reload must still reject a balance older than keeper execution.
    const restored = new PoolHoldingsSlotTracker();
    await expect(
      restored.read(request, getSolanaRpcUrl(), async (floor) => {
        expect(floor).toBe(242n);
        return { tokens: {}, minSlot: 241n, maxSlot: 241n };
      })
    ).rejects.toThrow("required slot");
  }
);

it("restores confirmed setup without assuming the financial request executed or losing wrapped SOL", async () => {
  vi.useFakeTimers();
  const signature = getBase58Decoder().decode(new Uint8Array(64).fill(7));
  saveGmsolLiquiditySubmission({
    owner: request,
    request,
    kind: "prepare",
    signature,
    confirmedSignatures: [],
    wrappedLamports: "100",
    ownWrapLamports: "200",
  });
  vi.mocked(getSolanaRpc).mockReturnValue({
    getSignatureStatuses: () => ({
      send: async () => ({ value: [{ slot: 200n, err: null, confirmationStatus: "confirmed" }] }),
    }),
  } as unknown as ReturnType<typeof getSolanaRpc>);
  const runtime = new LiquidityOperations();
  runtime.restore(request, async () => undefined);
  await vi.advanceTimersByTimeAsync(5000);
  await vi.waitFor(() => expect(runtime.get(request)).toMatchObject({ stage: "prepared", error: undefined }));
  expect(runtime.get(request)).toMatchObject({
    stage: "prepared",
    submission: {
      wrappedLamports: "300",
      confirmedSignatures: [signature],
    },
  });
  expect(runtime.get(request).submission?.signature).toBeUndefined();
  const remounted = new LiquidityOperations();
  remounted.restore(request, async () => undefined);
  expect(remounted.get(request).stage).toBe("prepared");
  remounted.acknowledge(request, "another-request");
  expect(getGmsolLiquiditySubmission(request)).toBeDefined();
  remounted.acknowledge(request, request);
  expect(getGmsolLiquiditySubmission(request)).toBeUndefined();
});

it.each([20, 60, 520])(
  "finds a keeper terminal event with %s newer address-history records and releases pending TRD-116",
  async (newerCount) => {
    localStorage.clear();
    const actualRequest = await gmsolLiquidityPda("deposit", [GMSOL_STORE_ADDRESS, request], new Uint8Array(32));
    const identity = {
      owner: request,
      request: actualRequest,
      market: GMSOL_MARKETS[0].marketTokenAddress,
      kind: "deposit" as const,
    };
    const authority = await gmsolLiquidityPda("__event_authority", []);
    const validSignature = (n: number) => {
      const bytes = new Uint8Array(64);
      new DataView(bytes.buffer).setUint32(0, n, true);
      return getBase58Decoder().decode(bytes);
    };
    const creation = validSignature(1),
      keeper = validSignature(2);
    const newer = Array.from({ length: newerCount }, (_, i) => ({
      signature: validSignature(i + 3),
      err: { InstructionError: [0, "InvalidAccountData"] },
    }));
    const history = [...newer, { signature: keeper, err: null }, { signature: creation, err: null }];
    const readHistory = vi.fn((_: string, options: { before?: string }) => ({
      send: async () => {
        const start = options.before ? history.findIndex((entry) => entry.signature === options.before) + 1 : 0;
        return history.slice(start, start + 20);
      },
    }));
    let receiptAvailable = newerCount !== 60;
    const readTx = vi.fn(() => ({
      send: async () =>
        receiptAvailable
          ? {
              transaction: { message: { accountKeys: [GMSOL_STORE_PROGRAM_ID, authority] } },
              meta: {
                err: null,
                innerInstructions: [
                  {
                    instructions: [
                      {
                        programIdIndex: 0,
                        accounts: [1],
                        data: getBase58Decoder().decode(event(identity, 1, "", 200)),
                      },
                    ],
                  },
                ],
              },
            }
          : null,
    }));
    vi.mocked(getSolanaRpc).mockReturnValue({
      getSignatureStatuses: () => ({
        send: async () => ({ value: [{ err: null, confirmationStatus: "confirmed", slot: 100n }] }),
      }),
      getSignaturesForAddress: readHistory,
      getTransaction: readTx,
    } as unknown as ReturnType<typeof getSolanaRpc>);
    saveGmsolLiquiditySubmission({
      owner: request,
      request: actualRequest,
      kind: "request",
      identity,
      signature: creation,
      lastValidBlockHeight: "999",
      confirmedSignatures: [],
      wrappedLamports: "0",
    });
    const runtime = new LiquidityOperations();
    runtime.restore(request, async () => undefined);
    for (const timer of runtime["timers"].values()) clearTimeout(timer);
    runtime["timers"].clear();
    await runtime.check(request);
    for (const timer of runtime["timers"].values()) clearTimeout(timer);
    runtime["timers"].clear();
    if (!receiptAvailable) {
      expect(runtime.get(request).stage).toBe("executionPending");
      expect(getGmsolLiquiditySubmission(request)?.signature).toBe(creation);
      receiptAvailable = true;
      await runtime.check(request);
      for (const timer of runtime["timers"].values()) clearTimeout(timer);
      runtime["timers"].clear();
    }
    if (newerCount > 500) {
      expect(runtime.get(request).stage).toBe("executionPending");
      expect(runtime.get(request).error).toContain("history is still synchronizing");
      expect(getGmsolLiquiditySubmission(request)?.signature).toBe(creation);
      expect(readHistory).toHaveBeenCalledTimes(25);
      // A reload creates another runtime; the next check resumes this bounded scan.
      const restored = new LiquidityOperations();
      restored.restore(request, async () => undefined);
      for (const timer of restored["timers"].values()) clearTimeout(timer);
      restored["timers"].clear();
      await restored.check(request);
      expect(restored.get(request).stage).toBe("completed");
    }
    if (newerCount) expect(readHistory.mock.calls.some((call) => Boolean(call[1].before))).toBe(true);
    if (newerCount <= 500) expect(runtime.get(request).stage).toBe("completed");
    expect(getGmsolLiquiditySubmission(request)).toBeUndefined();
  }
);

it("observes new keeper outcomes while an older receipt stays missing TRD-116", async () => {
  vi.useFakeTimers();
  const validSignature = (n: number) => {
    const bytes = new Uint8Array(64);
    new DataView(bytes.buffer).setUint32(0, n, true);
    return getBase58Decoder().decode(bytes);
  };
  const authority = await gmsolLiquidityPda("__event_authority", []);
  for (const state of [1, 2]) {
    for (const newerCount of [1, 520]) {
      const actualRequest = await gmsolLiquidityPda(
        "deposit",
        [GMSOL_STORE_ADDRESS, request],
        new Uint8Array(32).fill(state + (newerCount === 1 ? 10 : 20))
      );
      const identity = {
        owner: request,
        request: actualRequest,
        market: GMSOL_MARKETS[0].marketTokenAddress,
        kind: "deposit" as const,
      };
      const creation = validSignature(1);
      const keeper = validSignature(2);
      const failedEntries = (offset: number) =>
        Array.from({ length: newerCount }, (_, i) => ({
          signature: validSignature(i + offset),
          err: { InstructionError: [0, "InvalidAccountData"] } as object | null,
        }));
      let history = [...failedEntries(3), { signature: creation, err: null }];
      const readHistory = vi.fn((_: string, options: { before?: string }) => ({
        send: async () => {
          const start = options.before ? history.findIndex((entry) => entry.signature === options.before) + 1 : 0;
          return history.slice(start, start + 20);
        },
      }));
      const readTx = vi.fn((txSignature: string) => ({
        send: async () =>
          txSignature === keeper
            ? {
                transaction: { message: { accountKeys: [GMSOL_STORE_PROGRAM_ID, authority] } },
                meta: {
                  err: null,
                  innerInstructions: [
                    {
                      instructions: [
                        {
                          programIdIndex: 0,
                          accounts: [1],
                          data: getBase58Decoder().decode(event(identity, state, "", 242)),
                        },
                      ],
                    },
                  ],
                },
              }
            : newerCount === 1
              ? null
              : { meta: null },
      }));
      vi.mocked(getSolanaRpc).mockReturnValue({
        getSignaturesForAddress: readHistory,
        getTransaction: readTx,
        getSignatureStatuses: () => ({
          send: async () => ({ value: [{ slot: 100n, err: null, confirmationStatus: "confirmed" }] }),
        }),
      } as unknown as ReturnType<typeof getSolanaRpc>);
      saveGmsolLiquiditySubmission({
        owner: request,
        request: actualRequest,
        kind: "request",
        identity,
        signature: creation,
        confirmedRequestSlot: "100",
        confirmedSignatures: [],
        wrappedLamports: "0",
      });
      const runtime = new LiquidityOperations();
      const refresh = vi.fn().mockResolvedValue(undefined);
      const check = async () => {
        readHistory.mockClear();
        await runtime.check(request);
        expect(readHistory.mock.calls.length).toBeLessThanOrEqual(25);
        for (const timer of runtime["timers"].values()) clearTimeout(timer);
        runtime["timers"].clear();
      };
      runtime.restore(request, refresh);
      await check();
      await check();
      expect(readTx.mock.calls.some(([txSignature]) => txSignature === creation)).toBe(true);
      expect(runtime.get(request).stage).toBe("executionPending");
      expect(getGmsolLiquiditySubmission(request)?.confirmedRequestSlot).toBe("100");
      expect(refresh).not.toHaveBeenCalled();

      // The new event can itself be behind more than one bounded history scan.
      history = [...failedEntries(1000), { signature: keeper, err: null }, ...history];
      await check();
      if (newerCount > 500) {
        expect(runtime.get(request).stage).toBe("executionPending");
        await check();
      }
      expect(runtime.get(request).stage).toBe(state === 1 ? "completed" : "cancelled");
      expect(getGmsolLiquiditySubmission(request)).toBeUndefined();
      expect(refresh).toHaveBeenCalledTimes(1);
    }
  }
});

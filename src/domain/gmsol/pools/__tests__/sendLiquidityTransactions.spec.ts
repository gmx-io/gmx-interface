import type * as GmsolSdk from "@gmsol-labs/gmsol-sdk";
import * as bindings from "@gmsol-labs/gmsol-sdk/index_bg.js";
import {
  address,
  blockhash,
  compileTransaction,
  generateKeyPairSigner,
  getSolanaErrorFromJsonRpcError,
  lamports,
  getTransactionDecoder,
  getAddressEncoder,
  getBase58Decoder,
  getCompiledTransactionMessageDecoder,
  getTransactionEncoder,
  signTransaction,
  type KeyPairSigner,
  type Instruction,
} from "@solana/kit";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

import { GMSOL_MARKETS } from "config/gmsol/markets";
import { GMSOL_STORE_ADDRESS, GMSOL_STORE_PROGRAM_ID } from "config/gmsol/program";
import { setIsSolanaNetworkSelected } from "config/solanaNetwork";
import { solanaActiveSession } from "lib/solana/activeSession";
import { copySolanaBytes } from "lib/solana/bytes";

import { decodeGmsolTransaction } from "../../transactions/validateTransaction";
import { buildGmsolLiquidityTransactions } from "../buildLiquidityTransactions";
import liquidityAbi from "../liquidityAbi.json";
import { gmsolLiquidityPda } from "../liquidityAddresses";
import lifecycleAbi from "../liquidityLifecycleAbi.json";
import { LiquidityOperations } from "../liquidityOperations";
import {
  clearGmsolLiquiditySubmission,
  getGmsolLiquiditySubmission,
  reconcileGmsolLiquiditySubmission,
  saveGmsolLiquiditySubmission,
} from "../liquiditySubmission";
import type { prepareGmsolLiquidityTransactions } from "../prepareLiquidityTransactions";
import { sendGmsolLiquidityTransactions } from "../sendLiquidityTransactions";
import { validateGmsolLiquidityPlan } from "../validateLiquidityTransactions";

const mocks = vi.hoisted(() => ({
  enabled: true,
  trading: true,
  genesis: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d",
  simulationError: null as unknown,
  height: 100n,
  contextSlot: 200n,
  blockhash: "11111111111111111111111111111111",
  status: { slot: 200n, err: null, confirmationStatus: "confirmed" } as {
    slot: bigint;
    err: unknown;
    confirmationStatus: string;
  } | null,
  simulate: vi.fn(),
  send: vi.fn(),
  statuses: vi.fn(),
  history: vi.fn(),
  transaction: vi.fn(),
}));
vi.mock("config/ab", () => ({ getIsSolanaNetworkEnabled: () => mocks.enabled }));
vi.mock("../../fetchSolanaTradingEnabled", () => ({ fetchSolanaTradingEnabled: async () => mocks.trading }));
vi.mock("lib/solana/rpc", () => ({
  getSolanaRpc: () => ({
    getGenesisHash: () => ({ send: async () => mocks.genesis }),
    getEpochInfo: () => ({ send: async () => ({ blockHeight: mocks.height, absoluteSlot: mocks.contextSlot - 1n }) }),
    getLatestBlockhash: () => ({
      send: async () => ({
        context: { slot: 200n },
        value: {
          blockhash: blockhash(mocks.blockhash),
          lastValidBlockHeight: 150n,
        },
      }),
    }),
    getBlockHeight: () => ({ send: async () => mocks.height }),
    simulateTransaction: (...args: unknown[]) => ({
      send: async () => {
        mocks.simulate(...args);
        return { context: { slot: 200n }, value: { err: mocks.simulationError, accounts: [{ lamports: 10000000n }] } };
      },
    }),
    sendTransaction: (...args: unknown[]) => ({ send: async () => mocks.send(...args) }),
    getSignaturesForAddress: (...args: unknown[]) => ({ send: async () => mocks.history(...args) }),
    getTransaction: (...args: unknown[]) => ({ send: async () => mocks.transaction(...args) }),
    getSignatureStatuses: () => ({
      send: async () => mocks.statuses(),
    }),
  }),
}));
const sdk = bindings as typeof GmsolSdk & { __wbg_set_wasm: (exports: WebAssembly.Exports) => void };
let signer: KeyPairSigner;
type Plan = Awaited<ReturnType<typeof prepareGmsolLiquidityTransactions>>;
let plan: Plan;
beforeAll(async () => {
  const { instance } = await WebAssembly.instantiate(readFileSync(resolve("vendor/gmsol-sdk/index_bg.wasm")), {
    "./index_bg.js": bindings,
  });
  sdk.__wbg_set_wasm(instance.exports);
  (instance.exports.__wbindgen_start as () => void)();
  signer = await generateKeyPairSigner();
});
beforeEach(async () => {
  mocks.enabled = true;
  mocks.genesis = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
  mocks.trading = true;
  mocks.simulationError = null;
  mocks.height = 100n;
  mocks.contextSlot = 200n;
  mocks.history.mockReset().mockResolvedValue([]);
  mocks.statuses
    .mockReset()
    .mockImplementation(async () => ({ context: { slot: mocks.contextSlot }, value: [mocks.status] }));
  mocks.transaction.mockReset();
  mocks.blockhash = "11111111111111111111111111111111";
  mocks.status = { slot: 200n, err: null, confirmationStatus: "confirmed" };
  mocks.simulate.mockReset();
  mocks.send.mockReset();
  mocks.send.mockImplementation(() => getGmsolLiquiditySubmission(signer.address)!.signature);
  const market = GMSOL_MARKETS.find(
    (entry) => entry.longTokenAddress === "So11111111111111111111111111111111111111112"
  )!;
  const base = {
    owner: signer.address,
    recentBlockhash: blockhash("11111111111111111111111111111111"),
    quote: {
      kind: "deposit" as const,
      payWithNativeSol: true,
      params: {
        market_token: market.marketTokenAddress,
        long_pay_token: market.longTokenAddress,
        short_pay_token: market.shortTokenAddress,
        long_pay_amount: 100000n,
        short_pay_amount: 0n,
        min_receive_amount: 1n,
      },
      outputAmount: 2n,
      longOutputAmount: 0n,
      shortOutputAmount: 0n,
      longTokenFee: 0n,
      shortTokenFee: 0n,
      priceImpactUsd20: 0n,
    },
  };
  const groups = buildGmsolLiquidityTransactions({ ...base, sdk });
  const validated = await validateGmsolLiquidityPlan({ ...base, groups });
  plan = {
    ...base,
    lookupTables: {},
    groups,
    request: validated.request,
    lastValidBlockHeight: 150n,
    blockhashSlot: 100n,
    funding: {
      walletLamports: lamports(10000000n),
      walletRent: lamports(1000n),
      rentLamports: 10000n,
      networkFee: 5000n,
      executionLamports: 200000n,
      wrapLamports: 100000n,
      requiredLamports: 316000n,
      transactionCosts: groups.flat().map(() => 1000n),
    },
  };
  localStorage.clear();
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  solanaActiveSession.publishWallet(undefined);
  setIsSolanaNetworkSelected(false);
});
const sign = async (bytes: Uint8Array) =>
  Uint8Array.from(
    getTransactionEncoder().encode(
      await signTransaction([signer.keyPair], getTransactionDecoder().decode(bytes))
    ) as unknown as Uint8Array
  );
const send = (overrides: Partial<Parameters<typeof sendGmsolLiquidityTransactions>[0]> = {}) =>
  sendGmsolLiquidityTransactions({
    plan,
    signTransaction: sign,
    isCurrentSession: () => true,
    isIntentCurrent: () => true,
    ...overrides,
  });

it("validates and simulates actual signed SDK liquidity transactions, retaining the request until keeper tracking", async () => {
  const stages: string[] = [];
  const result = await send({ onProgress: (progress) => stages.push(progress.stage) });
  expect(result.request).toBe(plan.request);
  expect(mocks.send).toHaveBeenCalledTimes(plan.groups.flat().length);
  expect(mocks.simulate.mock.calls.map((call) => call[1].sigVerify)).toEqual(
    plan.groups.flat().flatMap(() => [false, true])
  );
  expect(stages).toContain("confirming");
  expect(getGmsolLiquiditySubmission(signer.address)).toMatchObject({
    request: plan.request,
    signature: result.signature,
    kind: "request",
  });
  await expect(send()).rejects.toThrow(/pending/);
});

it("never prompts or broadcasts when simulation, balance, blockhash, kill switch or session checks fail", async () => {
  const prompt = vi.fn(sign);
  mocks.genesis = "wrong-network";
  await expect(send({ signTransaction: prompt })).rejects.toThrow(/Mainnet/);
  mocks.genesis = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
  mocks.simulationError = "InsufficientFundsForFee";
  await expect(send({ signTransaction: prompt })).rejects.toThrow(/simulation/);
  mocks.simulationError = null;
  mocks.height = 151n;
  await expect(send({ signTransaction: prompt })).rejects.toThrow(/expired/);
  mocks.height = 100n;
  mocks.trading = false;
  await expect(send({ signTransaction: prompt })).rejects.toThrow(/disabled/);
  mocks.trading = true;
  await expect(send({ signTransaction: prompt, isCurrentSession: () => false })).rejects.toThrow(/changed/);
  await expect(send({ signTransaction: prompt, isIntentCurrent: () => false })).rejects.toThrow(/changed/);
  expect(prompt).not.toHaveBeenCalled();
  expect(mocks.send).not.toHaveBeenCalled();
});

it("handles wallet rejection and a wallet/session change during signing without a broadcast", async () => {
  await expect(
    send({
      signTransaction: async () => {
        throw new Error("User rejected");
      },
    })
  ).rejects.toThrow(/rejected/);
  let current = true;
  await expect(
    send({
      isCurrentSession: () => current,
      signTransaction: async (bytes) => {
        current = false;
        return sign(bytes);
      },
    })
  ).rejects.toThrow(/changed/);
  expect(mocks.send).not.toHaveBeenCalled();
  expect(getGmsolLiquiditySubmission(signer.address)).toBeUndefined();
});

it("retains ambiguous broadcasts across a reload and requires finalized expiry proof before retry", async () => {
  vi.useFakeTimers();
  mocks.send.mockRejectedValue(new Error("RPC timeout"));
  mocks.status = null;
  const sending = expect(send()).rejects.toThrow(/pending/);
  await vi.waitFor(() => expect(mocks.send).toHaveBeenCalled());
  await vi.advanceTimersByTimeAsync(95_000);
  await sending;
  expect(mocks.send.mock.calls.length).toBeGreaterThan(1);
  expect(new Set(mocks.send.mock.calls.map((call) => call[0])).size).toBe(1);
  const record = getGmsolLiquiditySubmission(signer.address)!;
  expect(record.signature).toBeDefined();
  mocks.status = null;
  expect((await reconcileGmsolLiquiditySubmission(signer.address))?.status).toBe("pending");
  mocks.height = 151n;
  expect((await reconcileGmsolLiquiditySubmission(signer.address))?.status).toBe("expired");
  expect(getGmsolLiquiditySubmission(signer.address)).toEqual(record);
  clearGmsolLiquiditySubmission(signer.address, "another-request");
  expect(getGmsolLiquiditySubmission(signer.address)).toEqual(record);
});

it("blocks a new request while confirmed account preparation requires recovery", async () => {
  saveGmsolLiquiditySubmission({
    owner: signer.address,
    request: plan.request,
    kind: "prepare",
    confirmedSignatures: [],
    wrappedLamports: "0",
  });
  expect((await reconcileGmsolLiquiditySubmission(signer.address))?.status).toBe("prepared");
  await expect(send()).rejects.toThrow(/setup completed/);
});

it("continues polling a pending signature instead of treating its first unconfirmed read as a failure", async () => {
  vi.useFakeTimers();
  mocks.status = null;
  const sending = send();
  const check = expect(sending).resolves.toMatchObject({ request: plan.request });
  await vi.waitFor(() => expect(mocks.send).toHaveBeenCalled());
  mocks.status = { slot: 200n, err: null, confirmationStatus: "confirmed" };
  await vi.advanceTimersByTimeAsync(1500);
  await check;
});

it("accepts additive Phantom read assertions while rejecting altered liquidity messages", async () => {
  const withAssertion = async (bytes: Uint8Array) => {
    const { message } = decodeGmsolTransaction(bytes, { ...plan, lookupTables: {}, lastValidBlockHeight: 0n });
    const augmented = compileTransaction({
      ...message,
      instructions: [
        ...message.instructions,
        {
          programAddress: address("L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95"),
          accounts: [{ address: signer.address, role: 0 }],
          data: Uint8Array.from([6, 0, 1, 0, ...new Uint8Array(8), 0]),
        },
      ],
    });
    return sign(Uint8Array.from(getTransactionEncoder().encode(augmented) as unknown as Uint8Array));
  };
  await expect(send({ signTransaction: withAssertion })).resolves.toMatchObject({ request: plan.request });
  localStorage.clear();
  mocks.send.mockClear();
  const changed = async (bytes: Uint8Array) => {
    const { message } = decodeGmsolTransaction(bytes, { ...plan, lookupTables: {}, lastValidBlockHeight: 0n });
    const altered = compileTransaction({ ...message, instructions: message.instructions.slice(1) });
    return sign(Uint8Array.from(getTransactionEncoder().encode(altered) as unknown as Uint8Array));
  };
  await expect(send({ signTransaction: changed })).rejects.toThrow(/different transaction/);
  expect(mocks.send).not.toHaveBeenCalled();
});

it("blocks broadcasting when the durable pending record cannot be stored", async () => {
  const write = vi.spyOn(localStorage, "setItem").mockImplementation(() => {
    throw new Error("Storage full");
  });
  try {
    await expect(send()).rejects.toThrow(/Storage full/);
    expect(mocks.send).not.toHaveBeenCalled();
  } finally {
    write.mockRestore();
  }
});

it("refreshes reviewed lifetimes without changing the request nonce or financial instructions", async () => {
  mocks.blockhash = signer.address;
  const result = await send();
  expect(result.request).toBe(plan.request);
  for (const [encoded] of mocks.simulate.mock.calls) {
    const transaction = getTransactionDecoder().decode(Buffer.from(encoded, "base64"));
    expect(getCompiledTransactionMessageDecoder().decode(transaction.messageBytes).lifetimeToken).toBe(signer.address);
  }
});

it("persists both GM markets for shift recovery and blocks a duplicate request after signed confirmation", async () => {
  const from = GMSOL_MARKETS[0];
  const to = GMSOL_MARKETS.find(
    (entry) =>
      entry !== from &&
      entry.longTokenAddress === from.longTokenAddress &&
      entry.shortTokenAddress === from.shortTokenAddress
  )!;
  const quote = {
    kind: "shift" as const,
    params: {
      from_market_token: from.marketTokenAddress,
      to_market_token: to.marketTokenAddress,
      from_market_token_amount: 50000000n,
      min_to_market_token_amount: 40000000n,
    },
    outputAmount: 41000000n,
    longOutputAmount: 0n,
    shortOutputAmount: 0n,
    longTokenFee: 0n,
    shortTokenFee: 0n,
    priceImpactUsd20: 0n,
  };
  const base = { owner: signer.address, recentBlockhash: plan.recentBlockhash, quote };
  const groups = buildGmsolLiquidityTransactions({ ...base, sdk });
  const validated = await validateGmsolLiquidityPlan({ ...base, groups });
  plan = {
    ...plan,
    ...base,
    groups,
    request: validated.request,
    funding: { ...plan.funding, wrapLamports: 0n, transactionCosts: groups.flat().map(() => 1000n) },
  };
  const result = await send();
  expect(getGmsolLiquiditySubmission(signer.address)).toMatchObject({
    kind: "request",
    signature: result.signature,
    wrappedLamports: "0",
    identity: {
      kind: "shift",
      market: from.marketTokenAddress,
      toMarket: to.marketTokenAddress,
      request: plan.request,
    },
  });
  await expect(send()).rejects.toThrow(/pending/);
});

it("retains actual confirmed preparation through later failures and reload without double counting wrapped SOL TRD-116", async () => {
  const original = await validateGmsolLiquidityPlan(plan);
  const instructions: readonly Instruction[] = original.transactions.flatMap(({ message }) => message.instructions);
  const request = instructions.find(
    (ix) =>
      ix.programAddress === GMSOL_STORE_PROGRAM_ID &&
      liquidityAbi.create_deposit.discriminator.every((byte, index) => ix.data?.[index] === byte)
  )!;
  const encode = (instructions: readonly Instruction[]) =>
    Array.from(
      copySolanaBytes(
        getTransactionEncoder().encode(compileTransaction({ ...original.transactions[0].message, instructions }))
      )
    );
  // Split real SDK instructions to exercise a separately confirmed preparation.
  plan.groups = [[encode(instructions.filter((ix) => ix !== request)), encode([request])]];
  plan.funding.transactionCosts = [1000n, 201000n];
  for (const failure of [
    "rejection",
    "onChain",
    "preflight",
    "expired",
    "storeRequest",
    "storePreparation",
    "storeDowngrade",
  ]) {
    localStorage.clear();
    mocks.status = { slot: 200n, err: null, confirmationStatus: "confirmed" };
    mocks.height = 100n;
    mocks.send.mockImplementation(() => getGmsolLiquiditySubmission(signer.address)!.signature);
    let prompts = 0;
    const setItem = localStorage.setItem.bind(localStorage);
    const storage = vi.spyOn(localStorage, "setItem").mockImplementation((key, value) => {
      if (key.startsWith("gmsol-pool-submission:")) {
        const record = JSON.parse(value);
        if (
          (failure === "storeRequest" && record.kind === "request") ||
          (failure === "storePreparation" && record.kind === "prepare" && !record.signature) ||
          (failure === "storeDowngrade" && prompts === 2 && record.kind === "prepare" && !record.signature)
        )
          throw new Error("Storage full");
      }
      setItem(key, value);
    });
    try {
      await expect(
        send({
          signTransaction: async (bytes) => {
            prompts++;
            if (prompts === 2) {
              if (failure === "rejection") throw new Error("User rejected the request.");
              if (failure === "preflight")
                mocks.send.mockImplementationOnce(() => {
                  throw getSolanaErrorFromJsonRpcError({
                    code: -32002,
                    message: "Transaction simulation failed",
                    data: { err: "InvalidArgument", logs: [] },
                  });
                });
              if (failure === "expired")
                mocks.send.mockImplementationOnce(() => {
                  mocks.status = null;
                  mocks.height = 151n;
                  return getGmsolLiquiditySubmission(signer.address)!.signature;
                });
              if (failure === "onChain" || failure === "storeDowngrade")
                mocks.status = {
                  slot: 240n,
                  err: { InstructionError: [0, "InvalidArgument"] },
                  confirmationStatus: "confirmed",
                };
            }
            return sign(bytes);
          },
        })
      ).rejects.toThrow(
        failure === "rejection"
          ? /rejected/
          : failure === "onChain"
            ? /failed on chain/
            : failure === "preflight"
              ? /simulation failed/
              : failure === "expired"
                ? /expired/
                : /Storage full/
      );
    } finally {
      storage.mockRestore();
    }
    const retained = getGmsolLiquiditySubmission(signer.address)!;
    expect(retained.request).toBe(plan.request);
    if (failure === "storePreparation") {
      expect(retained.signature).toBeDefined();
      expect(retained.confirmedSignatures).toEqual([]);
    } else expect(retained.confirmedSignatures).toHaveLength(1);
    const reloaded = new LiquidityOperations();
    reloaded.restore(signer.address, async () => undefined);
    await reloaded.check(signer.address);
    for (const timer of reloaded["timers"].values()) clearTimeout(timer);
    reloaded["timers"].clear();
    const prepared = getGmsolLiquiditySubmission(signer.address)!;
    expect(reloaded.get(signer.address).stage).toBe("prepared");
    expect(prepared).toMatchObject({ kind: "prepare", wrappedLamports: "100000" });
    expect(prepared.confirmedSignatures).toHaveLength(1);
    expect(prepared.signature).toBeUndefined();
    expect(prepared.ownWrapLamports).toBeUndefined();
    expect(prepared.lastValidBlockHeight).toBeUndefined();
    await reloaded.check(signer.address);
    expect(getGmsolLiquiditySubmission(signer.address)).toEqual(prepared);
    await expect(send()).rejects.toThrow(/setup completed/);
    reloaded.acknowledge(signer.address, plan.request);
    expect(getGmsolLiquiditySubmission(signer.address)).toBeUndefined();
  }
});

it("stops resending for an inactive sending session while retaining pending and late confirmation TRD-116", async () => {
  vi.useFakeTimers();
  const other = await generateKeyPairSigner();
  for (const cause of ["wallet", "network", "flag", "trading", "intent", "unchanged"] as const) {
    mocks.trading = true;
    localStorage.clear();
    mocks.enabled = true;
    mocks.send.mockClear();
    mocks.status = null;
    setIsSolanaNetworkSelected(true);
    solanaActiveSession.publishWallet({ address: signer.address, walletId: "original", signTransaction: sign });
    const runtime = new LiquidityOperations();
    let intentCurrent = true;
    const sending = runtime.submit(plan, "original-intent", () => intentCurrent);
    await vi.waitFor(() => expect(mocks.send).toHaveBeenCalledTimes(1));
    const signature = getGmsolLiquiditySubmission(signer.address)!.signature;
    if (cause === "wallet")
      solanaActiveSession.publishWallet({ address: other.address, walletId: "other", signTransaction: sign });
    if (cause === "network") setIsSolanaNetworkSelected(false);
    if (cause === "flag") mocks.enabled = false;
    if (cause === "trading") mocks.trading = false;
    if (cause === "intent") intentCurrent = false;
    await vi.advanceTimersByTimeAsync(5000);
    expect.soft(mocks.send.mock.calls.length, cause).toBe(cause === "intent" || cause === "unchanged" ? 3 : 1);
    expect(new Set(mocks.send.mock.calls.map(([wire]) => wire)).size).toBe(1);
    expect(getGmsolLiquiditySubmission(signer.address)?.signature).toBe(signature);
    expect(getGmsolLiquiditySubmission(other.address)).toBeUndefined();
    mocks.status = { slot: 220n, err: null, confirmationStatus: "confirmed" };
    await vi.advanceTimersByTimeAsync(1500);
    await sending;
    expect(runtime.get(signer.address)).toMatchObject({ stage: "executionPending", error: undefined });
    expect(getGmsolLiquiditySubmission(signer.address)?.signature).toBe(signature);
    vi.clearAllTimers();
  }
});

it("retains accepted requests and recovers keeper outcomes when creation history disappears TRD-116", async () => {
  vi.useFakeTimers();
  setIsSolanaNetworkSelected(true);
  solanaActiveSession.publishWallet({ address: signer.address, walletId: "test", signTransaction: sign });
  const keeper = getBase58Decoder().decode(new Uint8Array(64).fill(8));
  const authority = await gmsolLiquidityPda("__event_authority", []);
  const encode = (value: string) => Array.from(copySolanaBytes(getAddressEncoder().encode(address(value))));
  for (const reload of [false, true]) {
    for (const recordState of ["current", "legacy", "confirmationWriteFailed"] as const) {
      const legacy = recordState !== "current";
      for (const outcome of ["pending", "completed", "cancelled"] as const) {
        localStorage.clear();
        vi.clearAllTimers();
        mocks.height = 100n;
        mocks.contextSlot = 200n;
        mocks.status = { slot: 200n, err: null, confirmationStatus: legacy ? "finalized" : "confirmed" };
        let runtime = new LiquidityOperations();
        const setItem = localStorage.setItem.bind(localStorage);
        const storage = vi.spyOn(localStorage, "setItem").mockImplementation((key, value) => {
          if (
            recordState === "confirmationWriteFailed" &&
            key.startsWith("gmsol-pool-submission:") &&
            JSON.parse(value).confirmedRequestSlot !== undefined
          )
            throw new Error("Storage full");
          setItem(key, value);
        });
        try {
          await runtime.submit(plan, "reviewed-intent", () => true);
        } finally {
          storage.mockRestore();
        }
        expect(runtime.get(signer.address).stage).toBe(
          recordState === "confirmationWriteFailed" ? "confirming" : "executionPending"
        );
        const pending = getGmsolLiquiditySubmission(signer.address)!;
        if (recordState === "legacy") {
          const oldRecord = { ...pending };
          delete oldRecord.broadcastSlot;
          delete oldRecord.confirmedRequestSlot;
          saveGmsolLiquiditySubmission(oldRecord);
        }
        const identity = pending.identity!;
        const data = Uint8Array.from([
          228,
          69,
          165,
          46,
          81,
          203,
          154,
          29,
          ...lifecycleAbi[identity.kind].event,
          ...new Uint8Array(16),
          14,
          39,
          ...new Uint8Array(6),
          ...encode(GMSOL_STORE_ADDRESS),
          ...encode(identity.request),
          ...encode(identity.market),
          ...encode(identity.owner),
          outcome === "cancelled" ? 2 : 1,
          0,
          0,
          0,
          0,
        ]);
        mocks.history.mockResolvedValue(outcome === "pending" ? [] : [{ signature: keeper, err: null }]);
        mocks.transaction.mockResolvedValue({
          transaction: { message: { accountKeys: [GMSOL_STORE_PROGRAM_ID, authority] } },
          meta: {
            err: null,
            innerInstructions: [
              {
                instructions: [
                  {
                    programIdIndex: 0,
                    accounts: [1],
                    data: getBase58Decoder().decode(data),
                  },
                ],
              },
            ],
          },
        });
        if (reload) {
          runtime = new LiquidityOperations();
          runtime.restore(signer.address, async () => undefined);
        }
        mocks.status = null;
        mocks.height = 9000n;
        mocks.contextSlot = 10001n;
        await runtime.check(signer.address);
        if (outcome === "pending") {
          expect.soft(runtime.get(signer.address).stage).toBe(legacy ? "unknown" : "executionPending");
          expect.soft(getGmsolLiquiditySubmission(signer.address)?.signature).toBe(pending.signature);
          expect.soft(runtime.get(signer.address).error ?? "").not.toContain("expired");
        } else {
          expect.soft(runtime.get(signer.address).stage).toBe(outcome);
          expect.soft(runtime.get(signer.address).terminalSignature).toBe(keeper);
          expect.soft(runtime.get(signer.address).creationSignature).toBe(pending.signature);
          expect.soft(getGmsolLiquiditySubmission(signer.address)).toBeUndefined();
        }
      }
    }
  }
});

it("releases an unknown request only after explicit confirmation and does not restore its lock TRD-116", async () => {
  vi.useFakeTimers();
  setIsSolanaNetworkSelected(true);
  solanaActiveSession.publishWallet({ address: signer.address, walletId: "test", signTransaction: sign });
  mocks.status = null;
  const runtime = new LiquidityOperations();
  const sending = runtime.submit(plan, "original-intent", () => true);
  await vi.waitFor(() => expect(mocks.send).toHaveBeenCalled());
  await vi.advanceTimersByTimeAsync(130000);
  await sending;
  const broadcasts = mocks.send.mock.calls.length;
  const pending = getGmsolLiquiditySubmission(signer.address)!;
  expect(pending.signature).toBeDefined();
  mocks.height = 9000n;
  mocks.contextSlot = 10001n;
  const recovered = new LiquidityOperations();
  const refresh = vi.fn(async () => undefined);
  recovered.restore(signer.address, refresh);
  await recovered.check(signer.address);
  expect(recovered.get(signer.address).stage).toBe("unknown");
  expect(getGmsolLiquiditySubmission(signer.address)?.signature).toBe(pending.signature);
  expect(await recovered.dismissUnknown({ submission: pending, session: solanaActiveSession.getSession()! })).toBe(
    true
  );
  expect(getGmsolLiquiditySubmission(signer.address)).toBeUndefined();
  expect(refresh).toHaveBeenCalledTimes(1);
  const checks = mocks.history.mock.calls.length;
  await vi.advanceTimersByTimeAsync(10000);
  expect(mocks.history).toHaveBeenCalledTimes(checks);
  expect(recovered.get(signer.address)).toMatchObject({ stage: "dismissed", submission: undefined });
  const reloaded = new LiquidityOperations();
  reloaded.restore(signer.address, refresh);
  expect(reloaded.get(signer.address)).toMatchObject({ stage: "idle", submission: undefined });
  expect(mocks.send).toHaveBeenCalledTimes(broadcasts);
});

it("keeps confirmation, expiry, storage and session evidence authoritative when dismissing TRD-116", async () => {
  vi.useFakeTimers();
  await send();
  const original = getGmsolLiquiditySubmission(signer.address)!;
  const { confirmedRequestSlot: _confirmed, ...unconfirmed } = original;
  for (const scenario of [
    "legacy",
    "valid",
    "processed",
    "confirmed",
    "confirmedDuringCheck",
    "expired",
    "behind",
    "rpcFailure",
    "removeFailure",
    "session",
    "flag",
  ] as const) {
    vi.clearAllTimers();
    localStorage.clear();
    mocks.enabled = true;
    mocks.height = scenario === "valid" ? 100n : 9000n;
    mocks.contextSlot = scenario === "expired" ? 250n : scenario === "behind" ? 100n : 10001n;
    mocks.status =
      scenario === "processed"
        ? { slot: 200n, err: null, confirmationStatus: "processed" }
        : scenario === "confirmed"
          ? { slot: 200n, err: null, confirmationStatus: "confirmed" }
          : null;
    mocks.history.mockReset().mockResolvedValue([]);
    const record = {
      ...unconfirmed,
      ...(scenario === "legacy" ? { lastValidBlockHeight: undefined, broadcastSlot: undefined } : {}),
    };
    saveGmsolLiquiditySubmission(record);
    setIsSolanaNetworkSelected(true);
    solanaActiveSession.publishWallet({ address: signer.address, walletId: scenario, signTransaction: sign });
    const session = solanaActiveSession.getSession()!;
    const runtime = new LiquidityOperations();
    runtime.restore(signer.address, async () => undefined);
    if (scenario === "rpcFailure") mocks.history.mockRejectedValue(new Error("RPC unavailable"));
    if (scenario === "confirmedDuringCheck") {
      mocks.statuses
        .mockResolvedValueOnce({ context: { slot: mocks.contextSlot }, value: [null] })
        .mockResolvedValueOnce({
          context: { slot: mocks.contextSlot },
          value: [{ slot: 210n, err: null, confirmationStatus: "confirmed" }],
        });
    }
    await runtime.check(signer.address);
    if (scenario === "session")
      solanaActiveSession.publishWallet({ address: signer.address, walletId: "changed", signTransaction: sign });
    if (scenario === "flag") mocks.enabled = false;
    const removal = vi.spyOn(localStorage, "removeItem");
    if (scenario === "removeFailure") removal.mockImplementation(() => undefined);
    try {
      const dismiss = runtime.dismissUnknown({ submission: record, session });
      if (scenario === "removeFailure")
        await expect(dismiss).rejects.toThrow("Unable to clear pending pool transaction");
      else expect(await dismiss, scenario).toBe(scenario === "legacy");
      const current = getGmsolLiquiditySubmission(signer.address);
      expect(Boolean(current), scenario).toBe(scenario !== "legacy" && scenario !== "expired");
      if (scenario === "confirmed" || scenario === "confirmedDuringCheck") {
        expect(runtime.get(signer.address).stage, scenario).toBe("executionPending");
        expect(current?.confirmedRequestSlot).toBeDefined();
      }
    } finally {
      removal.mockRestore();
    }
  }
});

it("isolates unknown dismissal from late checks and replacement requests TRD-116", async () => {
  vi.useFakeTimers();
  await send();
  const { confirmedRequestSlot: _confirmed, ...record } = getGmsolLiquiditySubmission(signer.address)!;
  mocks.height = 9000n;
  mocks.contextSlot = 10001n;
  mocks.status = null;
  setIsSolanaNetworkSelected(true);
  solanaActiveSession.publishWallet({ address: signer.address, walletId: "test", signTransaction: sign });
  const session = solanaActiveSession.getSession()!;
  for (const resolution of ["return", "throw", "switchSession"] as const) {
    vi.clearAllTimers();
    saveGmsolLiquiditySubmission(record);
    mocks.history.mockReset().mockResolvedValue([]);
    const runtime = new LiquidityOperations();
    runtime.restore(signer.address, async () => undefined);
    await runtime.check(signer.address);
    expect(runtime.get(signer.address).stage).toBe("unknown");
    let release!: () => void;
    mocks.history.mockImplementationOnce(
      () =>
        new Promise<unknown[]>((resolve, reject) => {
          release = () => (resolution === "throw" ? reject(new Error("Old RPC failed")) : resolve([]));
        })
    );
    const checking = runtime.check(signer.address);
    const dismissal = runtime.dismissUnknown({ submission: record, session });
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    const replacement = {
      ...record,
      request: GMSOL_STORE_ADDRESS,
      identity: { ...record.identity!, request: GMSOL_STORE_ADDRESS },
    };
    if (resolution === "switchSession")
      solanaActiveSession.publishWallet({ address: signer.address, walletId: "changed", signTransaction: sign });
    else {
      saveGmsolLiquiditySubmission(replacement);
      // A different tab can replace storage before this runtime observes it.
      if (resolution === "return") {
        runtime.read(signer.address);
        runtime.update(signer.address, { stage: "confirming", error: undefined });
      }
    }
    release();
    await checking;
    expect(await dismissal).toBe(false);
    expect(getGmsolLiquiditySubmission(signer.address)?.request).toBe(
      resolution === "switchSession" ? record.request : replacement.request
    );
    expect(runtime.get(signer.address).error).toBeUndefined();
  }
});

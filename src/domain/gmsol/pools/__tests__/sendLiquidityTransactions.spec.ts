import type * as GmsolSdk from "@gmsol-labs/gmsol-sdk";
import * as bindings from "@gmsol-labs/gmsol-sdk/index_bg.js";
import {
  address,
  blockhash,
  compileTransaction,
  generateKeyPairSigner,
  lamports,
  getTransactionDecoder,
  getCompiledTransactionMessageDecoder,
  getTransactionEncoder,
  signTransaction,
  type KeyPairSigner,
} from "@solana/kit";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

import { GMSOL_MARKETS } from "config/gmsol/markets";

import { buildGmsolLiquidityTransactions } from "../buildLiquidityTransactions";
import {
  clearGmsolLiquiditySubmission,
  getGmsolLiquiditySubmission,
  reconcileGmsolLiquiditySubmission,
  saveGmsolLiquiditySubmission,
} from "../liquiditySubmission";
import type { prepareGmsolLiquidityTransactions } from "../prepareLiquidityTransactions";
import { sendGmsolLiquidityTransactions } from "../sendLiquidityTransactions";
import { decodeLiquidityTransaction, validateGmsolLiquidityPlan } from "../validateLiquidityTransactions";

const mocks = vi.hoisted(() => ({
  enabled: true,
  trading: true,
  simulationError: null as unknown,
  height: 100n,
  blockhash: "11111111111111111111111111111111",
  status: { slot: 200n, err: null, confirmationStatus: "confirmed" } as {
    slot: bigint;
    err: unknown;
    confirmationStatus: string;
  } | null,
  simulate: vi.fn(),
  send: vi.fn(),
}));
vi.mock("config/ab", () => ({ getIsSolanaNetworkEnabled: () => mocks.enabled }));
vi.mock("../../fetchSolanaTradingEnabled", () => ({ fetchSolanaTradingEnabled: async () => mocks.trading }));
vi.mock("lib/solana/rpc", () => ({
  getSolanaRpc: () => ({
    getGenesisHash: () => ({ send: async () => "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d" }),
    getEpochInfo: () => ({ send: async () => ({ blockHeight: mocks.height, absoluteSlot: 200n }) }),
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
    getSignatureStatuses: () => ({ send: async () => ({ context: { slot: 200n }, value: [mocks.status] }) }),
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
  mocks.trading = true;
  mocks.simulationError = null;
  mocks.height = 100n;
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
afterEach(() => vi.useRealTimers());
const sign = async (bytes: Uint8Array) =>
  Uint8Array.from(
    getTransactionEncoder().encode(
      await signTransaction([signer.keyPair], getTransactionDecoder().decode(bytes))
    ) as unknown as Uint8Array
  );
const send = (overrides: Partial<Parameters<typeof sendGmsolLiquidityTransactions>[0]> = {}) =>
  sendGmsolLiquidityTransactions({ plan, signTransaction: sign, isCurrentSession: () => true, ...overrides });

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
  await expect(reconcileGmsolLiquiditySubmission(signer.address)).rejects.toThrow(/pending/);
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
    const { message } = decodeLiquidityTransaction(bytes, plan);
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
    const { message } = decodeLiquidityTransaction(bytes, plan);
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

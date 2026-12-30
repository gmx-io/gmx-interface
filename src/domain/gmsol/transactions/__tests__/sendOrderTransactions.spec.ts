import {
  address,
  createSolanaRpcFromTransport,
  getBase58Decoder,
  getBase64Decoder,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getCompiledTransactionMessageEncoder,
  getSignatureFromTransaction,
  getSolanaErrorFromJsonRpcError,
  getTransactionDecoder,
  getTransactionEncoder,
  type Instruction,
  type TransactionMessageBytes,
} from "@solana/kit";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import { setAbFlagEnabled } from "config/ab";
import { GMSOL_LOOKUP_TABLE_ADDRESSES } from "config/gmsol/lookupTables";
import { GMSOL_MARKETS } from "config/gmsol/markets";
import {
  GMSOL_STORE_ADDRESS,
  GMSOL_STORE_PROGRAM_ID,
  SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID,
  SOLANA_SYSTEM_PROGRAM_ID,
} from "config/gmsol/program";
import { GMSOL_NATIVE_TOKEN } from "config/gmsol/tokens";
import { setIsSolanaNetworkSelected } from "config/solanaNetwork";
import { classifyOrderFailure } from "domain/gmsol/orderTracking/classifyOrderFailure";
import { getGmsolPda } from "domain/gmsol/transactions/addresses";
import { buildGmsolOrderTransactions } from "domain/gmsol/transactions/buildOrderTransactions";
import { decodeGmsolStoreInstruction } from "domain/gmsol/transactions/decodeInstruction";
import {
  GmsolPendingSubmissionError,
  GmsolSignatureExpiredError,
  GmsolSubmissionExpiredError,
  GmsolTransactionError,
} from "domain/gmsol/transactions/errors";
import { gmsolOrderSubmitter } from "domain/gmsol/transactions/GmsolOrderSubmitter";
import {
  getPendingGmsolSubmission,
  reconcileGmsolSubmission,
  setPendingGmsolSubmission,
  type GmsolSubmissionOrigin,
  type GmsolSubmissionTarget,
  type PendingGmsolSubmission,
} from "domain/gmsol/transactions/pendingSubmission";
import {
  prepareGmsolOrderTransactions,
  sendGmsolOrderPlanBatch,
  sendGmsolOrderTransactions,
  type GmsolTransactionProgress,
} from "domain/gmsol/transactions/sendOrderTransactions";
import type { GmsolTransactionPlan } from "domain/gmsol/transactions/types";
import { decodeGmsolTransaction, validateGmsolTransactionPlan } from "domain/gmsol/transactions/validateTransaction";
import { parseError } from "lib/errors";
import { sleep } from "lib/sleep";
import { solanaActiveSession } from "lib/solana/activeSession";
import { copySolanaBytes } from "lib/solana/bytes";
import { SolanaWalletPromptTimeoutError } from "lib/solana/sendSignedTransaction";

import { createFakeLockManager } from "./fakeWebLocks";
import { initializeGmsolWasm, other, owner, sdk, signTransactionBytes } from "./gmsolWasm";
import {
  accountAssertion,
  build,
  computeUnitPrice,
  encode,
  frozenTables,
  gmsolName,
  lifetime,
  lighthouse,
  mutateInstructions,
  nativeAtomicFixture,
  order,
  orderContext,
  orderUpdate,
  raiseComputeBudget,
  solMarket,
  tokenAssertion,
  walletMessage,
} from "./orderFixtures";

const transport = vi.hoisted(() => ({
  rpc: {} as Record<string, Mock>,
  tables: {} as Record<string, string[]>,
  flags: vi.fn(),
  loadSdk: vi.fn(),
  balances: vi.fn(),
  isStoragePersistent: vi.fn(),
}));
vi.mock("lib/localStorage/pinLocalStorage", () => ({
  getIsLocalStoragePersistent: () => transport.isStoragePersistent(),
}));
vi.mock("domain/gmsol/loadGmsolSdk", () => ({ loadGmsolSdk: () => transport.loadSdk() }));
vi.mock("lib/solana/balances", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchSolanaBalances: () => transport.balances(),
}));
vi.mock("lib/solana/rpc", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getSolanaRpc: () => transport.rpc,
}));
vi.mock("domain/gmsol/transactions/lookupTables", () => ({ fetchGmsolLookupTables: async () => transport.tables }));
vi.mock("domain/gmsol/fetchSolanaTradingEnabled", () => ({ fetchSolanaTradingEnabled: () => transport.flags() }));

const { wrappedAddress: WRAPPED_SOL_MINT } = GMSOL_NATIVE_TOKEN;
// Mainnet's current rate rather than the long-standing default, so a hardcoded rent cannot pass.
const rentFor = (size: bigint) => (size + 128n) * 5_080n;
const ordersReserve = 5000n + 900000n + 3n * rentFor(2472n) + 6n * rentFor(165n) + rentFor(0n);
const refreshedLastValidBlockHeight = 3n;
const foreignSignature = getBase58Decoder().decode(new Uint8Array(64).fill(1));
const wsol = (amount: bigint) => ({ [WRAPPED_SOL_MINT]: amount });
const simulated = (value: object) => ({ send: async () => ({ context: { slot: 1n }, value }) });
const signatureOfWire = (wire: string) =>
  getSignatureFromTransaction(getTransactionDecoder().decode(copySolanaBytes(getBase64Encoder().encode(wire))));
const confirmed = { err: null, confirmationStatus: "confirmed", slot: 2n };
const processed = { ...confirmed, confirmationStatus: "processed" };

type SendOverrides = Partial<Omit<Parameters<typeof sendGmsolOrderTransactions>[0], "plan">>;

function send(plan: GmsolTransactionPlan, overrides: SendOverrides = {}) {
  return sendGmsolOrderTransactions({
    plan,
    origin: undefined,
    getWalletAddress: () => owner,
    signTransaction: signTransactionBytes,
    onConfirmed: async () => undefined,
    ...overrides,
  });
}

function emptyLookupTables() {
  return { [GMSOL_LOOKUP_TABLE_ADDRESSES[0]]: [], [GMSOL_LOOKUP_TABLE_ADDRESSES[1]]: [] };
}

async function sendFixture() {
  const plan = await build([order()]);
  transport.tables = emptyLookupTables();
  plan.lookupTables = transport.tables;
  return { plan, sign: vi.fn(signTransactionBytes) };
}

// The preparation in a group of its own, so the order transaction is signed only after the setup confirmed.
async function splitSendFixture() {
  const { plan, sign } = await sendFixture();
  const isCreate = (ix: Instruction) => ix.programAddress === GMSOL_STORE_PROGRAM_ID && ix.data?.[0] === 200;
  const preparation = mutateInstructions(plan, (ixs) => ixs.filter((ix) => !isCreate(ix)));
  const creation = mutateInstructions(plan, (ixs) => ixs.filter((ix) => isCreate(ix) || !ix.accounts?.length));
  plan.groups = [preparation.groups[0], creation.groups[0]];
  return { plan, sign };
}

async function nativeSendFixture() {
  const { tables, action } = await nativeAtomicFixture();
  transport.tables = tables;
  transport.balances.mockResolvedValue(wsol(2_000_000n));
  const plan = await prepareGmsolOrderTransactions({ owner, action });
  return { plan, sign: vi.fn(signTransactionBytes) };
}

function mockFreshBlockhash(recentBlockhash: string = other) {
  const fresh = { recentBlockhash, lastValidBlockHeight: refreshedLastValidBlockHeight };
  transport.rpc.getLatestBlockhash.mockReturnValue({
    send: async () => ({
      context: { slot: 2n },
      value: { blockhash: fresh.recentBlockhash, lastValidBlockHeight: fresh.lastValidBlockHeight },
    }),
  });
  return fresh;
}

describe("sendOrderTransactions", () => {
  beforeAll(initializeGmsolWasm);
  const browserLocks = navigator.locks;

  beforeEach(() => {
    // Browsers that run the app ship Web Locks; the BroadcastChannel fallback cannot prove a batch ended.
    Object.defineProperty(navigator, "locks", { configurable: true, value: createFakeLockManager() });
    setAbFlagEnabled("solanaNetwork", true);
    setPendingGmsolSubmission(owner, undefined);
    transport.tables = {};
    transport.balances.mockReset();
    transport.loadSdk.mockReset().mockResolvedValue(sdk);
    transport.flags.mockReset().mockResolvedValue(true);
    transport.isStoragePersistent.mockReset().mockReturnValue(true);
    const respond = (result: unknown) => vi.fn(() => ({ send: async () => result }));
    transport.rpc = {
      getFeeForMessage: respond({ value: 5000n }),
      getMultipleAccounts: vi.fn((keys: string[]) => ({
        send: async () => ({ context: { slot: 1n }, value: keys.map(() => null) }),
      })),
      getTransaction: respond(null),
      getMinimumBalanceForRentExemption: vi.fn((size: bigint) => ({ send: async () => rentFor(size) })),
      simulateTransaction: respond({
        context: { slot: 1n },
        value: { err: null, accounts: [{ lamports: 990000000n }] },
      }),
      getBlockHeight: respond(1n),
      getEpochInfo: respond({ blockHeight: 1n, absoluteSlot: 2n }),
      getLatestBlockhash: respond({
        context: { slot: 1n },
        value: { blockhash: lifetime.recentBlockhash, lastValidBlockHeight: 1n },
      }),
      getSignatureStatuses: respond({
        context: { slot: 2n },
        value: [{ err: null, confirmationStatus: "confirmed", slot: 2n }],
      }),
      sendTransaction: vi.fn((wire: string) => ({ send: async () => signatureOfWire(wire) })),
    };
  });

  afterEach(() => {
    Object.defineProperty(navigator, "locks", { configurable: true, value: browserLocks });
    vi.unstubAllGlobals();
    vi.useRealTimers();
    setAbFlagEnabled("solanaNetwork", false);
  });

  describe("preparation and preflight", () => {
    it("requires fresh zero-SOL payer evidence for ambiguous simulation failures TRD-158", async () => {
      const { plan, sign } = await sendFixture();
      plan.blockhashSlot = 2n;
      plan.confirmedSlot = 4n;
      const emptySystem = {
        owner: SOLANA_SYSTEM_PROGRAM_ID,
        executable: false,
        space: 0n,
        data: ["", "base64"],
        lamports: 0n,
      };
      const cases = [
        { err: "InvalidAccountForFee", accounts: [null], insufficientSol: true },
        { err: "AccountNotFound", accounts: [null], insufficientSol: true },
        { err: "InvalidAccountForFee", accounts: [emptySystem], insufficientSol: true },
        { err: "InvalidAccountForFee", accounts: [{ ...emptySystem, owner: GMSOL_STORE_PROGRAM_ID }] },
        { err: "InvalidAccountForFee", accounts: [{ ...emptySystem, lamports: 1n }] },
        { err: "InvalidAccountForFee", accounts: [{ ...emptySystem, executable: true }] },
        { err: "InvalidAccountForFee", accounts: [{ ...emptySystem, space: 1n, data: ["AA==", "base64"] }] },
        { err: "InvalidAccountForFee", accounts: [] },
        { err: "InvalidAccountForFee", accounts: [null], readFails: true },
        { err: "InvalidAccountForFee", accounts: [null], fee: 0n },
        { err: "InsufficientFundsForFee", accounts: [], insufficientSol: true, noRead: true },
        { err: "InvalidProgramForExecution", accounts: [null], noRead: true },
      ];
      for (const { err, accounts, insufficientSol = false, readFails, fee = 5000n, noRead } of cases) {
        transport.rpc.simulateTransaction.mockReturnValue({
          send: async () => ({ context: { slot: 5n }, value: { err, logs: ["simulation diagnostic"] } }),
        });
        transport.rpc.getFeeForMessage.mockReturnValue({ send: async () => ({ value: fee }) });
        transport.rpc.getMultipleAccounts.mockReset().mockReturnValue({
          send: async () => {
            if (readFails) throw new Error("RPC unavailable");
            return { context: { slot: 5n }, value: accounts };
          },
        });
        const error = await send(plan, { signTransaction: sign }).catch((error) => error);
        expect(classifyOrderFailure(error), `${err}: ${accounts.length} accounts`).toMatchObject({
          submission: "failed",
          signatures: [],
          insufficientSol,
          failure: undefined,
        });
        if (insufficientSol) {
          const diagnostic = JSON.stringify(parseError(error));
          expect(diagnostic).toContain(err);
          expect(diagnostic).toContain("simulation diagnostic");
        } else {
          expect(error.message).toBe(`Solana simulation failed: "${err}"`);
        }
        if (noRead || fee === 0n) {
          expect(transport.rpc.getMultipleAccounts).not.toHaveBeenCalled();
        } else {
          expect(transport.rpc.getMultipleAccounts).toHaveBeenCalledExactlyOnceWith([owner], {
            encoding: "base64",
            commitment: "confirmed",
            minContextSlot: 5n,
          });
        }
      }
      expect(sign).not.toHaveBeenCalled();
      expect(transport.rpc.sendTransaction).not.toHaveBeenCalled();
      expect(getPendingGmsolSubmission(owner)).toBeUndefined();
    });

    it("checks zero-SOL payer evidence after signing without changing definitive rejection recovery TRD-158", async () => {
      for (const stage of ["simulation", "preflight"] as const) {
        for (const err of ["AccountNotFound", "InvalidAccountForFee"] as const) {
          for (const payer of ["missing", "empty", "invalid", "unavailable", "no-fee"] as const) {
            const { plan, sign } = await sendFixture();
            plan.blockhashSlot = 2n;
            plan.confirmedSlot = 4n;
            transport.rpc.getFeeForMessage.mockReturnValue({
              send: async () => ({ value: payer === "no-fee" ? 0n : 5000n }),
            });
            transport.rpc.getMultipleAccounts.mockReset().mockReturnValue({
              send: async () => {
                if (payer === "unavailable") throw new Error("RPC unavailable");
                return {
                  context: { slot: 7n },
                  value: [
                    payer === "missing"
                      ? null
                      : {
                          owner: payer === "invalid" ? GMSOL_STORE_PROGRAM_ID : SOLANA_SYSTEM_PROGRAM_ID,
                          executable: false,
                          space: 0n,
                          data: ["", "base64"],
                          lamports: 0n,
                        },
                  ],
                };
              },
            });
            transport.rpc.simulateTransaction.mockReset().mockReturnValue({
              send: async () => ({
                context: { slot: 5n },
                value: { err: null, accounts: [{ lamports: 990000000n }] },
              }),
            });
            transport.rpc.sendTransaction.mockReset().mockReturnValue({
              send: async () => {
                throw getSolanaErrorFromJsonRpcError({
                  code: -32002,
                  message: "Transaction simulation failed",
                  data: { err, logs: ["post-signature diagnostic"] },
                });
              },
            });
            if (stage === "simulation") {
              sign.mockImplementation(async () =>
                signTransactionBytes(copySolanaBytes(getTransactionEncoder().encode(walletMessage(plan, (ix) => ix))))
              );
              transport.rpc.simulateTransaction
                .mockReturnValueOnce({
                  send: async () => ({
                    context: { slot: 5n },
                    value: { err: null, accounts: [{ lamports: 990000000n }] },
                  }),
                })
                .mockReturnValue({
                  send: async () => ({ context: { slot: 7n }, value: { err, logs: ["post-signature diagnostic"] } }),
                });
            }
            const error = await send(plan, { signTransaction: sign }).catch((error) => error);
            const insufficientSol = payer === "missing" || payer === "empty";
            expect(classifyOrderFailure(error), `${stage}/${err}/${payer}`).toMatchObject({
              submission: "failed",
              signatures: [],
              insufficientSol,
            });
            expect(sign).toHaveBeenCalledTimes(1);
            expect(getPendingGmsolSubmission(owner)).toBeUndefined();
            if (stage === "simulation") expect(transport.rpc.sendTransaction).not.toHaveBeenCalled();
            if (payer === "no-fee") expect(transport.rpc.getMultipleAccounts).not.toHaveBeenCalled();
            else
              expect(transport.rpc.getMultipleAccounts).toHaveBeenCalledExactlyOnceWith([owner], {
                encoding: "base64",
                commitment: "confirmed",
                minContextSlot: stage === "simulation" ? 7n : 5n,
              });
            if (insufficientSol) expect(JSON.stringify(parseError(error))).toContain("post-signature diagnostic");
          }
        }
      }
    });

    it("preserves simulation failures decoded by Kit when their numeric fields become bigint TRD-158", async () => {
      const { plan, sign } = await sendFixture();
      for (const insufficientSol of [true, false]) {
        const rpc = createSolanaRpcFromTransport(
          async <TResponse>() =>
            ({
              jsonrpc: "2.0",
              id: "simulation",
              result: {
                context: { slot: 1 },
                value: {
                  err: { InstructionError: [6, { Custom: 1 }] },
                  logs: insufficientSol
                    ? [
                        "Program 11111111111111111111111111111111 invoke [1]",
                        "Transfer: insufficient lamports 244837829, need 250000000",
                        "Program 11111111111111111111111111111111 failed: custom program error: 0x1",
                      ]
                    : [],
                },
              },
            }) as TResponse
        );
        transport.rpc.simulateTransaction.mockImplementation(rpc.simulateTransaction);
        const error = await send(plan, { signTransaction: sign }).catch((error) => error);
        expect(classifyOrderFailure(error)).toMatchObject({
          submission: "failed",
          signatures: [],
          insufficientSol,
          failure: undefined,
        });
        if (!insufficientSol) {
          expect(error.message).toBe('Solana simulation failed: {"InstructionError":["6",{"Custom":"1"}]}');
        }
      }
      expect(sign).not.toHaveBeenCalled();
      expect(transport.rpc.sendTransaction).not.toHaveBeenCalled();
      expect(getPendingGmsolSubmission(owner)).toBeUndefined();
    });

    it.each([
      [false, 0n, 0],
      [true, 0n, 1],
      [false, 10n ** 31n, 1],
    ] as const)(
      "requires an existing position before prompting a collateral deposit (exists=%s, size=%s)",
      async (positionExists, sizeDeltaUsd, prompts) => {
        const input = { ...order("MarketIncrease"), sizeDeltaUsd };
        const plan = await build([input]);
        transport.tables = emptyLookupTables();
        plan.lookupTables = transport.tables;
        const position = await getGmsolPda(
          "position",
          [GMSOL_STORE_ADDRESS, owner, input.market.marketTokenAddress, input.collateralToken],
          [Uint8Array.of(1)]
        );
        // Model the pinned AccountLoader constraint on the actual WASM wire message, not the action object.
        transport.rpc.simulateTransaction.mockImplementation((wire: string) => {
          const positions = new Set(positionExists ? [position.toString()] : []);
          const bytes = copySolanaBytes(getBase64Encoder().encode(wire));
          for (const [i, ix] of decodeGmsolTransaction(bytes, plan).message.instructions.entries()) {
            const decoded = decodeGmsolStoreInstruction(ix);
            if (decoded?.name === "prepare_position") positions.add(decoded.accounts.position);
            if (decoded?.name === "create_order_v2" && !positions.has(decoded.accounts.position)) {
              return simulated({ err: { InstructionError: [i, "IncorrectProgramId"] } });
            }
          }
          return simulated({ err: null, accounts: [{ lamports: 990000000n }] });
        });
        const sign = vi.fn().mockRejectedValue(new Error("Stop at the wallet prompt"));
        await expect(send(plan, { signTransaction: sign })).rejects.toThrow(
          prompts ? "Stop at the wallet prompt" : "Solana simulation failed"
        );
        expect(sign).toHaveBeenCalledTimes(prompts);
        expect(transport.rpc.sendTransaction).not.toHaveBeenCalled();
      }
    );

    it("snapshots order intent before asynchronous RPC preparation FESOL-56", async () => {
      const input = order();
      let resolveBlockhash!: (value: unknown) => void;
      transport.rpc.getLatestBlockhash.mockReturnValue({
        send: () =>
          new Promise((resolve) => {
            resolveBlockhash = resolve;
          }),
      });
      const preparing = prepareGmsolOrderTransactions({
        owner,
        action: { type: "create", orders: [input], atomic: false, existingPositionSizeUsd: undefined },
      });
      input.sizeDeltaUsd = 20n * 10n ** 30n;
      resolveBlockhash({
        context: { slot: 1n },
        value: { blockhash: lifetime.recentBlockhash, lastValidBlockHeight: 1n },
      });
      const plan = await preparing;
      expect(plan.action).toMatchObject({ type: "create", orders: [{ sizeDeltaUsd: 10n ** 31n }] });
      await expect(validateGmsolTransactionPlan(plan)).resolves.toBeDefined();
    });

    it.each([
      ["one lamport short", ordersReserve - 1n, "Insufficient SOL", "simulation", []],
      ["exactly funded", ordersReserve, "Solana transaction failed", "minting", [0]],
    ] as const)(
      "checks the remaining TP/SL reserve before signing a setup that is %s",
      async (_, postBalance, message, errorContext, counts) => {
        const tables = await frozenTables(solMarket);
        const plan = await build(
          [
            order("MarketIncrease", true, solMarket),
            order("LimitDecrease", true, solMarket),
            order("StopLossDecrease", true, solMarket),
          ],
          true,
          tables
        );
        const isOrder = (ix: Instruction) => gmsolName(ix) === "create_order_v2";
        transport.tables = tables;
        transport.rpc.getSignatureStatuses.mockReturnValue({
          send: async () => ({
            value: [{ err: { InstructionError: [0, "Custom"] }, confirmationStatus: "confirmed", slot: 2n }],
          }),
        });
        transport.rpc.simulateTransaction.mockReturnValue({
          send: async () => ({ context: { slot: 1n }, value: { err: null, accounts: [{ lamports: postBalance }] } }),
        });
        const signedOrderCounts: number[] = [];
        const phases: GmsolTransactionProgress["type"][] = [];
        const sending = send(plan, {
          onProgress: ({ type }) => phases.push(type),
          signTransaction: async (bytes) => {
            signedOrderCounts.push(decodeGmsolTransaction(bytes, plan).message.instructions.filter(isOrder).length);
            return signTransactionBytes(bytes);
          },
        });
        await expect(sending).rejects.toThrow(message);
        await expect(sending).rejects.toMatchObject({ errorContext });
        expect(signedOrderCounts).toEqual(counts);
        expect(phases).toEqual(errorContext === "minting" ? ["simulated", "sending", "sent"] : []);
        expect(getPendingGmsolSubmission(owner)).toBeUndefined();
      }
    );

    it("allows the exact remaining balance after crediting a prefunded empty escrow TRD-158", async () => {
      const tables = await frozenTables(solMarket);
      const plan = await build(
        [
          order("MarketIncrease", true, solMarket),
          order("LimitDecrease", true, solMarket),
          order("StopLossDecrease", true, solMarket),
        ],
        true,
        tables
      );
      transport.tables = tables;
      const { transactionCosts } = await validateGmsolTransactionPlan(plan);
      const current = new Set(transactionCosts[0].preparations.map((item) => item.address));
      const escrow = transactionCosts[1].preparations.find(
        (item) => item.kind === "escrowTokenAccount" && !current.has(item.address)
      )!;
      const prefunded = rentFor(0n);
      // The three requests need six escrows, three keeper fees, the actual message fee and wallet floor.
      const remaining = ordersReserve - prefunded;
      transport.rpc.getMultipleAccounts.mockImplementation((keys: string[]) => ({
        send: async () => ({
          value: keys.map((key) =>
            key === escrow.address
              ? {
                  owner: "11111111111111111111111111111111",
                  space: 0n,
                  lamports: prefunded,
                  executable: false,
                  data: ["", "base64"],
                }
              : null
          ),
        }),
      }));
      for (const short of [true, false]) {
        transport.rpc.simulateTransaction.mockReturnValue(
          simulated({ err: null, accounts: [{ lamports: remaining - (short ? 1n : 0n) }] })
        );
        const sign = vi.fn().mockRejectedValue(new Error("Stop before signing"));
        const error = await send(plan, { signTransaction: sign }).catch((error) => error);
        expect(error.message).toContain(short ? "Insufficient SOL" : "Stop before signing");
        if (short) {
          expect(JSON.parse(error.parentError.data.solana)).toMatchObject({
            requiredReserve: remaining.toString(),
            simulatedWalletBalance: (remaining - 1n).toString(),
          });
        }
        expect(sign).toHaveBeenCalledTimes(short ? 0 : 1);
        expect(transport.rpc.sendTransaction).not.toHaveBeenCalled();
      }
    });

    it.each([false, true])(
      "does not reserve a prepared ATA twice at the exact remaining balance (one short=%s)",
      async (short) => {
        const { plan, sign } = await splitSendFixture();
        const setup = decodeGmsolTransaction(plan.groups[0][0], plan).message.instructions;
        const ata = setup.find((ix) => ix.programAddress === SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID)!;
        const orders = decodeGmsolTransaction(plan.groups[1][0], plan).message.instructions;
        plan.groups[1][0] = encode(plan, [ata, ...orders]);
        // The setup already pays this ATA. Only an order, keeper, actual message fee and wallet floor remain.
        const remaining = rentFor(2472n) + 300000n + 5000n + rentFor(0n);
        transport.rpc.simulateTransaction
          .mockReturnValueOnce({
            send: async () => ({
              context: { slot: 5n },
              value: { err: null, accounts: [{ lamports: remaining - (short ? 1n : 0n) }] },
            }),
          })
          .mockReturnValue(simulated({ err: null, accounts: [{ lamports: rentFor(0n) }] }));
        const sending = send(plan, { signTransaction: sign });
        if (short) await expect(sending).rejects.toMatchObject({ parentError: { name: "GmsolInsufficientSolError" } });
        else expect((await sending).signatures).toHaveLength(2);
        expect(sign).toHaveBeenCalledTimes(short ? 0 : 2);
        expect(transport.rpc.getMultipleAccounts.mock.calls[0][1]).toMatchObject({ minContextSlot: 5n });
      }
    );

    it.each([
      ["simulation", 'Solana simulation failed: {"InstructionError":[0,"Custom"]}', []],
      ["funds", "Insufficient SOL for network and keeper fees, rent and wrapping", []],
      ["flag-before", "Solana trading is disabled", ["simulated"]],
      ["flag-after", "Solana trading is disabled", ["simulated", "sending"]],
      ["wallet-message", "Wallet returned a different transaction message", ["simulated", "sending"]],
    ] as const)(
      "blocks signing on preflight failure and blocks sending after the trading flag changes FESOL-56: %s",
      async (failure, message, expectedPhases) => {
        const { plan, sign } = await sendFixture();
        transport.rpc.simulateTransaction.mockReturnValue({
          send: async () => ({
            context: { slot: 1n },
            value: {
              err: failure === "simulation" ? { InstructionError: [0, "Custom"] } : null,
              accounts: [{ lamports: failure === "funds" ? rentFor(0n) - 1n : 990000000n }],
            },
          }),
        });
        if (failure === "flag-before") transport.flags.mockResolvedValue(false);
        if (failure === "flag-after") transport.flags.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
        if (failure === "wallet-message")
          sign.mockImplementationOnce(async () => {
            const changed = mutateInstructions(plan, (ix) => ix.slice(1));
            return changed.groups[0][0];
          });
        const phases: GmsolTransactionProgress["type"][] = [];
        const sending = send(plan, { signTransaction: sign, onProgress: ({ type }) => phases.push(type) });
        await expect(sending, failure).rejects.toMatchObject({ message });
        expect(phases, failure).toEqual(expectedPhases);
        expect(transport.rpc.sendTransaction, failure).not.toHaveBeenCalled();
        expect(sign.mock.calls.length, failure).toBe(failure === "flag-after" || failure === "wallet-message" ? 1 : 0);
      }
    );

    it.each([
      ["reject", "User rejected signature", 1],
      ["wallet", "Solana session changed before sending", 1],
      ["expired-before", "Transaction blockhash has expired; rebuild before signing", 0],
      ["expired-after", "The transaction expired and was not sent. Please try again.", 1],
      ["signature", "Invalid wallet signature", 1],
      ["fee", "Cannot estimate network fees for this blockhash", 0],
    ] as const)(
      "does not broadcast after rejection, wallet changes, expiry or an invalid signature FESOL-56: %s",
      async (failure, message, prompts) => {
        const { plan, sign } = await sendFixture();
        if (failure === "fee") {
          // A fee from an earlier attempt must not authorize this prompt.
          transport.flags.mockResolvedValueOnce(false);
          await expect(send(plan, { signTransaction: sign })).rejects.toThrow("Solana trading is disabled");
          transport.rpc.getFeeForMessage.mockReturnValue({ send: async () => ({ value: null }) });
        }
        let connected: string | undefined = owner;
        if (failure === "reject") sign.mockRejectedValueOnce(new Error("User rejected signature"));
        if (failure === "wallet")
          sign.mockImplementationOnce(async (bytes) => {
            connected = other;
            return signTransactionBytes(bytes);
          });
        if (failure === "signature") sign.mockImplementationOnce(async (bytes) => bytes);
        if (failure === "expired-before") transport.rpc.getBlockHeight.mockReturnValue({ send: async () => 2n });
        if (failure === "expired-after")
          transport.rpc.getBlockHeight
            .mockReturnValueOnce({ send: async () => 1n })
            .mockReturnValue({ send: async () => 2n });
        const phases: GmsolTransactionProgress["type"][] = [];
        const error = await send(plan, {
          getWalletAddress: () => connected,
          signTransaction: sign,
          onProgress: ({ type }) => phases.push(type),
        }).catch((caught: unknown) => caught);
        expect(error, failure).toBeInstanceOf(GmsolTransactionError);
        expect(error, failure).toMatchObject({ message });
        expect(transport.rpc.sendTransaction, failure).not.toHaveBeenCalled();
        expect(sign.mock.calls.length, failure).toBe(prompts);
        expect(phases, failure).toEqual(prompts ? ["simulated", "sending"] : []);
      }
    );
  });

  describe("native SOL signing", () => {
    async function prepareNativeSend() {
      const { plan, sign } = await nativeSendFixture();
      // The original blockhash has expired by the second prompt; only one the sender fetched after the setup is valid.
      const fresh = mockFreshBlockhash();
      transport.rpc.getEpochInfo.mockReturnValue({ send: async () => ({ blockHeight: 2n, absoluteSlot: 2n }) });
      transport.rpc.getBlockHeight
        .mockReturnValueOnce({ send: async () => 1n })
        .mockReturnValueOnce({ send: async () => 1n })
        .mockReturnValue({ send: async () => 2n });
      const stored: unknown[][] = [];
      transport.rpc.getSignatureStatuses.mockImplementation(() => ({
        send: async () => {
          const record = getPendingGmsolSubmission(owner);
          stored.push([
            record?.lastValidBlockHeight,
            record?.confirmedSignatures,
            record?.wrappedLamports,
            record?.ownWrapLamports,
            record?.origin,
          ]);
          const status = stored.length === 2 ? null : { err: null, confirmationStatus: "confirmed", slot: 2n };
          return { context: { slot: 2n }, value: [status] };
        },
      }));
      let prompts = 0;
      let secondPrompt!: () => void;
      const prompted = new Promise<void>((resolve) => (secondPrompt = resolve));
      sign.mockImplementation(async (bytes) => {
        if (++prompts === 2) secondPrompt();
        return signTransactionBytes(bytes);
      });
      const submit = () =>
        send(plan, {
          origin: "tradebox",
          signTransaction: sign,
          // Settles only at the second prompt, so a send that waits for the setup's refresh first never gets there.
          onConfirmed: () => prompted,
        });
      return { plan, fresh, stored, sign, submit };
    }

    it.each(["simulation", "preflight", "confirmation"] as const)(
      "preserves prepared WSOL and SOL failure through recovery after %s",
      async (stage) => {
        const { plan, sign } = await nativeSendFixture();
        const err = { InstructionError: [1, { Custom: 1 }] };
        const logs = [
          "Program 11111111111111111111111111111111 invoke [1]",
          "Transfer: insufficient lamports 1, need 2",
          "Program 11111111111111111111111111111111 failed: custom program error: 0x1",
        ];
        transport.rpc.getTransaction.mockReturnValue({ send: async () => ({ meta: { logMessages: logs } }) });
        let checkpoint: ReturnType<typeof getPendingGmsolSubmission>;
        if (stage === "simulation") {
          transport.rpc.simulateTransaction
            .mockReturnValueOnce(simulated({ err: null, accounts: [{ lamports: 990000000n }] }))
            .mockReturnValue(simulated({ err, logs }));
        } else if (stage === "preflight") {
          transport.rpc.sendTransaction
            .mockImplementationOnce((wire: string) => ({ send: async () => signatureOfWire(wire) }))
            .mockReturnValue({
              send: async () => {
                throw getSolanaErrorFromJsonRpcError({
                  code: -32002,
                  message: "Transaction simulation failed",
                  data: { err, logs },
                });
              },
            });
        } else {
          transport.rpc.getSignatureStatuses
            .mockReturnValueOnce({ send: async () => ({ value: [confirmed] }) })
            .mockReturnValue({
              send: async () => {
                if (!checkpoint) checkpoint = structuredClone(getPendingGmsolSubmission(owner));
                return { value: [{ ...confirmed, err }] };
              },
            });
        }
        const error = await send(plan, { origin: "tradebox", signTransaction: sign }).catch((error) => error);
        expect(error).toBeInstanceOf(GmsolTransactionError);
        const parsed = JSON.stringify(parseError(error));
        expect(parsed).toContain(stage === "preflight" ? "custom program error" : "InstructionError");
        expect(parsed).toContain("Transfer: insufficient lamports");
        expect(classifyOrderFailure(error).debug).toContain("Transfer: insufficient lamports");
        expect(error.confirmedSignatures).toHaveLength(1);
        expect(error.wrappedLamports).toBe(3_000_000n);
        expect(classifyOrderFailure(error)).toMatchObject({
          submission: "failed",
          failure: "prepared",
          insufficientSol: true,
        });
        expect(sign).toHaveBeenCalledTimes(stage === "simulation" ? 1 : 2);
        expect(getPendingGmsolSubmission(owner)).toBeUndefined();
        if (stage === "confirmation") {
          expect(checkpoint?.confirmedSignatures).toEqual(error.confirmedSignatures);
          expect(checkpoint?.signature).toBe(error.failedSignature);
          // Restore the actual sender-written checkpoint, rather than inventing a recovery shape.
          setPendingGmsolSubmission(owner, checkpoint && { ...checkpoint, origin: checkpoint.origin });
          setIsSolanaNetworkSelected(true);
          solanaActiveSession.publishWallet({ address: owner, signTransaction: sign });
          const lease = gmsolOrderSubmitter.acquire({ owner, holder: "check", onConfirmed: async () => undefined })!;
          try {
            const recovered = await lease.checkPending().catch((error) => error);
            expect(classifyOrderFailure(recovered)).toMatchObject({
              submission: "failed",
              failure: "prepared",
              insufficientSol: true,
              signatures: [...error.confirmedSignatures, error.failedSignature],
            });
            expect(recovered.wrappedLamports).toBe(3_000_000n);
            expect(sign).toHaveBeenCalledTimes(2);
          } finally {
            lease.release();
            solanaActiveSession.publishWallet(undefined);
            setIsSolanaNetworkSelected(false);
          }
        }
      }
    );

    it.each([
      ["stale", 0, () => transport.balances.mockResolvedValue(wsol(5_000_000n))],
      [
        "changed-after-signing",
        1,
        () => transport.balances.mockResolvedValueOnce(wsol(2_000_000n)).mockResolvedValue(wsol(5_000_000n)),
      ],
      ["unavailable", 0, () => transport.balances.mockRejectedValue(new Error("RPC unavailable"))],
    ] as const)(
      "refuses to broadcast native wrapping when the wallet WSOL snapshot is %s TRD-72",
      async (failure, prompts, arrange) => {
        const { sign, submit } = await prepareNativeSend();
        arrange();
        const result = await submit().catch((error: unknown) => error);
        expect(result instanceof GmsolTransactionError, failure).toBe(true);
        expect(sign.mock.calls.length, failure).toBe(prompts);
        expect(transport.rpc.sendTransaction.mock.calls.length, failure).toBe(0);
      }
    );

    it("signs native wrapping only against an unchanged wallet WSOL snapshot TRD-72", async () => {
      const { plan, fresh, stored, sign, submit } = await prepareNativeSend();
      expect(plan.wrappedSolBalance).toBe(2_000_000n);
      const result = await submit();
      expect(result instanceof GmsolTransactionError).toBe(false);
      expect(sign.mock.calls.length).toBe(2);
      expect(transport.rpc.sendTransaction.mock.calls.length).toBe(2);
      const setup = [result.signatures[0]];
      expect(stored).toEqual([
        ["1", undefined, undefined, "3000000", "tradebox"],
        ["3", setup, "3000000", undefined, "tradebox"],
        ["3", setup, "3000000", undefined, "tradebox"],
      ]);
      const signedOrders = decodeGmsolTransaction(sign.mock.calls[1][0], { ...plan, ...fresh });
      expect(signedOrders.compiled.lifetimeToken).toBe(fresh.recentBlockhash);
      expect([...signedOrders.message.instructions]).toEqual([
        ...decodeGmsolTransaction(plan.groups[1][0], plan).message.instructions,
      ]);
    });
  });

  describe("wallet prompts", () => {
    it("ends an unanswered wallet prompt at 120 s and never sends a later signature TRD-72", async () => {
      const { plan, sign } = await sendFixture();
      let open!: () => void;
      const prompted = new Promise<void>((resolve) => (open = resolve));
      let answer!: () => void;
      const answered = new Promise<void>((resolve) => (answer = resolve));
      sign.mockImplementationOnce(async (bytes) => {
        open();
        await answered;
        return signTransactionBytes(bytes);
      });
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      let settled = false;
      const sending = send(plan, { signTransaction: sign });
      void sending
        .catch(() => undefined)
        .finally(() => {
          settled = true;
        });
      await prompted;
      await vi.advanceTimersByTimeAsync(119_999);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await expect(sending).rejects.toMatchObject({
        parentError: expect.any(SolanaWalletPromptTimeoutError),
        errorContext: "sending",
        submittedSignatures: [],
        pendingSignature: undefined,
      });
      vi.useRealTimers();
      answer();
      await sign.mock.results[0].value;
      // A send after the late signature would first need real signature verification and RPC reads.
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(sign).toHaveBeenCalledTimes(1);
      expect(transport.rpc.sendTransaction).not.toHaveBeenCalled();
      expect(getPendingGmsolSubmission(owner)).toBeUndefined();
    });

    it("ends an expired wallet confirmation without another prompt or broadcast TRD-72", async () => {
      const { plan, sign } = await sendFixture();
      mockFreshBlockhash();
      transport.rpc.getLatestBlockhash.mockClear();
      transport.rpc.getBlockHeight
        .mockReturnValueOnce({ send: async () => 1n })
        .mockReturnValueOnce({ send: async () => 2n });

      const result = await send(plan, { signTransaction: sign }).catch((error: unknown) => error);

      expect(sign).toHaveBeenCalledTimes(1);
      expect(transport.rpc.getLatestBlockhash).not.toHaveBeenCalled();
      expect(transport.rpc.sendTransaction).not.toHaveBeenCalled();
      expect(getPendingGmsolSubmission(owner)).toBeUndefined();
      expect(result).toBeInstanceOf(GmsolTransactionError);
      expect(result).toMatchObject({
        parentError: expect.any(GmsolSignatureExpiredError),
        errorContext: "sending",
        pendingSignature: undefined,
        submittedSignatures: [],
      });
    });

    it("preserves confirmed preparation when the later order signature is rejected FESOL-56", async () => {
      const { plan, sign } = await splitSendFixture();
      await expect(validateGmsolTransactionPlan(plan)).resolves.toBeDefined();
      const rejection = Object.assign(new Error("User rejected order"), { code: 4001 });
      const { promise: ordersPrompted, resolve: openOrderPrompt } = Promise.withResolvers<void>();
      sign.mockImplementationOnce(signTransactionBytes).mockImplementationOnce(async () => {
        openOrderPrompt();
        throw rejection;
      });
      const confirmedSignatures: string[] = [];
      const phases: GmsolTransactionProgress["type"][] = [];
      const error = await send(plan, {
        signTransaction: sign,
        onProgress: ({ type }) => phases.push(type),
        onConfirmed: async ({ signature }) => {
          // Finish in the next turn after the second prompt rejects, never before that prompt can open.
          await ordersPrompted;
          await sleep(0);
          confirmedSignatures.push(signature);
        },
      }).catch((error: unknown) => error);
      expect(error).toBeInstanceOf(GmsolTransactionError);
      const failure = error as GmsolTransactionError;
      expect(failure.parentError).toBe(rejection);
      expect(parseError(failure)).toMatchObject({
        errorContext: "sending",
        parentError: { isUserRejectedError: true },
      });
      expect(failure.submittedSignatures).toEqual(confirmedSignatures);
      expect(failure.confirmedSignatures).toEqual(confirmedSignatures);
      expect(phases).toEqual(["simulated", "sending", "sent", "confirmed", "simulated", "sending"]);
      expect(confirmedSignatures).toHaveLength(1);
      expect(failure.pendingSignature).toBeUndefined();
      expect(transport.rpc.sendTransaction).toHaveBeenCalledTimes(1);
    });

    it.each(["without lookup tables", "with frozen lookup tables"] as const)(
      "broadcasts the wallet's exact Lighthouse-protected message %s TRD-72",
      async (mode) => {
        const tables = mode === "with frozen lookup tables" ? await frozenTables() : {};
        const plan = await build([order()], false, tables);
        transport.tables = { ...emptyLookupTables(), ...tables };
        plan.lookupTables = transport.tables;
        const signedBytes = await signTransactionBytes(
          copySolanaBytes(getTransactionEncoder().encode(walletMessage(plan, (ix) => ix)))
        );
        const signed = getTransactionDecoder().decode(signedBytes);
        const result = await send(plan, { signTransaction: async () => signedBytes });
        expect(result.signatures).toEqual([getSignatureFromTransaction(signed)]);
        const sent = getTransactionDecoder().decode(
          copySolanaBytes(getBase64Encoder().encode(transport.rpc.sendTransaction.mock.lastCall![0]))
        );
        expect(copySolanaBytes(sent.messageBytes)).toEqual(copySolanaBytes(signed.messageBytes));
      }
    );

    it("blocks broadcast when the signed Lighthouse simulation fails TRD-72", async () => {
      const { plan } = await sendFixture();
      const signedBytes = await signTransactionBytes(
        copySolanaBytes(getTransactionEncoder().encode(walletMessage(plan, (ix) => ix)))
      );
      transport.rpc.simulateTransaction
        .mockReturnValueOnce({
          send: async () => ({
            context: { slot: 1n },
            value: { err: null, accounts: [{ lamports: 990000000n }] },
          }),
        })
        .mockReturnValueOnce({
          send: async () => ({
            context: { slot: 1n },
            value: { err: { InstructionError: [0, "Custom"] }, logs: null },
          }),
        });
      const sending = send(plan, { signTransaction: async () => signedBytes });
      await expect(sending).rejects.toThrow("Solana simulation failed");
      await expect(sending).rejects.toMatchObject({ errorContext: "simulation" });
      expect(transport.rpc.sendTransaction).not.toHaveBeenCalled();
    });
  });

  describe("a compute budget raised by the wallet", () => {
    const signRaised = (plan: GmsolTransactionPlan, bytes: Uint8Array) =>
      signTransactionBytes(
        encode(plan, raiseComputeBudget([...decodeGmsolTransaction(bytes, plan).message.instructions], false))
      );

    it("refuses a fee the wallet cannot pay before broadcasting TRD-468", async () => {
      const { plan } = await sendFixture();
      transport.rpc.simulateTransaction.mockImplementation((_, { sigVerify }) => ({
        send: async () => ({
          context: { slot: 1n },
          value: { err: sigVerify ? "InsufficientFundsForFee" : null, logs: [], accounts: [{ lamports: 990000000n }] },
        }),
      }));
      const error = await send(plan, { signTransaction: (bytes) => signRaised(plan, bytes) }).catch((e: unknown) => e);
      expect(classifyOrderFailure(error)).toMatchObject({ submission: "failed", insufficientSol: true });
      expect(transport.rpc.sendTransaction).not.toHaveBeenCalled();
      expect(getPendingGmsolSubmission(owner)).toBeUndefined();
    });

    it("simulates and broadcasts exactly the batch the wallet signed TRD-468", async () => {
      const { plan } = await splitSendFixture();
      let signed: Uint8Array[] = [];
      const signAllTransactions = async (all: Uint8Array[]) =>
        (signed = await Promise.all(all.map((bytes) => signRaised(plan, bytes))));
      await send(plan, { signAllTransactions });
      const toWire = (bytes: Uint8Array) => getBase64EncodedWireTransaction(getTransactionDecoder().decode(bytes));
      const [setup, order] = signed.map(toWire);
      // The first simulation precedes the prompt; then each signed transaction gets the balance check and a verified run.
      expect(transport.rpc.simulateTransaction.mock.calls.slice(1).map(([wire]) => wire)).toEqual([
        ...[setup, setup],
        ...[order, order],
      ]);
      expect(transport.rpc.sendTransaction.mock.calls.map(([wire]) => wire)).toEqual([setup, order]);
    });

    it.each([
      ["a price over the cap", 1_000_001n, true, false],
      ["a fee over the balance", 1_000_000n, false, true],
    ])(
      "sends no setup when the wallet signs its order with %s TRD-468",
      async (_, price, isSetupRaised, insufficientSol) => {
        const { plan } = await splitSendFixture();
        const signAllTransactions = async ([setup, order]: Uint8Array[]) => {
          const [limit, planned, ...rest] = decodeGmsolTransaction(order, plan).message.instructions;
          const raised = encode(plan, [limit, { ...planned, data: computeUnitPrice(price) }, ...rest]);
          const raisedMessage = getBase64Decoder().decode(getTransactionDecoder().decode(raised).messageBytes);
          transport.rpc.getFeeForMessage.mockImplementation((message) => ({
            send: async () => ({ value: message === raisedMessage ? 990000000n : 5000n }),
          }));
          return Promise.all([
            isSetupRaised ? signRaised(plan, setup) : signTransactionBytes(setup),
            signTransactionBytes(raised),
          ]);
        };
        const error = await send(plan, { signAllTransactions }).catch((e: unknown) => e);
        expect(classifyOrderFailure(error)).toMatchObject({ submission: "failed", insufficientSol });
        expect(transport.rpc.sendTransaction).not.toHaveBeenCalled();
      }
    );

    it("sends no setup when the wallet leaves its order unsigned TRD-468", async () => {
      const { plan } = await splitSendFixture();
      const signAllTransactions = async ([setup, order]: Uint8Array[]) => [await signTransactionBytes(setup), order];
      await expect(send(plan, { signAllTransactions })).rejects.toThrow("Invalid wallet signature");
      expect(transport.rpc.sendTransaction).not.toHaveBeenCalled();
    });
  });

  describe("confirmation and rebroadcast", () => {
    async function startPolling(polls: readonly unknown[], blockHeight = 1n) {
      // Signing awaits real WebCrypto, so only the polling clock is faked.
      vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
      const { plan, sign } = await sendFixture();
      const queue: unknown[] = [...polls];
      let polled!: () => void;
      const firstPoll = new Promise<void>((resolve) => (polled = resolve));
      transport.rpc.getSignatureStatuses.mockImplementation(() => ({
        send: async () => {
          polled();
          const status = queue.shift() ?? null;
          if (status === "error") throw new Error("429 Too Many Requests");
          return { context: { slot: 3n }, value: [status] };
        },
      }));
      transport.rpc.getEpochInfo.mockReturnValue({ send: async () => ({ blockHeight, absoluteSlot: 3n }) });
      let settled = false;
      const phases: GmsolTransactionProgress["type"][] = [];
      const sending = send(plan, { signTransaction: sign, onProgress: ({ type }) => phases.push(type) }).then(
        (result) => ({ result, error: undefined }),
        (error: GmsolTransactionError) => ({ result: undefined, error })
      );
      void sending.finally(() => {
        settled = true;
      });
      await firstPoll;
      return { sending, phases, isSettled: () => settled };
    }

    it.each([
      ["a not-yet-visible then processed status", [null, processed, confirmed]],
      ["an RPC error", ["error", confirmed]],
    ] as const)("keeps polling after %s until the signature confirms TRD-72", async (_, polls) => {
      const { sending } = await startPolling(polls);
      await vi.advanceTimersByTimeAsync(polls.length * 1_000);
      const { result } = await sending;
      expect(result?.signatures).toHaveLength(1);
      expect(transport.rpc.getSignatureStatuses).toHaveBeenCalledTimes(polls.length);
    });

    it.each(["status", "finalized height", "second history lookup"])(
      "retains the signature at 90 s even with a delayed %s TRD-72",
      async (stage) => {
        const { sending, phases, isSettled } = await startPolling([]);
        await vi.advanceTimersByTimeAsync(88_000);
        let signal: AbortSignal | undefined;
        const delayed = {
          send: async ({ abortSignal }: { abortSignal: AbortSignal }) => {
            signal = abortSignal;
            await sleep(5_000);
            return stage === "finalized height"
              ? { blockHeight: 2n, absoluteSlot: 3n }
              : { context: { slot: 3n }, value: [confirmed] };
          },
        };
        if (stage === "finalized height") {
          transport.rpc.getEpochInfo.mockReturnValueOnce(delayed);
        } else {
          if (stage === "second history lookup") {
            transport.rpc.getSignatureStatuses.mockReturnValueOnce({
              send: async () => ({ context: { slot: 3n }, value: [null] }),
            });
            transport.rpc.getEpochInfo.mockReturnValueOnce({
              send: async () => ({ blockHeight: 2n, absoluteSlot: 3n }),
            });
          }
          transport.rpc.getSignatureStatuses.mockReturnValueOnce(delayed);
        }
        await vi.advanceTimersByTimeAsync(1_999);
        expect(isSettled()).toBe(false);
        expect(signal?.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(isSettled()).toBe(true);
        expect(signal?.aborted).toBe(true);
        const { error } = await sending;
        expect(phases).toEqual(["simulated", "sending", "sent"]);
        expect(error?.message).toContain("before retrying");
        expect(error?.errorContext).toBe("pending");
        await vi.advanceTimersByTimeAsync(5_000);
        expect(getPendingGmsolSubmission(owner)).toMatchObject({
          signature: error?.pendingSignature,
          lastValidBlockHeight: "1",
        });
      }
    );

    it("clears an unseen signature only after its blockhash provably expires TRD-72", async () => {
      const { sending, phases } = await startPolling([], 2n);
      await vi.advanceTimersByTimeAsync(2_000);
      const { error } = await sending;
      expect(phases).toEqual(["simulated", "sending", "sent"]);
      expect(error?.parentError).toBeInstanceOf(GmsolSubmissionExpiredError);
      expect(error?.errorContext).toBe("pending");
      expect([error?.pendingSignature, error?.submittedSignatures]).toEqual([undefined, []]);
      expect(getPendingGmsolSubmission(owner)).toBeUndefined();
    });

    it("confirms the original signature without resending after trading is disabled TRD-72", async () => {
      const { sending } = await startPolling([processed, processed, processed, confirmed]);
      transport.flags.mockResolvedValue(false);
      await vi.advanceTimersByTimeAsync(3_000);
      expect((await sending).result?.signatures).toHaveLength(1);
      expect(transport.rpc.sendTransaction).toHaveBeenCalledTimes(1);
    });

    it("does not resend when a slow flag read finishes after confirmation TRD-72", async () => {
      const { sending } = await startPolling([processed, processed, processed, processed, processed, confirmed]);
      transport.flags.mockClear().mockImplementation(async () => {
        await sleep(4_000);
        return true;
      });
      await vi.advanceTimersByTimeAsync(5_000);
      expect((await sending).result?.signatures).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(transport.rpc.sendTransaction).toHaveBeenCalledTimes(1);
      expect(transport.flags).toHaveBeenCalledTimes(1);
    });

    it("keeps polling with only one outstanding rebroadcast and cancels it on confirmation TRD-72", async () => {
      const { sending } = await startPolling([processed, processed, processed, processed, processed, confirmed]);
      const signals: AbortSignal[] = [];
      transport.rpc.sendTransaction.mockImplementation((wire: string) => ({
        send: async ({ abortSignal }: { abortSignal: AbortSignal }) => {
          signals.push(abortSignal);
          await sleep(6_000);
          return signatureOfWire(wire);
        },
      }));
      await vi.advanceTimersByTimeAsync(5_000);
      expect((await sending).result?.signatures).toHaveLength(1);
      expect(signals.map((signal) => signal.aborted)).toEqual([true]);
      await vi.advanceTimersByTimeAsync(6_000);
      expect(transport.rpc.sendTransaction).toHaveBeenCalledTimes(2);
    });

    it.each([
      ["accepted resend", "accepted", [null, null, null, confirmed], [0, 2_000]],
      ["rate-limited resend", "rejected", [null, null, null, confirmed], [0, 2_000]],
      ["preflight rejection on resend", "preflight", [null, null, null, confirmed], [0, 2_000]],
      [
        "repeated preflight rejections on resend",
        "preflight",
        [null, null, null, null, null, confirmed],
        [0, 2_000, 4_000],
      ],
      [
        "processed status across two resends",
        "accepted",
        [null, processed, processed, processed, processed, confirmed],
        [0, 2_000, 4_000],
      ],
    ] as const)(
      "resends the same signed bytes every 2 s without preflight until a confirmed status arrives TRD-72: %s",
      async (_, resend, polls, offsets) => {
        const preflightRejection = getSolanaErrorFromJsonRpcError({
          code: -32002,
          message: "Transaction simulation failed",
          data: { err: "AlreadyProcessed", logs: [] },
        });
        vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
        const { plan, sign } = await sendFixture();
        const sends: { at: number; wire: string; config: object }[] = [];
        transport.rpc.sendTransaction.mockImplementation((wire: string, config: object) => ({
          send: async () => {
            sends.push({ at: Date.now(), wire, config });
            if (sends.length > 1 && resend === "rejected") throw new Error("429 Too Many Requests");
            if (sends.length > 1 && resend === "preflight") throw preflightRejection;
            return signatureOfWire(wire);
          },
        }));
        const statuses: unknown[] = [...polls];
        const pendingAtPolls: (string | undefined)[] = [];
        let polled!: () => void;
        const firstPoll = new Promise<void>((resolve) => (polled = resolve));
        transport.rpc.getSignatureStatuses.mockImplementation(() => ({
          send: async () => {
            polled();
            pendingAtPolls.push(getPendingGmsolSubmission(owner)?.signature);
            return { context: { slot: 3n }, value: [statuses.shift() ?? null] };
          },
        }));
        const sending = send(plan, { signTransaction: sign });
        await firstPoll;
        await vi.advanceTimersByTimeAsync((polls.length - 1) * 1_000);
        const { signatures } = await sending;
        await vi.advanceTimersByTimeAsync(10_000);
        expect(
          sends.map(({ at }) => at - sends[0].at),
          resend
        ).toEqual(offsets);
        expect(new Set(sends.map(({ wire }) => wire)).size).toBe(1);
        expect(sends.map(({ config }) => config)).toEqual([
          {
            encoding: "base64",
            skipPreflight: false,
            preflightCommitment: "confirmed",
            minContextSlot: 1n,
            maxRetries: 0n,
          },
          ...offsets.slice(1).map(() => ({ encoding: "base64", skipPreflight: true, maxRetries: 0n })),
        ]);
        expect(pendingAtPolls, resend).toEqual(Array(polls.length).fill(signatures[0]));
      }
    );
  });

  describe("broadcast and reconciliation", () => {
    it.each([
      "InsufficientFundsForFee",
      { InsufficientFundsForRent: { account_index: 0 } },
      { InstructionError: [1, { Custom: 1 }] },
    ])("attributes a confirmed SOL failure and its pending recovery: %j", async (err) => {
      const { plan, sign } = await sendFixture();
      transport.rpc.getSignatureStatuses.mockReturnValue({ send: async () => ({ value: [{ ...confirmed, err }] }) });
      transport.rpc.getTransaction.mockReturnValue({
        send: async () => ({
          meta: {
            logMessages: [
              "Program 11111111111111111111111111111111 invoke [2]",
              "Transfer: insufficient lamports 1, need 2",
              "Program 11111111111111111111111111111111 failed: custom program error: 0x1",
            ],
          },
        }),
      });
      const error = await send(plan, { signTransaction: sign }).catch((error) => error);
      expect(classifyOrderFailure(error)).toMatchObject({
        submission: "failed",
        failure: undefined,
        insufficientSol: true,
      });
      expect(error.failedSignature).toBeDefined();
      expect(getPendingGmsolSubmission(owner)).toBeUndefined();
      setPendingGmsolSubmission(owner, {
        signature: error.failedSignature,
        orderAddresses: [],
        operation: "create",
        origin: "tradebox",
      });
      setIsSolanaNetworkSelected(true);
      solanaActiveSession.publishWallet({ address: owner, signTransaction: sign });
      const submission = gmsolOrderSubmitter.acquire({ owner, holder: "check", onConfirmed: async () => undefined })!;
      try {
        const recovered = await submission.checkPending().catch((error) => error);
        expect(classifyOrderFailure(recovered)).toMatchObject({
          submission: "failed",
          failure: undefined,
          insufficientSol: true,
          signatures: [...error.confirmedSignatures, error.failedSignature],
        });
        expect(getPendingGmsolSubmission(owner)).toBeUndefined();
      } finally {
        submission.release();
        solanaActiveSession.publishWallet(undefined);
        setIsSolanaNetworkSelected(false);
      }
    });

    it("keeps a known failed signature when transaction diagnostics are unavailable", async () => {
      const { plan } = await sendFixture();
      transport.rpc.getSignatureStatuses.mockReturnValue({
        send: async () => ({ value: [{ ...confirmed, err: { InstructionError: [1, { Custom: 1 }] } }] }),
      });
      transport.rpc.getTransaction.mockReturnValue({
        send: async () => {
          throw new Error("history unavailable");
        },
      });
      const error = await send(plan).catch((error) => error);
      expect(classifyOrderFailure(error)).toMatchObject({
        submission: "failed",
        failure: undefined,
        insufficientSol: false,
      });
      expect(error.failedSignature).toBeDefined();
      expect(getPendingGmsolSubmission(owner)).toBeUndefined();
    });

    async function expectDefinitiveSendRejection(replaced: boolean) {
      const { plan, sign } = await sendFixture();
      const rejection = getSolanaErrorFromJsonRpcError({
        code: -32002,
        message: "Transaction simulation failed",
        data: { err: { InsufficientFundsForRent: { account_index: 1 } }, logs: [] },
      });
      transport.rpc.sendTransaction.mockImplementationOnce(() => ({
        send: async () => {
          if (replaced) {
            setPendingGmsolSubmission(owner, {
              origin: undefined,
              ...getPendingGmsolSubmission(owner)!,
              signature: foreignSignature,
            });
          }
          throw rejection;
        },
      }));
      const attempt = () => send(plan, { signTransaction: sign });
      await expect(attempt()).rejects.toMatchObject({
        parentError: { name: "GmsolInsufficientSolError", parentError: rejection },
        errorContext: "sending",
        pendingSignature: undefined,
        submittedSignatures: [],
      });
      return attempt;
    }

    async function retainBroadcast() {
      const { plan, sign } = await sendFixture();
      transport.rpc.sendTransaction.mockReturnValue({
        send: async () => {
          throw new Error("transport timeout");
        },
      });
      const attempt = () => send(plan, { signTransaction: sign });
      const firstAttempt = attempt();
      await firstAttempt.catch(() => undefined);
      return { attempt, firstAttempt, sign, retained: getPendingGmsolSubmission(owner)! };
    }

    async function retainedBeforeRefusedRetry() {
      const { attempt, retained } = await retainBroadcast();
      await attempt().catch(() => undefined);
      return retained;
    }

    it("confirms a real Ed25519 signature and preserves confirmed success when refresh fails FESOL-56", async () => {
      const { plan, sign } = await sendFixture();
      const result = await send(plan, {
        signTransaction: sign,
        onConfirmed: async () => {
          throw new Error("API indexing delayed");
        },
      });
      expect(result.signatures).toHaveLength(1);
      expect(result.slot).toBe(2n);
      expect(result.refreshErrors).toHaveLength(1);
      expect(sign).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["its signature", "editCollateral", "MarketIncrease", "position-A", undefined],
      ["another signature", "triggers", "StopLossDecrease", "position-B", "order-B"],
    ] as const)("isolates observers if the RPC returns %s", async (reply, origin, kind, positionKey, orderKey) => {
      transport.tables = await frozenTables();
      let atBroadcast: PendingGmsolSubmission | undefined;
      transport.rpc.sendTransaction.mockImplementation((wire: string) => ({
        send: async () => {
          atBroadcast = getPendingGmsolSubmission(owner);
          return reply === "another signature" ? foreignSignature : signatureOfWire(wire);
        },
      }));
      setIsSolanaNetworkSelected(true);
      solanaActiveSession.publishWallet({ address: owner, signTransaction: signTransactionBytes });
      const lease = gmsolOrderSubmitter.acquire({ owner, holder: "send", onConfirmed: async () => undefined })!;
      try {
        const target: GmsolSubmissionTarget = { positionKey, orderKey };
        const phases: GmsolTransactionProgress["type"][] = [];
        const observerError = new Error("progress observer failed");
        const sending = lease.submit(
          { type: "create", orders: [order(kind)], atomic: false, existingPositionSizeUsd: undefined },
          {
            origin,
            target,
            onProgress: ({ type }) => {
              phases.push(type);
              throw observerError;
            },
          }
        );
        target.positionKey = "other position";
        target.orderKey = "other order";
        const outcome = await sending.catch((error: unknown) => error);
        const signature = signatureOfWire(transport.rpc.sendTransaction.mock.calls[0][0]);
        expect([atBroadcast?.signature, atBroadcast?.origin, atBroadcast?.positionKey, atBroadcast?.orderKey]).toEqual([
          signature,
          origin,
          positionKey,
          orderKey,
        ]);
        if (reply === "another signature") {
          expect(phases).toEqual(["simulated", "sending"]);
          expect(outcome).toBeInstanceOf(GmsolTransactionError);
          expect(outcome).toMatchObject({
            parentError: new Error("RPC returned an unexpected transaction signature"),
            errorContext: "sending",
            pendingSignature: signature,
            submittedSignatures: [],
            confirmedSignatures: [],
          });
          expect(getPendingGmsolSubmission(owner)).toEqual(atBroadcast);
          expect(transport.rpc.getSignatureStatuses).not.toHaveBeenCalled();
        } else {
          expect(phases).toEqual(["simulated", "sending", "sent", "confirmed"]);
          expect(outcome).toMatchObject({ signatures: [signature], refreshErrors: Array(4).fill(observerError) });
          expect(getPendingGmsolSubmission(owner)).toBeUndefined();
        }
      } finally {
        lease.release();
        solanaActiveSession.publishWallet(undefined);
        setIsSolanaNetworkSelected(false);
      }
    });

    it("recovers from a definitive send rejection once its own signature is cleared TRD-72", async () => {
      const attempt = await expectDefinitiveSendRejection(false);
      expect(getPendingGmsolSubmission(owner)).toBeUndefined();
      expect(await reconcileGmsolSubmission(owner)).toBeUndefined();
      expect((await attempt()).signatures).toHaveLength(1);
    });

    it("does not clear another submission after its own broadcast is definitively rejected TRD-72", async () => {
      await expectDefinitiveSendRejection(true);
      expect(getPendingGmsolSubmission(owner)?.signature).toBe(foreignSignature);
    });

    it("retains an ambiguous broadcast signature for reconciliation FESOL-56", async () => {
      const { plan, sign } = await sendFixture();
      transport.rpc.sendTransaction.mockReturnValue({
        send: async () => {
          throw new Error("RPC timeout");
        },
      });
      try {
        await send(plan, { signTransaction: sign });
        throw new Error("Expected an ambiguous send failure");
      } catch (error) {
        expect(error).toBeInstanceOf(GmsolTransactionError);
        const failure = error as GmsolTransactionError;
        expect(failure.pendingSignature).toMatch(/^[1-9A-HJ-NP-Za-km-z]{80,90}$/);
        expect(failure.submittedSignatures).toEqual([]);
        expect(failure.message).toContain("before retrying");
      }
    });

    it("blocks another signature while the first broadcast is still retained FESOL-56", async () => {
      const { attempt, firstAttempt, sign, retained } = await retainBroadcast();
      await expect(firstAttempt).rejects.toThrow("before retrying");
      expect(retained.orderAddresses).toHaveLength(1);
      expect(getPendingGmsolSubmission(other)).toBeUndefined();
      const signatures = sign.mock.calls.length;
      await expect(attempt()).rejects.toThrow("before retrying");
      expect(sign.mock.calls.length).toBe(signatures);
    });

    it.each([
      ["missing", null],
      ["processed", processed],
      ["unavailable", new Error("Solana RPC unavailable")],
    ] as const)("keeps a retained broadcast unresolved when its status is %s FESOL-56", async (_, status) => {
      const retained = await retainedBeforeRefusedRetry();
      transport.rpc.getSignatureStatuses.mockReturnValue({
        send: async () => {
          if (status instanceof Error) throw status;
          return { context: { slot: 2n }, value: [status] };
        },
      });
      const checking = reconcileGmsolSubmission(owner);
      await expect(checking).rejects.toThrow("not yet confirmed");
      await expect(checking).rejects.toMatchObject({
        errorContext: "pending",
        pendingSignature: retained.signature,
        parentError: status instanceof Error ? status : undefined,
      });
      expect(getPendingGmsolSubmission(owner)).toEqual(retained);
    });

    it("keeps a missing legacy signature pending until it confirms without signing again", async () => {
      const { retained, sign, attempt } = await retainBroadcast();
      const legacy = { ...retained, origin: retained.origin, lastValidBlockHeight: undefined };
      setPendingGmsolSubmission(owner, legacy);
      transport.rpc.getSignatureStatuses.mockReturnValue({
        send: async () => ({ context: { slot: 2n }, value: [null] }),
      });
      await expect(reconcileGmsolSubmission(owner)).rejects.toMatchObject({ pendingSignature: retained.signature });
      await expect(attempt()).rejects.toThrow("before retrying");
      transport.rpc.getSignatureStatuses.mockReturnValue({
        send: async () => ({ context: { slot: confirmed.slot }, value: [confirmed] }),
      });
      await expect(reconcileGmsolSubmission(owner)).resolves.toMatchObject({
        signature: retained.signature,
        expired: false,
        failure: undefined,
        slot: confirmed.slot,
      });
      expect(sign).toHaveBeenCalledTimes(1);
      expect(transport.rpc.sendTransaction).toHaveBeenCalledTimes(1);
    });

    it("observes the record actually reconciled before RPC, and none when the record is gone", async () => {
      const old = {
        signature: foreignSignature,
        orderAddresses: [],
        operation: "cancel",
        origin: undefined,
      } satisfies PendingGmsolSubmission;
      setPendingGmsolSubmission(owner, old);
      setIsSolanaNetworkSelected(true);
      solanaActiveSession.publishWallet({ address: owner, signTransaction: undefined });
      const trace: unknown[] = [];
      const refreshError = new Error("refresh failed");
      const lease = gmsolOrderSubmitter.acquire({
        owner,
        holder: "check",
        onConfirmed: () => {
          trace.push("refresh");
          throw refreshError;
        },
      })!;
      try {
        const actual = {
          ...old,
          signature: getBase58Decoder().decode(new Uint8Array(64).fill(2)),
          origin: "update",
          orderKey: "replacement",
          operation: "update",
        } satisfies PendingGmsolSubmission;
        setPendingGmsolSubmission(owner, actual);
        transport.rpc.getSignatureStatuses.mockImplementation((signatures: string[]) => {
          trace.push(signatures);
          return { send: async () => ({ context: { slot: 2n }, value: [confirmed] }) };
        });
        const checkingError = new Error("checking observer failed");
        const onChecking = (record: PendingGmsolSubmission) => {
          trace.push({ ...record });
          record.signature = old.signature;
          throw checkingError;
        };
        const result = await lease.checkPending({ onChecking });
        expect(result).toEqual({
          signatures: [actual.signature],
          slot: 2n,
          trackingRequests: [],
          refreshErrors: [checkingError, refreshError],
        });
        expect(getPendingGmsolSubmission(owner)).toBeUndefined();
        await expect(lease.checkPending({ onChecking })).rejects.toThrow("No valid order to submit");
        expect(trace).toEqual([actual, [actual.signature], "refresh"]);
      } finally {
        lease.release();
        solanaActiveSession.publishWallet(undefined);
        setIsSolanaNetworkSelected(false);
      }
    });

    it("can reconcile a later confirmation after observing an expired blockhash with no status FESOL-56", async () => {
      const retained = await retainedBeforeRefusedRetry();
      transport.rpc.getEpochInfo.mockReturnValue({ send: async () => ({ blockHeight: 2n, absoluteSlot: 2n }) });
      transport.rpc.getSignatureStatuses.mockReturnValue({
        send: async () => ({ context: { slot: 2n }, value: [null] }),
      });
      expect(await reconcileGmsolSubmission(owner)).toEqual({ ...retained, expired: true });
      transport.rpc.getSignatureStatuses.mockReturnValue({
        send: async () => ({
          context: { slot: 2n },
          value: [{ err: null, confirmationStatus: "confirmed", slot: 3n }],
        }),
      });
      expect(await reconcileGmsolSubmission(owner)).toEqual({
        ...retained,
        expired: false,
        failure: undefined,
        slot: 3n,
      });
      expect(getPendingGmsolSubmission(owner)).toEqual(retained);
    });
  });

  describe("pending state on pre-broadcast refusals", () => {
    type Sign = Mock<typeof signTransactionBytes>;
    type PlanShape = "single" | "split" | "native";
    type RefusalSetup = {
      at: number;
      plan: GmsolTransactionPlan;
      sign: Sign;
      wallet: { switchAfter: (reads: number) => void; switchNow: () => void };
    };

    function answerAfter({ mock, calls, next }: { mock: Mock; calls: number; next: () => unknown }) {
      const current = mock.getMockImplementation() as (...args: unknown[]) => unknown;
      let count = 0;
      mock.mockImplementation((...args: unknown[]) => (count++ < calls ? current(...args) : next()));
    }

    function answerPrompt({
      sign,
      at,
      answer,
    }: {
      sign: Sign;
      at: number;
      answer: (bytes: Uint8Array) => Promise<Uint8Array>;
    }) {
      let prompts = 0;
      sign.mockImplementation(async (bytes) => (++prompts === at + 1 ? answer(bytes) : signTransactionBytes(bytes)));
    }

    function withoutFirstInstruction(bytes: Uint8Array) {
      const tx = getTransactionDecoder().decode(bytes);
      const compiled = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
      const messageBytes = getCompiledTransactionMessageEncoder().encode({
        ...compiled,
        instructions: compiled.instructions.slice(1),
      }) as TransactionMessageBytes;
      return copySolanaBytes(getTransactionEncoder().encode({ ...tx, messageBytes }));
    }

    async function signWithAssertions(plan: GmsolTransactionPlan, bytes: Uint8Array) {
      const { messageBytes } = getTransactionDecoder().decode(bytes);
      const group = {
        ...plan,
        recentBlockhash: getCompiledTransactionMessageDecoder().decode(messageBytes).lifetimeToken,
      };
      const assertion: Instruction = {
        programAddress: lighthouse,
        accounts: [{ address: address(owner), role: 3 }],
        data: accountAssertion,
      };
      const instructions = [
        assertion,
        ...decodeGmsolTransaction(bytes, group).message.instructions,
        { ...assertion, data: tokenAssertion },
      ];
      return signTransactionBytes(encode(group, instructions));
    }

    const slotLag = () =>
      getSolanaErrorFromJsonRpcError({ code: -32016, message: "Minimum context slot has not been reached" });

    it("finishes a split order on caught-up nodes without another wallet prompt", async () => {
      const { plan, sign } = await splitSendFixture();
      mockFreshBlockhash();
      sign
        .mockImplementationOnce(signTransactionBytes)
        .mockImplementationOnce((bytes) => signWithAssertions(plan, bytes));
      function atSlot<T>(slot: bigint, floor: bigint | undefined, result: T) {
        return {
          send: async () => {
            if (floor !== undefined && slot < floor) throw slotLag();
            return result;
          },
        };
      }
      const heights = [1n, 1n, 2n, 3n, 4n]; // The fourth read follows the order prompt.
      transport.rpc.getBlockHeight.mockImplementation(({ minContextSlot }) =>
        atSlot(heights.shift()!, minContextSlot, 1n)
      );
      const simulationSlots = [1n, 4n, 3n, 5n]; // Only the order has signed Lighthouse assertions.
      transport.rpc.simulateTransaction.mockImplementation((_, { minContextSlot, sigVerify }) => {
        const slot = simulationSlots.shift()!;
        return atSlot(slot, minContextSlot, {
          context: { slot },
          value: { err: sigVerify && slot < 4n ? "BlockhashNotFound" : null, accounts: [{ lamports: 990000000n }] },
        });
      });
      const sendSlots = [1n, 4n, 5n];
      transport.rpc.sendTransaction.mockImplementation((wire, { minContextSlot }) =>
        atSlot(sendSlots.shift()!, minContextSlot, signatureOfWire(wire))
      );

      const { signatures } = await send(plan, { signTransaction: sign });
      const wires = transport.rpc.sendTransaction.mock.calls.map(([wire]) => wire);
      expect(signatures).toEqual([signatureOfWire(wires[0]), signatureOfWire(wires[1])]);
      expect(wires).toEqual([wires[0], wires[1], wires[1]]);
      expect(heights).toEqual([]);
      expect(sign).toHaveBeenCalledTimes(2);
      expect(getPendingGmsolSubmission(owner)).toBeUndefined();
    });

    it.each(["disabled", "unreadable", "switched", "timed out", "ambiguous"] as const)(
      "preserves only a possibly broadcast signature when admission after a lag rejection is %s",
      async (outcome) => {
        vi.useFakeTimers({ toFake: ["Date"] });
        const { plan, sign } = await sendFixture();
        let connected = owner;
        transport.rpc.sendTransaction
          .mockImplementationOnce(() => ({
            send: async () => {
              transport.flags.mockImplementation(async () => {
                if (outcome === "unreadable") throw new Error("Flag unavailable");
                if (outcome === "switched") connected = other;
                if (outcome === "timed out") vi.setSystemTime(Date.now() + 60_000);
                return outcome !== "disabled";
              });
              throw slotLag();
            },
          }))
          .mockReturnValue({ send: async () => Promise.reject(new Error("RPC timeout")) });

        const error = await send(plan, { getWalletAddress: () => connected, signTransaction: sign }).catch(
          (e: unknown) => e
        );
        const sends = transport.rpc.sendTransaction.mock.calls.map(([wire]) => signatureOfWire(wire));
        const pending = outcome === "ambiguous" ? sends[0] : undefined;
        expect(error).toBeInstanceOf(GmsolTransactionError);
        expect(error).toMatchObject({ pendingSignature: pending });
        expect(getPendingGmsolSubmission(owner)?.signature).toBe(pending);
        expect(sends).toEqual(outcome === "ambiguous" ? [sends[0], sends[0]] : [sends[0]]);
        expect(sign).toHaveBeenCalledTimes(1);
      }
    );

    it.each(["single", "split", "split with a batch signer", "batch"] as const)(
      "refuses a %s send before the wallet prompt when storage doesn't last TRD-451",
      async (shape) => {
        transport.isStoragePersistent.mockReturnValue(false);
        const { plan, sign } = await (shape.startsWith("split") ? splitSendFixture() : sendFixture());
        const signAll = vi.fn(async (txs: Uint8Array[]) => Promise.all(txs.map((tx) => signTransactionBytes(tx))));
        const onProgress = vi.fn();
        const params = {
          getWalletAddress: () => owner,
          signTransaction: sign,
          signAllTransactions: shape === "single" || shape === "split" ? undefined : signAll,
          onConfirmed: async () => undefined,
        };

        const items = [plan, plan].map((item) => ({ plan: item, origin: undefined, onBroadcastStart: onProgress }));
        const error =
          shape === "batch"
            ? (await sendGmsolOrderPlanBatch({ ...params, items })).error
            : await send(plan, { ...params, onProgress }).catch((caught: unknown) => caught);

        expect(error).toMatchObject({
          errorContext: "sending",
          message: "Unable to retain the transaction signature before sending",
          pendingSignature: undefined,
          submittedSignatures: [],
        });
        expect(classifyOrderFailure(error)).toMatchObject({ submission: "failed", signatures: [] });
        for (const mock of [sign, signAll, onProgress, transport.rpc.sendTransaction]) {
          expect(mock).not.toHaveBeenCalled();
        }
        expect(getPendingGmsolSubmission(owner)).toBeUndefined();
      }
    );

    const planShapes: Record<
      PlanShape,
      { label: string; at: number; build: () => Promise<{ plan: GmsolTransactionPlan; sign: Sign }> }
    > = {
      single: { label: "on the only transaction", at: 0, build: sendFixture },
      split: { label: "on the order transaction after a confirmed setup", at: 1, build: splitSendFixture },
      native: { label: "on the wrapping setup", at: 0, build: nativeSendFixture },
    };

    async function sendRefused(shape: PlanShape, arrange: (setup: RefusalSetup) => void) {
      const { plan, sign } = await planShapes[shape].build();
      const { at } = planShapes[shape];
      // A later group gets a blockhash of its own.
      mockFreshBlockhash();
      let reads = 0;
      let switchAt = Infinity;
      const wallet = {
        switchAfter: (count: number) => {
          switchAt = count;
        },
        switchNow: () => {
          switchAt = reads;
        },
      };
      arrange({ at, plan, sign, wallet });
      const error = await send(plan, {
        getWalletAddress: () => (reads++ < switchAt ? owner : other),
        signTransaction: sign,
      }).catch((caught: unknown) => caught);
      const sent = transport.rpc.sendTransaction.mock.calls.map(([wire]) => signatureOfWire(wire));
      return { at, sign, error, sent };
    }

    const bothShapes: PlanShape[] = ["single", "split"];
    const simulationFailed = 'Solana simulation failed: {"InstructionError":[0,"Custom"]}';
    const tradingDisabled = "Solana trading is disabled";
    const blockhashExpired = "Transaction blockhash has expired; rebuild before signing";
    const wsolChanged = "Wallet WSOL balance changed; rebuild the order before wrapping SOL";
    // Per transaction: one pre-signature simulation, two block-height reads, two flag reads and three wallet reads.
    const refusals: [string, string, number, (setup: RefusalSetup) => void, PlanShape[]][] = [
      [
        "a failed simulation",
        simulationFailed,
        0,
        ({ at }) =>
          answerAfter({
            mock: transport.rpc.simulateTransaction,
            calls: at,
            next: () => simulated({ err: { InstructionError: [0, "Custom"] }, accounts: [{ lamports: 990000000n }] }),
          }),
        bothShapes,
      ],
      [
        "a wallet short of SOL",
        "Insufficient SOL for network and keeper fees, rent and wrapping",
        0,
        ({ at }) =>
          answerAfter({
            mock: transport.rpc.simulateTransaction,
            calls: at,
            next: () => simulated({ err: null, accounts: [{ lamports: rentFor(0n) - 1n }] }),
          }),
        bothShapes,
      ],
      [
        "trading turned off before signing",
        tradingDisabled,
        0,
        ({ at }) => answerAfter({ mock: transport.flags, calls: 2 * at, next: async () => false }),
        bothShapes,
      ],
      [
        "trading turned off before sending",
        tradingDisabled,
        1,
        ({ at }) => answerAfter({ mock: transport.flags, calls: 2 * at + 1, next: async () => false }),
        bothShapes,
      ],
      [
        "a changed wallet message",
        "Wallet returned a different transaction message",
        1,
        ({ at, sign }) => answerPrompt({ sign, at, answer: async (bytes) => withoutFirstInstruction(bytes) }),
        bothShapes,
      ],
      [
        "a rejected prompt",
        "User rejected signature",
        1,
        ({ at, sign }) =>
          answerPrompt({
            sign,
            at,
            answer: async () => {
              throw new Error("User rejected signature");
            },
          }),
        bothShapes,
      ],
      [
        "a wallet switch during the prompt",
        "Solana session changed before sending",
        1,
        ({ at, sign, wallet }) =>
          answerPrompt({
            sign,
            at,
            answer: async (bytes) => {
              wallet.switchNow();
              return signTransactionBytes(bytes);
            },
          }),
        bothShapes,
      ],
      [
        "a blockhash expired before signing",
        blockhashExpired,
        0,
        ({ at }) =>
          answerAfter({ mock: transport.rpc.getBlockHeight, calls: 2 * at, next: () => ({ send: async () => 4n }) }),
        bothShapes,
      ],
      [
        "a blockhash expired while waiting for the wallet",
        "The transaction expired and was not sent. Please try again.",
        1,
        ({ at }) =>
          answerAfter({
            mock: transport.rpc.getBlockHeight,
            calls: 2 * at + 1,
            next: () => ({ send: async () => 4n }),
          }),
        bothShapes,
      ],
      [
        "unsigned wallet bytes",
        "Invalid wallet signature",
        1,
        ({ at, sign }) => answerPrompt({ sign, at, answer: async (bytes) => bytes }),
        bothShapes,
      ],
      [
        "an unknown network fee",
        "Cannot estimate network fees for this blockhash",
        0,
        ({ at }) => {
          // A refresh can return the same hash; the order fee must still satisfy the setup's confirmation slot.
          mockFreshBlockhash(lifetime.recentBlockhash);
          transport.rpc.getFeeForMessage.mockImplementation((_, { minContextSlot }) => ({
            send: async () => ({ value: at === 0 || minContextSlot === confirmed.slot ? null : 5000n }),
          }));
        },
        bothShapes,
      ],
      [
        "a failed Lighthouse simulation",
        simulationFailed,
        1,
        ({ at, plan, sign }) => {
          answerPrompt({ sign, at, answer: (bytes) => signWithAssertions(plan, bytes) });
          answerAfter({
            mock: transport.rpc.simulateTransaction,
            calls: at + 1,
            next: () => ({
              send: async () => ({
                context: { slot: 1n },
                value: { err: { InstructionError: [0, "Custom"] }, logs: null },
              }),
            }),
          });
        },
        bothShapes,
      ],
      [
        "a wallet switch before the pre-signature check",
        "Connected Solana wallet changed",
        0,
        ({ at, wallet }) => wallet.switchAfter(3 * at),
        bothShapes,
      ],
      [
        "a wallet switch during the pre-signature check",
        "Solana session changed before signing",
        0,
        ({ at, wallet }) => wallet.switchAfter(3 * at + 1),
        bothShapes,
      ],
      [
        "a missing configured lookup table",
        "Configured lookup table contents are missing",
        0,
        ({ plan }) => {
          plan.lookupTables = { [GMSOL_LOOKUP_TABLE_ADDRESSES[0]]: [] };
        },
        ["single"],
      ],
      [
        "changed lookup table contents",
        "Lookup table contents changed; rebuild the transaction",
        0,
        () => {
          transport.tables = { ...transport.tables, [GMSOL_LOOKUP_TABLE_ADDRESSES[0]]: [other] };
        },
        ["single"],
      ],
      [
        "wallet WSOL changed before signing",
        wsolChanged,
        0,
        () => transport.balances.mockResolvedValue(wsol(5_000_000n)),
        ["native"],
      ],
      [
        "wallet WSOL changed after signing",
        wsolChanged,
        1,
        () => transport.balances.mockResolvedValueOnce(wsol(2_000_000n)).mockResolvedValue(wsol(5_000_000n)),
        ["native"],
      ],
    ];

    const pendingDetail =
      "The previous transaction is not yet confirmed. Check its status before submitting another order.";
    const foreignRecord = {
      signature: foreignSignature,
      orderAddresses: [],
      operation: "create",
      origin: undefined,
      lastValidBlockHeight: "1",
    } satisfies PendingGmsolSubmission;

    it.each(
      refusals.flatMap(([refusal, message, prompts, arrange, shapes]) =>
        shapes.map((shape) => [`${refusal} ${planShapes[shape].label}`, shape, message, prompts, arrange] as const)
      )
    )("leaves no pending record or signature after %s FESOL-56", async (_, shape, message, prompts, arrange) => {
      const { at, sign, error, sent } = await sendRefused(shape, arrange);
      expect(error).toBeInstanceOf(GmsolTransactionError);
      expect(error).toMatchObject({
        message,
        pendingSignature: undefined,
        submittedSignatures: sent,
        confirmedSignatures: sent,
      });
      expect(sent).toHaveLength(at);
      expect(getPendingGmsolSubmission(owner)).toBeUndefined();
      expect(sign.mock.calls.length).toBe(at + prompts);
    });

    it.each(
      (
        [
          ["another send's record found at the start", "single", "start"],
          ["another send's record written during the prompt", "single", "prompt"],
          ["another send's record written during the prompt", "split", "prompt"],
          ["a record write that does not persist", "single", "write"],
          ["a record write that does not persist", "split", "write"],
          ["storage that stops lasting during the prompt", "single", "memory"],
        ] as const
      ).map(([refusal, shape, when]) => [`${refusal} ${planShapes[shape].label}`, shape, when] as const)
    )(
      "distinguishes a stored pending signature from an unbroadcast write after %s FESOL-56",
      async (_, shape, when) => {
        const storage = localStorage;
        const isWriteRefused = when === "write" || when === "memory";
        const { at, sign, error, sent } = await sendRefused(shape, ({ at, sign }) => {
          if (when === "start") setPendingGmsolSubmission(owner, foreignRecord);
          if (when === "prompt")
            answerPrompt({
              sign,
              at,
              answer: async (bytes) => {
                setPendingGmsolSubmission(owner, foreignRecord);
                return signTransactionBytes(bytes);
              },
            });
          if (when === "memory") transport.isStoragePersistent.mockReturnValueOnce(true).mockReturnValue(false);
          if (when === "write") {
            // Each earlier transaction writes its record and clears it once confirmed.
            let writes = 0;
            vi.stubGlobal("localStorage", {
              getItem: (key: string) => storage.getItem(key),
              removeItem: (key: string) => storage.removeItem(key),
              setItem: (key: string, value: string) => {
                if (writes++ === 2 * at) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
                storage.setItem(key, value);
              },
            });
          }
        });
        expect(error).toBeInstanceOf(GmsolTransactionError);
        expect(error).toMatchObject({
          errorContext: isWriteRefused ? "sending" : "pending",
          message:
            isWriteRefused
              ? "Unable to retain the transaction signature before sending"
              : `${pendingDetail}; check signature ${foreignSignature} before retrying`,
          pendingSignature: isWriteRefused ? undefined : foreignSignature,
          confirmedSignatures: sent,
        });
        if (isWriteRefused) {
          expect(classifyOrderFailure(error)).toMatchObject({
            submission: "failed",
            failure: at ? "prepared" : undefined,
            signatures: sent,
          });
        } else {
          expect((error as GmsolTransactionError).parentError).toBeInstanceOf(GmsolPendingSubmissionError);
          expect(classifyOrderFailure(error)).toMatchObject({
            submission: "unknown",
            signatures: [...sent, foreignSignature],
          });
        }
        expect(sent).toHaveLength(at);
        expect(getPendingGmsolSubmission(owner)).toEqual(isWriteRefused ? undefined : foreignRecord);
        expect(sign.mock.calls.length).toBe(at + (when === "start" ? 0 : 1));
      }
    );
  });

  describe("submission records and tracking", () => {
    type RecordCase = [
      string,
      () => Promise<GmsolTransactionPlan>,
      GmsolSubmissionOrigin,
      (orders: string[], sent: string[]) => PendingGmsolSubmission[],
      number[],
      GmsolSubmissionTarget?,
    ];

    it.each<RecordCase>([
      [
        "a limit increase",
        async () => build([order()], false, await frozenTables()),
        "tradebox",
        (orders: string[], sent: string[]) => [
          {
            signature: sent[0],
            orderAddresses: orders,
            trackExecution: false,
            operation: "create",
            origin: "tradebox",
            lastValidBlockHeight: "1",
          },
        ],
        [0],
      ],
      [
        "a market increase",
        async () => build([order("MarketIncrease")], false, await frozenTables()),
        "tradebox",
        (orders: string[], sent: string[]) => [
          {
            signature: sent[0],
            orderAddresses: orders,
            trackExecution: true,
            operation: "create",
            origin: "tradebox",
            lastValidBlockHeight: "1",
          },
        ],
        [0],
      ],
      [
        "a routed market increase paying native SOL into USDC collateral",
        async () => {
          const wsolUsdc = GMSOL_MARKETS.find((item) => item.marketTokenAddress === solMarket.marketTokenAddress)!;
          const usdcMarket = GMSOL_MARKETS.find(
            (item) => item.marketTokenAddress === "Dqq58gS1TgRMDouUbdvhhzc51XXTNHG921WLxH9X2eB8"
          )!;
          return build(
            [
              {
                ...order("MarketIncrease", true, usdcMarket),
                payToken: GMSOL_NATIVE_TOKEN.wrappedAddress,
                payWithNativeSol: true,
                collateralToken: usdcMarket.longTokenAddress,
                swapPath: [wsolUsdc.marketTokenAddress],
                minOutput: 500_000n,
              },
            ],
            false,
            await frozenTables(usdcMarket)
          );
        },
        "tradebox",
        (orders: string[], sent: string[]) => [
          {
            signature: sent[0],
            orderAddresses: orders,
            trackExecution: true,
            operation: "create",
            origin: "tradebox",
            lastValidBlockHeight: "1",
          },
        ],
        [0],
      ],
      [
        "a market decrease",
        async () => build([order("MarketDecrease")], false, await frozenTables()),
        "close",
        (orders: string[], sent: string[]) => [
          {
            signature: sent[0],
            orderAddresses: orders,
            trackExecution: true,
            operation: "create",
            origin: "close",
            lastValidBlockHeight: "1",
          },
        ],
        [0],
      ],
      [
        "an increase with TP/SL after its setup",
        async () =>
          build(
            [
              order("MarketIncrease", true, solMarket),
              order("LimitDecrease", true, solMarket),
              order("StopLossDecrease", true, solMarket),
            ],
            true,
            await frozenTables(solMarket)
          ),
        "tradebox",
        (orders: string[], sent: string[]) => [
          {
            signature: sent[0],
            orderAddresses: [],
            trackExecution: true,
            operation: "prepare",
            origin: "tradebox",
            lastValidBlockHeight: "1",
            ownWrapLamports: "0",
          },
          {
            signature: sent[1],
            orderAddresses: orders,
            trackExecution: true,
            operation: "create",
            origin: "tradebox",
            lastValidBlockHeight: "3",
            confirmedSignatures: [sent[0]],
            wrappedLamports: "0",
          },
        ],
        [1],
      ],
      [
        "an order update",
        async () => {
          const orderAddress = await getGmsolPda("order", [GMSOL_STORE_ADDRESS, owner], [new Uint8Array(32)]);
          const action = {
            type: "update" as const,
            order: orderContext("LimitIncrease", true, orderAddress),
            changes: orderUpdate("LimitIncrease", true),
          };
          return buildGmsolOrderTransactions({
            owner,
            action,
            ...lifetime,
            lookupTables: await frozenTables(),
            wrappedSolBalance: undefined,
            sdk,
          });
        },
        "update",
        (_: string[], sent: string[]) => [
          {
            signature: sent[0],
            orderAddresses: [],
            trackExecution: false,
            operation: "update",
            origin: "update",
            orderKey: "order-to-update",
            lastValidBlockHeight: "1",
          },
        ],
        [],
        { positionKey: undefined, orderKey: "order-to-update" },
      ],
      [
        "an order cancel",
        async () => {
          const orderAddress = await getGmsolPda("order", [GMSOL_STORE_ADDRESS, owner], [new Uint8Array(32)]);
          const action = { type: "cancel" as const, order: orderContext("LimitIncrease", true, orderAddress) };
          return buildGmsolOrderTransactions({
            owner,
            action,
            ...lifetime,
            lookupTables: await frozenTables(),
            wrappedSolBalance: undefined,
            sdk,
          });
        },
        "cancel",
        (_: string[], sent: string[]) => [
          {
            signature: sent[0],
            orderAddresses: [],
            trackExecution: false,
            operation: "cancel",
            origin: "cancel",
            lastValidBlockHeight: "1",
          },
        ],
        [],
      ],
    ])(
      "records %s with its operation and tracks only the orders each transaction created FESOL-56",
      async (_, buildPlan, origin, records, trackedTransactions, target) => {
        const plan = await buildPlan();
        transport.tables = Object.fromEntries(
          Object.entries(plan.lookupTables).map(([key, addresses]) => [key, [...addresses]])
        );
        mockFreshBlockhash();
        const stored: (PendingGmsolSubmission | undefined)[] = [];
        const sendSigned = transport.rpc.sendTransaction.getMockImplementation() as (...args: unknown[]) => unknown;
        transport.rpc.sendTransaction.mockImplementation((...args: unknown[]) => {
          stored.push(getPendingGmsolSubmission(owner));
          return sendSigned(...args);
        });
        let nextSlot = 2n;
        transport.rpc.getSignatureStatuses.mockImplementation(() => {
          const slot = nextSlot++;
          return { send: async () => ({ context: { slot }, value: [{ ...confirmed, slot }] }) };
        });
        const observed: ([GmsolTransactionProgress, string | undefined] | "refresh")[] = [];
        const result = await send(plan, {
          origin,
          target,
          onProgress: (event) => observed.push([event, getPendingGmsolSubmission(owner)?.signature]),
          onConfirmed: async () => {
            observed.push("refresh");
          },
        });
        const signatures = transport.rpc.sendTransaction.mock.calls.map(([wire]) => signatureOfWire(wire));
        const { orderAddresses } = await validateGmsolTransactionPlan(plan);
        expect(result.signatures).toEqual(signatures);
        expect(stored).toEqual(records(orderAddresses, signatures));
        const trackingRequests = trackedTransactions.map((index) => ({
          signature: signatures[index],
          slot: 2n + BigInt(index),
          owner,
          orderAddresses,
        }));
        expect(result.trackingRequests).toEqual(trackingRequests);
        const expected = signatures.flatMap((signature, index) => {
          const transaction = { index, count: signatures.length };
          const trackingRequest = trackingRequests.find((request) => request.signature === signature);
          return [
            [{ type: "simulated", transaction }, undefined],
            [{ type: "sending", transaction }, undefined],
            [{ type: "sent", transaction, signature }, signature],
            [{ type: "confirmed", transaction, signature, slot: 2n + BigInt(index), trackingRequest }, undefined],
            "refresh",
          ];
        });
        expect(observed).toStrictEqual(expected);
        expect(getPendingGmsolSubmission(owner)).toBeUndefined();
      }
    );

    it("signs multiple independent TP/SL plans with one batch wallet prompt before broadcasting sequentially", async () => {
      const tables = await frozenTables();
      transport.tables = tables;
      const tpPlan = await build([order("LimitDecrease", true)], false, tables);
      const slPlan = await build([order("StopLossDecrease", true)], false, tables);
      mockFreshBlockhash();
      let nextSlot = 2n;
      transport.rpc.getSignatureStatuses.mockImplementation(() => {
        const slot = nextSlot++;
        return { send: async () => ({ context: { slot }, value: [{ ...confirmed, slot }] }) };
      });
      const sign = vi.fn(signTransactionBytes);
      const signAll = vi.fn(async (txs: Uint8Array[]) => Promise.all(txs.map((tx) => signTransactionBytes(tx))));
      const broadcastStarts: number[] = [];

      const batchResult = await sendGmsolOrderPlanBatch({
        items: [
          {
            plan: tpPlan,
            origin: "triggers",
            onBroadcastStart: () => broadcastStarts.push(0),
          },
          {
            plan: slPlan,
            origin: "triggers",
            onBroadcastStart: () => broadcastStarts.push(1),
          },
        ],
        getWalletAddress: () => owner,
        signTransaction: sign,
        signAllTransactions: signAll,
        onConfirmed: async () => undefined,
      });

      expect(batchResult.error).toBeUndefined();
      expect(batchResult.failedIndex).toBeUndefined();
      expect(batchResult.results).toHaveLength(2);
      expect(signAll).toHaveBeenCalledTimes(1);
      expect(signAll.mock.calls[0][0]).toHaveLength(2);
      expect(sign).not.toHaveBeenCalled();
      expect(broadcastStarts).toEqual([0, 1]);
      expect(transport.rpc.sendTransaction).toHaveBeenCalledTimes(2);
      expect(getPendingGmsolSubmission(owner)).toBeUndefined();
    });

    it("persists unsent SL remainder when TP broadcast is ambiguous in a batch TRD-412", async () => {
      const tables = await frozenTables();
      transport.tables = tables;
      const tpPlan = await build([order("LimitDecrease", true)], false, tables);
      const slPlan = await build([order("StopLossDecrease", true)], false, tables);
      mockFreshBlockhash();
      transport.rpc.sendTransaction.mockReturnValueOnce({
        send: async () => {
          throw new Error("504 Gateway Timeout");
        },
      });
      const signAll = vi.fn(async (txs: Uint8Array[]) => Promise.all(txs.map((tx) => signTransactionBytes(tx))));

      const batchResult = await sendGmsolOrderPlanBatch({
        items: [
          { plan: tpPlan, origin: "triggers" },
          { plan: slPlan, origin: "triggers" },
        ],
        getWalletAddress: () => owner,
        signTransaction: vi.fn(signTransactionBytes),
        signAllTransactions: signAll,
        onConfirmed: async () => undefined,
      });

      expect(batchResult.results).toHaveLength(0);
      expect(batchResult.failedIndex).toBe(0);
      expect(batchResult.error?.pendingSignature).toBeDefined();
      expect(transport.rpc.sendTransaction).toHaveBeenCalledTimes(1);
      expect(getPendingGmsolSubmission(owner)).toMatchObject({
        signature: batchResult.error?.pendingSignature,
        origin: "triggers",
      });
      const tpTriggerPrice =
        tpPlan.action.type === "create" ? tpPlan.action.orders[0].triggerPrice?.toString() : undefined;
      expect(getPendingGmsolSubmission(owner)?.batchRemainder).toEqual({
        unsentCount: 1,
        unsentOrderKinds: ["StopLossDecrease"],
        stepOrderKinds: ["LimitDecrease"],
        nextSignatures: [expect.any(String)],
        confirmedOrderKinds: ["LimitDecrease"],
        confirmedOrders: [{ kind: "LimitDecrease", triggerPrice: tpTriggerPrice }],
      });
    });

    it.each(["create", "update"] as const)(
      "retains the confirmed TP record naming the unsent %s SL across a session switch and clears it on an active stop TRD-448",
      async (slAction) => {
        const tables = await frozenTables();
        transport.tables = tables;
        const tpPlan = await build([order("LimitDecrease", true)], false, tables);
        const slAddress = await getGmsolPda("user", [GMSOL_STORE_ADDRESS, owner]);
        const slPlan =
          slAction === "create"
            ? await build([order("StopLossDecrease", true)], false, tables)
            : await buildGmsolOrderTransactions({
                owner,
                action: {
                  type: "update",
                  order: orderContext("StopLossDecrease", true, slAddress),
                  changes: orderUpdate("StopLossDecrease", true),
                },
                ...lifetime,
                lookupTables: tables,
                wrappedSolBalance: undefined,
                sdk,
              });
        mockFreshBlockhash();
        const signAll = vi.fn(async (txs: Uint8Array[]) => Promise.all(txs.map((tx) => signTransactionBytes(tx))));
        let activeWallet: string | undefined = owner;
        transport.rpc.getSignatureStatuses.mockImplementationOnce(() => ({
          send: async () => {
            activeWallet = undefined;
            return { context: { slot: 2n }, value: [confirmed] };
          },
        }));
        const items = [
          { plan: tpPlan, origin: "triggers" as const },
          { plan: slPlan, origin: "triggers" as const },
        ];

        const switched = await sendGmsolOrderPlanBatch({
          items,
          getWalletAddress: () => activeWallet,
          signTransaction: vi.fn(signTransactionBytes),
          signAllTransactions: signAll,
          onConfirmed: async () => undefined,
        });

        expect([switched.results.length, switched.failedIndex, transport.rpc.sendTransaction.mock.calls.length]).toEqual([
          1, 1, 1,
        ]);
        expect(getPendingGmsolSubmission(owner)).toMatchObject({
          signature: switched.results[0].signatures[0],
          origin: "triggers",
          batchRemainder: {
            unsentCount: 1,
            ...(slAction === "create"
              ? { unsentOrderKinds: ["StopLossDecrease"] }
              : { unsentUpdateOrderKinds: ["StopLossDecrease"] }),
            stepOrderKinds: ["LimitDecrease"],
            confirmedOrderKinds: ["LimitDecrease"],
          },
        });

        setPendingGmsolSubmission(owner, undefined);
        let flagsReads = 0;
        transport.flags.mockImplementation(async () => ++flagsReads < 4);
        const activeStop = await sendGmsolOrderPlanBatch({
          items,
          getWalletAddress: () => owner,
          signTransaction: vi.fn(signTransactionBytes),
          signAllTransactions: signAll,
          onConfirmed: async () => undefined,
        });
        expect(getPendingGmsolSubmission(owner)).toBeUndefined();
        expect(classifyOrderFailure(activeStop.error).failure).toBeUndefined();
      }
    );

    it.each(["expired", "failed"] as const)(
      "retains the TP record with its unsent SL when the TP is %s after a session switch TRD-448",
      async (status) => {
        const tables = await frozenTables();
        transport.tables = tables;
        const tpPlan = await build([order("LimitDecrease", true)], false, tables);
        const slPlan = await build([order("StopLossDecrease", true)], false, tables);
        mockFreshBlockhash();
        const signAll = vi.fn(async (txs: Uint8Array[]) => Promise.all(txs.map((tx) => signTransactionBytes(tx))));
        let activeWallet: string | undefined = owner;
        if (status === "expired") {
          transport.rpc.getSignatureStatuses.mockImplementation(() => ({
            send: async () => {
              activeWallet = undefined;
              return { context: { slot: 2n }, value: [null] };
            },
          }));
          transport.rpc.getEpochInfo.mockReturnValue({
            send: async () => ({ blockHeight: lifetime.lastValidBlockHeight + 1n, absoluteSlot: 2n }),
          });
        } else {
          transport.rpc.getSignatureStatuses.mockImplementationOnce(() => ({
            send: async () => {
              activeWallet = undefined;
              return { context: { slot: 2n }, value: [{ err: { InstructionError: [0, "Custom"] }, confirmationStatus: "confirmed", slot: 2n }] };
            },
          }));
        }

        const result = await sendGmsolOrderPlanBatch({
          items: [
            { plan: tpPlan, origin: "triggers" },
            { plan: slPlan, origin: "triggers" },
          ],
          getWalletAddress: () => activeWallet,
          signTransaction: vi.fn(signTransactionBytes),
          signAllTransactions: signAll,
          onConfirmed: async () => undefined,
        });

        expect(result.failedIndex).toBe(0);
        expect(result.error?.pendingSignature).toBeDefined();
        expect(getPendingGmsolSubmission(owner)).toMatchObject({
          signature: result.error?.pendingSignature,
          origin: "triggers",
          batchRemainder: {
            unsentCount: 1,
            unsentOrderKinds: ["StopLossDecrease"],
            stepOrderKinds: ["LimitDecrease"],
            confirmedOrderKinds: ["LimitDecrease"],
          },
        });
      }
    );

    it.each([
      { stepIndex: 0, cause: "slotLag" as const, slAction: "create" as const },
      { stepIndex: 0, cause: "preflight" as const, slAction: "create" as const },
      { stepIndex: 1, cause: "slotLag" as const, slAction: "create" as const },
      { stepIndex: 1, cause: "preflight" as const, slAction: "create" as const },
      { stepIndex: 1, cause: "expired" as const, slAction: "create" as const },
      { stepIndex: 1, cause: "expired" as const, slAction: "update" as const },
      { stepIndex: 1, cause: "failed" as const, slAction: "create" as const },
    ])(
      "retains step $stepIndex record naming the $slAction SL on $cause after a session switch TRD-448",
      async ({ stepIndex, cause, slAction }) => {
        const tables = await frozenTables();
        transport.tables = tables;
        const tpPlan = await build([order("LimitDecrease", true)], false, tables);
        const slAddress = await getGmsolPda("user", [GMSOL_STORE_ADDRESS, owner]);
        const slPlan =
          slAction === "create"
            ? await build([order("StopLossDecrease", true)], false, tables)
            : await buildGmsolOrderTransactions({
                owner,
                action: {
                  type: "update",
                  order: orderContext("StopLossDecrease", true, slAddress),
                  changes: orderUpdate("StopLossDecrease", true),
                },
                ...lifetime,
                lookupTables: tables,
                wrappedSolBalance: undefined,
                sdk,
              });
        mockFreshBlockhash();
        const signAll = vi.fn(async (txs: Uint8Array[]) => Promise.all(txs.map((tx) => signTransactionBytes(tx))));
        let activeWallet: string | undefined = owner;

        const rejectBroadcast = async () => {
          if (cause === "slotLag") {
            transport.flags.mockImplementation(async () => {
              activeWallet = undefined;
              return true;
            });
            throw getSolanaErrorFromJsonRpcError({
              code: -32016,
              message: "Minimum context slot has not been reached",
              data: { contextSlot: 1 },
            });
          }
          activeWallet = undefined;
          throw getSolanaErrorFromJsonRpcError({
            code: -32002,
            message: "Transaction simulation failed: custom program error: 0x1",
            data: { err: { InstructionError: [0, { Custom: 1 }] }, logs: [] },
          });
        };

        if (cause === "slotLag" || cause === "preflight") {
          if (stepIndex === 0) {
            transport.rpc.sendTransaction.mockImplementationOnce(() => ({ send: rejectBroadcast }));
          } else {
            transport.rpc.sendTransaction
              .mockImplementationOnce(() => ({
                send: async () => signatureOfWire(transport.rpc.sendTransaction.mock.calls[0][0]),
              }))
              .mockImplementationOnce(() => ({ send: rejectBroadcast }));
          }
        } else if (cause === "expired") {
          transport.rpc.getSignatureStatuses
            .mockImplementationOnce(() => ({ send: async () => ({ context: { slot: 2n }, value: [confirmed] }) }))
            .mockImplementation(() => ({
              send: async () => {
                activeWallet = undefined;
                return { context: { slot: 3n }, value: [null] };
              },
            }));
          transport.rpc.getEpochInfo.mockReturnValue({
            send: async () => ({ blockHeight: lifetime.lastValidBlockHeight + 1n, absoluteSlot: 3n }),
          });
        } else {
          transport.rpc.getSignatureStatuses
            .mockImplementationOnce(() => ({ send: async () => ({ context: { slot: 2n }, value: [confirmed] }) }))
            .mockImplementationOnce(() => ({
              send: async () => {
                activeWallet = undefined;
                return {
                  context: { slot: 3n },
                  value: [{ err: { InstructionError: [0, "Custom"] }, confirmationStatus: "confirmed", slot: 3n }],
                };
              },
            }));
        }

        const result = await sendGmsolOrderPlanBatch({
          items: [
            { plan: tpPlan, origin: "triggers" },
            { plan: slPlan, origin: "triggers" },
          ],
          getWalletAddress: () => activeWallet,
          signTransaction: vi.fn(signTransactionBytes),
          signAllTransactions: signAll,
          onConfirmed: async () => undefined,
        });

        const failedSig = signatureOfWire(transport.rpc.sendTransaction.mock.calls[stepIndex][0]);
        expect(result.results).toHaveLength(stepIndex);
        expect(result.failedIndex).toBe(stepIndex);
        expect(getPendingGmsolSubmission(owner)).toMatchObject({
          signature: failedSig,
          batchRemainder:
            stepIndex === 0
              ? {
                  unsentCount: 1,
                  unsentOrderKinds: ["StopLossDecrease"],
                  stepOrderKinds: ["LimitDecrease"],
                }
              : {
                  unsentCount: 0,
                  hasConfirmedSteps: true,
                  priorConfirmedOrderKinds: ["LimitDecrease"],
                  ...(slAction === "create"
                    ? { stepOrderKinds: ["StopLossDecrease"] }
                    : { stepUpdateOrderKinds: ["StopLossDecrease"] }),
                },
        });
      }
    );

    it.each([
      { timing: "beforeSlSend", expectedContinued: true },
      { timing: "afterSlSend", expectedContinued: true },
      { timing: "afterSlConfirmedAndCleared", expectedContinued: true },
      { timing: "slReadFails", expectedContinued: "unknown" },
      { timing: "slReadEmpty", expectedContinued: "unknown" },
      { timing: "lockRejected", expectedContinued: "unknown" },
      { timing: "slFailedOnChain", expectedContinued: undefined },
      { timing: "firstTabClosedBeforeSl", expectedContinued: undefined },
      { timing: "slFailedBeforeSend", expectedContinued: "unknown" },
      { timing: "slRefusedWhileChecking", expectedContinued: "unknown" },
    ] as const)(
      "coordinates second-tab TP check with first-tab SL outcome ($timing) TRD-448",
      async ({ timing, expectedContinued }) => {
        const tables = await frozenTables();
        transport.tables = tables;
        const tpPlan = await build([order("LimitDecrease", true)], false, tables);
        const slPlan = await build([order("StopLossDecrease", true)], false, tables);
        mockFreshBlockhash();
        setIsSolanaNetworkSelected(true);
        solanaActiveSession.publishWallet({ address: owner, signTransaction: undefined });
        const signAll = vi.fn(async (txs: Uint8Array[]) => Promise.all(txs.map((tx) => signTransactionBytes(tx))));
        const isPostCloseCheck = timing === "firstTabClosedBeforeSl" || timing === "lockRejected";
        const isSlRefused = timing === "slFailedBeforeSend" || timing === "slRefusedWhileChecking";
        const isCheckUngated = timing === "beforeSlSend" || timing === "slRefusedWhileChecking";

        let firstTabWallet: string | undefined = owner;
        let secondTabCheckingSl = false;
        let secondTabCheckPromise: Promise<unknown> | undefined;
        let releaseRefresh: (() => void) | undefined;
        const refreshGate = new Promise<void>((resolve) => {
          releaseRefresh = resolve;
        });

        let flagsReads = 0;
        transport.flags.mockImplementation(async () => {
          flagsReads++;
          if (!isPostCloseCheck && transport.rpc.sendTransaction.mock.calls.length === 1 && !secondTabCheckPromise) {
            const checkLease = gmsolOrderSubmitter.acquire({
              owner,
              holder: "check",
              onConfirmed: async () => {
                if (!isCheckUngated) await refreshGate;
              },
            })!;
            secondTabCheckPromise = checkLease.checkPending().finally(() => checkLease.release());
            if (timing === "slRefusedWhileChecking") {
              // Let the second tab see this tab still sending before the SL is refused.
              await sleep(20);
            }
          }
          if (isPostCloseCheck && flagsReads >= 4) {
            firstTabWallet = undefined;
          }
          if (isSlRefused && flagsReads >= 4) {
            return false;
          }
          return true;
        });
        const originalSend = transport.rpc.sendTransaction.getMockImplementation()!;
        transport.rpc.sendTransaction.mockImplementation((...args: Parameters<typeof originalSend>) => ({
          send: async () => {
            const sig = await originalSend(...args).send();
            if (timing === "afterSlSend" && transport.rpc.sendTransaction.mock.calls.length === 2) {
              releaseRefresh?.();
            }
            return sig;
          },
        }));
        transport.rpc.getSignatureStatuses.mockImplementation((sigs: string[]) => ({
          send: async () => {
            const tpSig =
              transport.rpc.sendTransaction.mock.calls[0] &&
              signatureOfWire(transport.rpc.sendTransaction.mock.calls[0][0]);
            const slSig =
              transport.rpc.sendTransaction.mock.calls[1] &&
              signatureOfWire(transport.rpc.sendTransaction.mock.calls[1][0]);
            if (sigs[0] === tpSig) {
              return { context: { slot: 2n }, value: [confirmed] };
            }
            if (isSlRefused) {
              return { context: { slot: 2n }, value: [null] };
            }
            if (timing === "slFailedOnChain" && sigs[0] === slSig) {
              return { context: { slot: 3n }, value: [{ ...confirmed, slot: 3n, err: { InstructionError: [0, "Custom"] } }] };
            }
            if (secondTabCheckingSl && sigs[0] === slSig) {
              if (timing === "slReadFails") throw new Error("RPC 503");
              if (timing === "slReadEmpty") return { context: { slot: 3n }, value: [null] };
            }
            return { context: { slot: 3n }, value: [{ ...confirmed, slot: 3n }] };
          },
        }));

        const originalLocks = navigator.locks;
        try {
          const batchPromise = sendGmsolOrderPlanBatch({
            items: [
              { plan: tpPlan, origin: "triggers" },
              { plan: slPlan, origin: "triggers" },
            ],
            getWalletAddress: () => firstTabWallet,
            signTransaction: vi.fn(signTransactionBytes),
            signAllTransactions: signAll,
            onConfirmed: async () => undefined,
          });
          const result = await batchPromise;
          secondTabCheckingSl = true;
          if (isPostCloseCheck) {
            expect(result.failedIndex).toBe(1);
            expect(getPendingGmsolSubmission(owner)?.signature).toBe(result.results[0].signatures[0]);
            if (timing === "lockRejected") {
              Object.defineProperty(navigator, "locks", {
                configurable: true,
                value: { request: () => Promise.reject(new Error("SecurityError")) },
              });
            }
            const checkLease = gmsolOrderSubmitter.acquire({
              owner,
              holder: "check",
              onConfirmed: async () => undefined,
            })!;
            secondTabCheckPromise = checkLease.checkPending().finally(() => checkLease.release());
          } else {
            releaseRefresh?.();
          }
          const secondTabResult = (await secondTabCheckPromise) as {
            signatures: string[];
            batchContinued?: true | "unknown";
          };

          if (isSlRefused || isPostCloseCheck) {
            expect(result.failedIndex).toBe(1);
            expect(transport.rpc.sendTransaction).toHaveBeenCalledTimes(1);
          } else if (timing === "slFailedOnChain") {
            expect(result.failedIndex).toBe(1);
            expect(transport.rpc.sendTransaction).toHaveBeenCalledTimes(2);
          } else {
            expect(result.error).toBeUndefined();
            expect(result.results).toHaveLength(2);
            expect(transport.rpc.sendTransaction).toHaveBeenCalledTimes(2);
          }
          expect(secondTabResult.signatures).toEqual([result.results[0].signatures[0]]);
          expect(secondTabResult.batchContinued).toBe(expectedContinued);
          expect(getPendingGmsolSubmission(owner)).toBeUndefined();
        } finally {
          Object.defineProperty(navigator, "locks", { configurable: true, value: originalLocks });
          releaseRefresh?.();
          solanaActiveSession.publishWallet(undefined);
          setIsSolanaNetworkSelected(false);
        }
      }
    );

    it.each(["openPrompt", "postSignFlagWait", "checkBeforeLock", "switchBeforeLock"] as const)(
      "acquires active-batch lock only after the first record is stored and rechecks session (%s) TRD-448",
      async (scenario) => {
        const tables = await frozenTables();
        transport.tables = tables;
        const pairA = [await build([order("LimitDecrease", true)], false, tables), await build([order("StopLossDecrease", true)], false, tables)];
        const pairB = [await build([order("LimitDecrease", true)], false, tables), await build([order("StopLossDecrease", true)], false, tables)];
        mockFreshBlockhash();
        setIsSolanaNetworkSelected(true);
        solanaActiveSession.publishWallet({ address: owner, signTransaction: undefined });
        const signAll = vi.fn(async (txs: Uint8Array[]) => Promise.all(txs.map((tx) => signTransactionBytes(tx))));
        const originalLocks = navigator.locks;
        const createGate = () => {
          let open: (() => void) | undefined;
          const wait = new Promise<void>((resolve) => {
            open = resolve;
          });
          return { wait, open: () => open?.() };
        };
        const gate = createGate();
        const reached = createGate();
        const checkPending = () => {
          const lease = gmsolOrderSubmitter.acquire({ owner, holder: "check", onConfirmed: async () => undefined })!;
          return lease.checkPending().finally(() => lease.release());
        };
        const runBatch = (plans: GmsolTransactionPlan[], overrides: Partial<Parameters<typeof sendGmsolOrderPlanBatch>[0]> = {}) =>
          sendGmsolOrderPlanBatch({
            items: plans.map((plan) => ({ plan, origin: "triggers" as const })),
            getWalletAddress: () => owner,
            signTransaction: vi.fn(signTransactionBytes),
            signAllTransactions: signAll,
            onConfirmed: async () => undefined,
            ...overrides,
          });

        try {
          if (scenario === "openPrompt" || scenario === "postSignFlagWait") {
            let holdNextFlagRead = false;
            transport.flags.mockImplementation(async () => {
              if (holdNextFlagRead) {
                holdNextFlagRead = false;
                reached.open();
                await gate.wait;
              }
              return true;
            });
            const tabBPromise = runBatch(pairB, {
              signAllTransactions: async (txs) => {
                if (scenario === "openPrompt") {
                  reached.open();
                  await gate.wait;
                }
                const signed = await signAll(txs);
                if (scenario === "postSignFlagWait") holdNextFlagRead = true;
                return signed;
              },
            });
            await reached.wait;

            let tabATpWire: string | undefined;
            transport.rpc.sendTransaction.mockImplementationOnce((wire: string) => ({
              send: async () => {
                tabATpWire = wire;
                throw new Error("504 Gateway Timeout");
              },
            }));
            transport.rpc.getSignatureStatuses.mockReturnValue({
              send: async () => ({ context: { slot: 3n }, value: [{ ...confirmed, slot: 3n }] }),
            });

            const tabAResult = await runBatch(pairA);
            const tabATpSig = signatureOfWire(tabATpWire!);
            expect([tabAResult.failedIndex, getPendingGmsolSubmission(owner)?.signature]).toEqual([0, tabATpSig]);

            const checkResult = await checkPending();
            expect([checkResult.signatures, checkResult.batchContinued, getPendingGmsolSubmission(owner)]).toEqual([
              [tabATpSig],
              undefined,
              undefined,
            ]);

            gate.open();
            const tabBResult = await tabBPromise;
            expect([tabBResult.error, tabBResult.results.length, transport.rpc.sendTransaction.mock.calls.length]).toEqual([
              undefined,
              2,
              3,
            ]);
          } else {
            let activeWallet: string | undefined = owner;
            let sharedHeld = false;
            Object.defineProperty(navigator, "locks", {
              configurable: true,
              value: {
                request: async (
                  _name: string,
                  options: { ifAvailable?: boolean },
                  callback: (lock: object | null) => unknown
                ) => {
                  if (options.ifAvailable) return callback(sharedHeld ? null : {});
                  reached.open();
                  await gate.wait;
                  sharedHeld = true;
                  try {
                    return await callback({});
                  } finally {
                    sharedHeld = false;
                  }
                },
              },
            });
            transport.rpc.getSignatureStatuses.mockImplementation((sigs: string[]) => ({
              send: async () => {
                const sentSigs = transport.rpc.sendTransaction.mock.calls.map((call) => signatureOfWire(call[0]));
                return { context: { slot: 2n }, value: [sentSigs.includes(sigs[0] as typeof sentSigs[number]) ? confirmed : null] };
              },
            }));

            const tabAPromise = runBatch(pairA, { getWalletAddress: () => activeWallet });
            await reached.wait;
            const recordedBeforeLock = getPendingGmsolSubmission(owner);
            const expectedRemainder = {
              unsentCount: 1,
              unsentOrderKinds: ["StopLossDecrease"],
              stepOrderKinds: ["LimitDecrease"],
            };
            expect(recordedBeforeLock?.batchRemainder).toMatchObject(expectedRemainder);
            expect(transport.rpc.sendTransaction).not.toHaveBeenCalled();

            if (scenario === "checkBeforeLock") {
              await expect(checkPending()).rejects.toBeInstanceOf(GmsolPendingSubmissionError);
              expect(getPendingGmsolSubmission(owner)?.signature).toBe(recordedBeforeLock?.signature);
              gate.open();
              const tabAResult = await tabAPromise;
              expect([tabAResult.error, tabAResult.results.length, transport.rpc.sendTransaction.mock.calls.length]).toEqual([
                undefined,
                2,
                2,
              ]);
              expect(getPendingGmsolSubmission(owner)).toBeUndefined();
            } else {
              activeWallet = undefined;
              gate.open();
              const tabAResult = await tabAPromise;
              expect(tabAResult.failedIndex).toBe(0);
              expect(transport.rpc.sendTransaction).not.toHaveBeenCalled();
              expect(getPendingGmsolSubmission(owner)).toMatchObject({
                signature: recordedBeforeLock?.signature,
                batchRemainder: expectedRemainder,
              });
            }
          }
        } finally {
          gate.open();
          Object.defineProperty(navigator, "locks", { configurable: true, value: originalLocks });
          setPendingGmsolSubmission(owner, undefined);
          solanaActiveSession.publishWallet(undefined);
          setIsSolanaNetworkSelected(false);
        }
      }
    );

    it("narrows 3-step replacement remainder when SL confirms and trailing cancel fails, and retains final-step checkpoint on background confirm after session switch TRD-448", async () => {
      const tables = await frozenTables();
      transport.tables = tables;
      const orderAddress = await getGmsolPda("user", [GMSOL_STORE_ADDRESS, owner]);
      const unchangedTpPrice = 70n * 10n ** 30n;
      const tpUpdatePlan = await buildGmsolOrderTransactions({
        owner,
        action: {
          type: "update",
          order: orderContext("LimitDecrease", true, orderAddress),
          changes: { ...orderUpdate("LimitDecrease", true), triggerPrice: undefined },
        },
        ...lifetime,
        lookupTables: tables,
        wrappedSolBalance: undefined,
        sdk,
      });
      const slOrder = order("StopLossDecrease", true);
      const slPlan = await build([slOrder], false, tables);
      const cancelPlan = await buildGmsolOrderTransactions({
        owner,
        action: { type: "cancel", order: orderContext("StopLossDecrease", true, orderAddress) },
        ...lifetime,
        lookupTables: tables,
        wrappedSolBalance: undefined,
        sdk,
      });
      mockFreshBlockhash();
      setIsSolanaNetworkSelected(true);
      solanaActiveSession.publishWallet({ address: owner, signTransaction: undefined });
      const signAll = vi.fn(async (txs: Uint8Array[]) => Promise.all(txs.map((tx) => signTransactionBytes(tx))));

      let secondTabCheckPromise: Promise<unknown> | undefined;
      let releaseRefresh: (() => void) | undefined;
      const refreshGate = new Promise<void>((resolve) => {
        releaseRefresh = resolve;
      });
      transport.flags.mockImplementation(async () => {
        if (transport.rpc.sendTransaction.mock.calls.length === 1 && !secondTabCheckPromise) {
          const checkLease = gmsolOrderSubmitter.acquire({
            owner,
            holder: "check",
            onConfirmed: async () => {
              await refreshGate;
            },
          })!;
          secondTabCheckPromise = checkLease.checkPending().finally(() => checkLease.release());
        }
        return true;
      });
      transport.rpc.getSignatureStatuses.mockImplementation((sigs: string[]) => ({
        send: async () => {
          const cancelSig =
            transport.rpc.sendTransaction.mock.calls[2] &&
            signatureOfWire(transport.rpc.sendTransaction.mock.calls[2][0]);
          if (cancelSig && sigs[0] === cancelSig) {
            return { context: { slot: 4n }, value: [{ ...confirmed, slot: 4n, err: { InstructionError: [0, "Custom"] } }] };
          }
          return { context: { slot: 3n }, value: [{ ...confirmed, slot: 3n }] };
        },
      }));

      try {
        const result = await sendGmsolOrderPlanBatch({
          items: [
            { plan: tpUpdatePlan, origin: "triggers", triggerPrice: unchangedTpPrice },
            { plan: slPlan, origin: "triggers" },
            { plan: cancelPlan, origin: "triggers" },
          ],
          getWalletAddress: () => owner,
          signTransaction: vi.fn(signTransactionBytes),
          signAllTransactions: signAll,
          onConfirmed: async () => undefined,
        });
        releaseRefresh?.();
        const secondTabResult = (await secondTabCheckPromise) as {
          batchContinued?: true | "unknown";
          batchRemainder?: {
            unsentCount: number;
            unsentCancelCount?: number;
            unsentOrderKinds?: string[];
            confirmedOrders?: Array<{ kind: string; triggerPrice?: string }>;
          };
        };

        expect(result.failedIndex).toBe(2);
        expect(secondTabResult.batchContinued).toBeUndefined();
        expect(secondTabResult.batchRemainder).toMatchObject({
          unsentCount: 1,
          unsentCancelCount: 1,
          confirmedOrders: [
            { kind: "LimitDecrease", triggerPrice: unchangedTpPrice.toString() },
            { kind: "StopLossDecrease", triggerPrice: slOrder.triggerPrice!.toString() },
          ],
        });
        expect(secondTabResult.batchRemainder?.unsentOrderKinds).toBeUndefined();

        // Background confirmation of the final step after a session switch must retain its checkpoint.
        transport.flags.mockResolvedValue(true);
        transport.rpc.sendTransaction.mockClear();
        let activeWallet: string | undefined = owner;
        transport.rpc.getSignatureStatuses.mockImplementation((sigs: string[]) => ({
          send: async () => {
            const finalSig =
              transport.rpc.sendTransaction.mock.calls[1] &&
              signatureOfWire(transport.rpc.sendTransaction.mock.calls[1][0]);
            if (finalSig && sigs[0] === finalSig) {
              activeWallet = undefined;
            }
            return { context: { slot: 5n }, value: [{ ...confirmed, slot: 5n }] };
          },
        }));
        const switchedResult = await sendGmsolOrderPlanBatch({
          items: [
            { plan: tpUpdatePlan, origin: "triggers", triggerPrice: unchangedTpPrice },
            { plan: slPlan, origin: "triggers" },
          ],
          getWalletAddress: () => activeWallet,
          signTransaction: vi.fn(signTransactionBytes),
          signAllTransactions: signAll,
          onConfirmed: async () => undefined,
        });
        expect(switchedResult.error).toBeUndefined();
        expect(getPendingGmsolSubmission(owner)?.signature).toBe(switchedResult.results[1].signatures[0]);
      } finally {
        releaseRefresh?.();
        setPendingGmsolSubmission(owner, undefined);
        solanaActiveSession.publishWallet(undefined);
        setIsSolanaNetworkSelected(false);
      }
    });

    it("confirms TP and continues to SL when RPC answers AlreadyProcessed to sendTransaction TRD-412", async () => {
      const tables = await frozenTables();
      transport.tables = tables;
      const tpPlan = await build([order("LimitDecrease", true)], false, tables);
      const slPlan = await build([order("StopLossDecrease", true)], false, tables);
      mockFreshBlockhash();
      const alreadyProcessed = getSolanaErrorFromJsonRpcError({
        code: -32002,
        message: "Transaction simulation failed: This transaction has already been processed",
        data: { err: "AlreadyProcessed", logs: [] },
      });
      transport.rpc.sendTransaction.mockReturnValueOnce({
        send: async () => {
          throw alreadyProcessed;
        },
      });
      let nextSlot = 2n;
      transport.rpc.getSignatureStatuses.mockImplementation(() => {
        const slot = nextSlot++;
        return { send: async () => ({ context: { slot }, value: [{ ...confirmed, slot }] }) };
      });
      const signAll = vi.fn(async (txs: Uint8Array[]) => Promise.all(txs.map((tx) => signTransactionBytes(tx))));

      const batchResult = await sendGmsolOrderPlanBatch({
        items: [
          { plan: tpPlan, origin: "triggers" },
          { plan: slPlan, origin: "triggers" },
        ],
        getWalletAddress: () => owner,
        signTransaction: vi.fn(signTransactionBytes),
        signAllTransactions: signAll,
        onConfirmed: async () => undefined,
      });

      expect(batchResult.error).toBeUndefined();
      expect(batchResult.failedIndex).toBeUndefined();
      expect(batchResult.results).toHaveLength(2);
      expect(transport.rpc.sendTransaction).toHaveBeenCalledTimes(2);
      expect(getPendingGmsolSubmission(owner)).toBeUndefined();
    });

    it("signs a split atomic increase with TP/SL across multiple groups in one batch prompt when signAllTransactions is available", async () => {
      const tables = await frozenTables(solMarket);
      transport.tables = tables;
      const plan = await build(
        [
          order("MarketIncrease", true, solMarket),
          order("LimitDecrease", true, solMarket),
          order("StopLossDecrease", true, solMarket),
        ],
        true,
        tables
      );
      expect(plan.groups.length).toBeGreaterThan(1);
      mockFreshBlockhash();
      let nextSlot = 2n;
      transport.rpc.getSignatureStatuses.mockImplementation(() => {
        const slot = nextSlot++;
        return { send: async () => ({ context: { slot }, value: [{ ...confirmed, slot }] }) };
      });
      const sign = vi.fn(signTransactionBytes);
      const signAll = vi.fn(async (txs: Uint8Array[]) => Promise.all(txs.map((tx) => signTransactionBytes(tx))));

      const result = await sendGmsolOrderTransactions({
        plan,
        origin: "tradebox",
        getWalletAddress: () => owner,
        signTransaction: sign,
        signAllTransactions: signAll,
        onConfirmed: async () => undefined,
      });

      expect(signAll).toHaveBeenCalledTimes(1);
      expect(signAll.mock.calls[0][0]).toHaveLength(2);
      expect(sign).not.toHaveBeenCalled();
      expect(result.signatures).toHaveLength(2);
      expect(getPendingGmsolSubmission(owner)).toBeUndefined();
    });
  });

  describe("swap and wrap fee-error and pending handling", () => {
    async function actionFixture(kind: "swap" | "wrap") {
      const wsolUsdc = GMSOL_MARKETS.find(
        (m) => m.marketTokenAddress === "BvC73rarCMrhEnk3JmqaLntpnrwfUCR5eTrf7HQu6ieg"
      )!;
      const usdc = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
      const action =
        kind === "wrap"
          ? { type: "wrap" as const, lamports: 1_000_000n }
          : {
              type: "swap" as const,
              order: {
                kind: "MarketSwap" as const,
                market: wsolUsdc,
                swapPath: [wsolUsdc.marketTokenAddress],
                payToken: usdc,
                payWithNativeSol: false,
                outToken: GMSOL_NATIVE_TOKEN.wrappedAddress,
                unwrapNative: false,
                amountIn: 1_000_000n,
                minOutput: 5_000_000n,
              },
            };
      const tables = emptyLookupTables();
      transport.tables = tables;
      const plan = await buildGmsolOrderTransactions({
        owner,
        action,
        ...lifetime,
        lookupTables: tables,
        wrappedSolBalance: undefined,
        sdk,
      });
      return { plan, sign: vi.fn(signTransactionBytes) };
    }

    it.each(["swap", "wrap"] as const)(
      "classifies a definitive preflight fee failure for %s as insufficient SOL and clears pending TRD-110",
      async (kind) => {
        const { plan, sign } = await actionFixture(kind);
        const rejection = getSolanaErrorFromJsonRpcError({
          code: -32002,
          message: "Transaction simulation failed",
          data: { err: "InsufficientFundsForFee", logs: [] },
        });
        transport.rpc.sendTransaction.mockReturnValueOnce({
          send: async () => {
            throw rejection;
          },
        });
        const error = await send(plan, { signTransaction: sign }).catch((err) => err);
        expect(error).toMatchObject({
          parentError: { name: "GmsolInsufficientSolError", parentError: rejection },
          errorContext: "sending",
          pendingSignature: undefined,
          submittedSignatures: [],
        });
        expect(classifyOrderFailure(error)).toMatchObject({
          submission: "failed",
          insufficientSol: true,
        });
        expect(getPendingGmsolSubmission(owner)).toBeUndefined();
      }
    );

    it.each(["swap", "wrap"] as const)(
      "preserves insufficient SOL cause on failed confirmation for %s TRD-110",
      async (kind) => {
        const { plan, sign } = await actionFixture(kind);
        transport.rpc.getSignatureStatuses.mockReturnValue({
          send: async () => ({ value: [{ ...confirmed, err: "InsufficientFundsForFee" }] }),
        });
        const error = await send(plan, { signTransaction: sign }).catch((err) => err);
        expect(error).toMatchObject({
          parentError: { name: "GmsolInsufficientSolError" },
          errorContext: "minting",
        });
        expect(error.failedSignature).toBeDefined();
        expect(classifyOrderFailure(error)).toMatchObject({
          submission: "failed",
          insufficientSol: true,
        });
        expect(getPendingGmsolSubmission(owner)).toBeUndefined();
      }
    );

    it.each(["swap", "wrap"] as const)(
      "keeps %s pending when the broadcast outcome is unknown TRD-110",
      async (kind) => {
        const { plan, sign } = await actionFixture(kind);
        transport.rpc.sendTransaction.mockReturnValueOnce({
          send: async () => {
            throw new Error("transport timeout");
          },
        });
        const error = await send(plan, { signTransaction: sign }).catch((err) => err);
        expect(error.pendingSignature).toBeDefined();
        expect(getPendingGmsolSubmission(owner)?.signature).toBe(error.pendingSignature);
        expect(classifyOrderFailure(error)).toMatchObject({
          submission: "unknown",
          insufficientSol: false,
        });
      }
    );
  });
});

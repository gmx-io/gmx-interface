import { AccountRole, address, type Instruction } from "@solana/kit";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { setAbFlagEnabled } from "config/ab";
import {
  GMSOL_STORE_ADDRESS,
  SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID as ASSOCIATED_TOKEN_PROGRAM,
  SOLANA_COMPUTE_BUDGET_PROGRAM_ID as COMPUTE_BUDGET_PROGRAM,
  SOLANA_SYSTEM_PROGRAM_ID,
  SOLANA_TOKEN_PROGRAM_ID,
} from "config/gmsol/program";
import { copySolanaBytes } from "lib/solana/bytes";

import { getGmsolPda } from "../addresses";
import { buildGmsolOrderTransactions } from "../buildOrderTransactions";
import type { GmsolCreateOrder, GmsolTransactionPlan } from "../types";
import { validateGmsolTransactionPlan } from "../validateTransaction";
import { initializeGmsolWasm, other, owner, sdk } from "./gmsolWasm";
import {
  build,
  buildAtomicPlan,
  buildNativeAtomicPlan,
  compactOrderCases,
  compactOrderInstruction,
  encode,
  frozenTables,
  gmsolName,
  instructionsOf,
  lifetime,
  market,
  mutateInstructions,
  order,
  orderContext,
  orderUpdate,
  positionOrderSides,
  solMarket,
  wrappedSolShortfalls,
} from "./orderFixtures";

type Mutation = (ixs: Instruction[]) => Instruction[];
const foreignProgram: Mutation = (ixs) => [
  ...ixs,
  { ...ixs.find((ix) => gmsolName(ix) !== undefined)!, programAddress: address(other) },
];
const where =
  (match: (ix: Instruction) => boolean, change: (ix: Instruction) => Instruction): Mutation =>
  (ixs) =>
    ixs.map((ix) => (match(ix) ? change(ix) : ix));
const named = (name: string) => (ix: Instruction) => gmsolName(ix) === name;
const isComputePrice = (ix: Instruction) => ix.programAddress === COMPUTE_BUDGET_PROGRAM && ix.data?.[0] === 3;
const isAta = (ix: Instruction) => ix.programAddress === ASSOCIATED_TOKEN_PROGRAM;
const otherAccount = (index: number) => (ix: Instruction) => ({
  ...ix,
  accounts: ix.accounts!.map((account, i) =>
    i === index ? { address: address(other), role: AccountRole.READONLY } : account
  ),
});
const flipByte = (offset: number) => (ix: Instruction) => {
  const data = copySolanaBytes(ix.data!);
  data[offset] ^= 1;
  return { ...ix, data };
};
const truncate = (length: number) => (ix: Instruction) => ({ ...ix, data: copySolanaBytes(ix.data!).slice(0, length) });
async function expectRejections(plan: GmsolTransactionPlan, rows: [string, Mutation][]) {
  for (const [message, change] of rows)
    await expect(validateGmsolTransactionPlan(mutateInstructions(plan, change)), message).rejects.toThrow(message);
}

async function createdOrderContext(kind: GmsolCreateOrder["kind"], isLong: boolean) {
  const lookupTables = await frozenTables();
  const plan = await build([order(kind, isLong)], false, lookupTables);
  const { orderAddresses } = await validateGmsolTransactionPlan(plan);
  return { context: orderContext(kind, isLong, orderAddresses[0]), lookupTables };
}

async function editableOrderPlan(type: "update" | "cancel") {
  const lookupTables = await frozenTables();
  const orderAddress = await getGmsolPda("order", [GMSOL_STORE_ADDRESS, owner], [new Uint8Array(32)]);
  const context = orderContext("LimitIncrease", true, orderAddress);
  const action =
    type === "update"
      ? { type: "update" as const, order: context, changes: orderUpdate("LimitIncrease", true) }
      : { type: "cancel" as const, order: context };
  const plan = await buildGmsolOrderTransactions({
    owner,
    action,
    ...lifetime,
    lookupTables,
    wrappedSolBalance: undefined,
    sdk,
  });
  return { plan, action };
}

async function buildNativeIncrease() {
  const native = {
    ...order("MarketIncrease", true, solMarket),
    payToken: solMarket.longTokenAddress,
    payWithNativeSol: true,
    collateralDeltaAmount: 10000000n,
  };
  return build([native]);
}

async function buildCompactedPlan({ kind, isLong, minOutput }: (typeof compactOrderCases)[number]) {
  const plan = await build([{ ...order(kind, isLong), minOutput }]);
  return mutateInstructions(plan, (ixs) => ixs.map(compactOrderInstruction));
}

describe("validateTransaction", () => {
  beforeAll(initializeGmsolWasm);
  beforeEach(() => setAbFlagEnabled("solanaNetwork", true));
  afterEach(() => setAbFlagEnabled("solanaNetwork", false));

  describe("pinned WASM orders", () => {
    it.each(positionOrderSides)("accepts a pinned WASM %s create (isLong=%s) FESOL-56", async (kind, isLong) => {
      const lookupTables = await frozenTables();
      const plan = await build([order(kind, isLong)], false, lookupTables);
      const result = await validateGmsolTransactionPlan(plan);
      expect(result.orderAddresses).toHaveLength(1);
      // A new position also prefunds its position-cut order's keeper fee.
      expect(result.keeperLamports).toBe(kind.includes("Increase") ? 600000n : 300000n);
      const prepared = instructionsOf(plan)
        .flat()
        .filter((ix) => gmsolName(ix) === "prepare_position");
      expect(prepared, kind).toHaveLength(kind.includes("Increase") ? 1 : 0);
    });

    it.each(positionOrderSides)("accepts a pinned WASM %s update (isLong=%s) FESOL-56", async (kind, isLong) => {
      const { context, lookupTables } = await createdOrderContext(kind, isLong);
      const action = { type: "update" as const, order: context, changes: orderUpdate(kind, isLong) };
      const edited = await buildGmsolOrderTransactions({
        owner,
        action,
        ...lifetime,
        lookupTables,
        wrappedSolBalance: undefined,
        sdk,
      });
      await expect(validateGmsolTransactionPlan(edited)).resolves.toBeDefined();
    });

    it.each(positionOrderSides)("accepts a pinned WASM %s cancel (isLong=%s) FESOL-56", async (kind, isLong) => {
      const { context, lookupTables } = await createdOrderContext(kind, isLong);
      const action = { type: "cancel" as const, order: context };
      const edited = await buildGmsolOrderTransactions({
        owner,
        action,
        ...lifetime,
        lookupTables,
        wrappedSolBalance: undefined,
        sdk,
      });
      await expect(validateGmsolTransactionPlan(edited)).resolves.toBeDefined();
    });

    it("accepts a swap cancellation without a position order kind FESOL-56", async () => {
      const lookupTables = await frozenTables();
      // A swap escrows only its input and output tokens, and a cancel carries no order kind.
      const { kind: _kind, ...accounts } = orderContext("LimitIncrease", false, other);
      const swap = {
        ...accounts,
        finalOutputToken: market.shortTokenAddress,
        longToken: undefined,
        shortToken: undefined,
      };
      const cancelled = await buildGmsolOrderTransactions({
        owner,
        action: { type: "cancel", order: swap },
        ...lifetime,
        lookupTables,
        wrappedSolBalance: undefined,
        sdk,
      });
      await expect(validateGmsolTransactionPlan(cancelled)).resolves.toBeDefined();
    });
  });

  describe("wallet wrapping and atomic order groups", () => {
    it("validates wrapping native SOL into the wallet FESOL-56", async () => {
      const plan = await buildNativeIncrease();
      expect((await validateGmsolTransactionPlan(plan)).wrapLamports).toBe(10000000n);
    });

    it("rejects token operations other than wallet SyncNative FESOL-56", async () => {
      const plan = await buildNativeIncrease();
      await expectRejections(plan, [
        [
          "Only wallet SyncNative is allowed",
          where((ix) => ix.programAddress === SOLANA_TOKEN_PROGRAM_ID, flipByte(0)),
        ],
      ]);
    });

    it("validates all three order addresses in an indivisible increase with TP/SL FESOL-56", async () => {
      const plan = await buildAtomicPlan();
      expect((await validateGmsolTransactionPlan(plan)).orderAddresses).toHaveLength(3);
    });

    it("assigns keeper fees and created accounts to their transaction in a split increase with TP/SL", async () => {
      const plan = await buildAtomicPlan(solMarket);
      const validated = await validateGmsolTransactionPlan(plan);
      expect(validated.transactionCosts.map((cost) => cost.keeperLamports)).toEqual([300000n, 900000n]);
      expect(validated.transactionCosts[1].createdAccounts).toEqual({
        walletTokenAccount: 0,
        escrowTokenAccount: 6,
        user: 0,
        position: 0,
        order: 3,
      });
    });

    it.each([
      ["an order", (ix: Instruction) => gmsolName(ix) === "create_order_v2"],
      [
        "an escrow token account",
        (ix: Instruction) => ix.programAddress === ASSOCIATED_TOKEN_PROGRAM && ix.accounts?.[2].address !== owner,
      ],
    ] as const)("rejects moving %s from the order transaction into setup", async (_, match) => {
      const plan = await buildAtomicPlan(solMarket);
      const instructions = instructionsOf(plan);
      const unsafe = instructions[1].find(match)!;
      expect(unsafe).toBeDefined();
      const changed = structuredClone(plan);
      const kept = instructions[1].filter((ix) => ix !== unsafe);
      changed.groups = [[encode(plan, [...instructions[0], unsafe])], [encode(plan, kept)]];
      await expect(validateGmsolTransactionPlan(changed)).rejects.toThrow("must stay in the final transaction");
    });

    it.each(wrappedSolShortfalls)(
      "assigns keeper and wrapping costs for a WSOL balance of %s and shortfall of %s TRD-72",
      async (wrapped, shortfall) => {
        const plan = await buildNativeAtomicPlan(wrapped);
        const validated = await validateGmsolTransactionPlan(plan);
        expect(validated.orderAddresses).toHaveLength(3);
        expect(
          validated.transactionCosts.map(({ keeperLamports, wrapLamports }) => ({ keeperLamports, wrapLamports }))
        ).toEqual([
          { keeperLamports: 300000n, wrapLamports: shortfall },
          { keeperLamports: 900000n, wrapLamports: 0n },
        ]);
      }
    );

    it.each(wrappedSolShortfalls.filter(([, shortfall]) => shortfall > 0n))(
      "rejects wrapping again after a WSOL balance of %s gained %s lamports TRD-72",
      async (wrapped, shortfall) => {
        const plan = await buildNativeAtomicPlan(wrapped);
        await expect(validateGmsolTransactionPlan({ ...plan, wrappedSolBalance: wrapped + shortfall })).rejects.toThrow(
          "Unexpected SOL transfer amount"
        );
      }
    );

    it.each(wrappedSolShortfalls)("requires a WSOL snapshot at balance %s (shortfall=%s) TRD-72", async (wrapped) => {
      const plan = await buildNativeAtomicPlan(wrapped);
      await expect(validateGmsolTransactionPlan({ ...plan, wrappedSolBalance: undefined })).rejects.toThrow(
        "Invalid wrapped SOL snapshot"
      );
    });
  });

  describe("compacted output bounds", () => {
    it.each(compactOrderCases)(
      "accepts a compacted $kind order with its intended bound (isLong=$isLong, minOutput=$minOutput) FESOL-56",
      async (row) => {
        const compact = await buildCompactedPlan(row);
        await expect(validateGmsolTransactionPlan(compact)).resolves.toBeDefined();
      }
    );

    it.each(compactOrderCases.filter(({ minOutput }) => minOutput === 0n))(
      "rejects an omitted bound when the $kind intent requires output (isLong=$isLong) FESOL-56",
      async (row) => {
        const compact = await buildCompactedPlan(row);
        if (compact.action.type !== "create") throw new Error("Expected a create plan");
        compact.action.orders[0].minOutput = 10n ** 10n;
        await expect(validateGmsolTransactionPlan(compact)).rejects.toThrow("Unexpected order minOutput");
      }
    );
  });

  describe("invalid plans and instructions", () => {
    it("rejects each create rule at its own check on the frozen tables FESOL-56", async () => {
      const tables = await frozenTables();
      const plan = await build([order()], false, tables);
      const transfer: Instruction = {
        programAddress: address(SOLANA_SYSTEM_PROGRAM_ID),
        accounts: [
          { address: address(owner), role: AccountRole.WRITABLE_SIGNER },
          { address: address(other), role: AccountRole.WRITABLE },
        ],
        data: Uint8Array.of(2, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0),
      };
      await expectRejections(plan, [
        ["Unexpected instruction program", foreignProgram],
        ["Unexpected gmsol instruction", where(named("create_order_v2"), flipByte(0))],
        ["Unexpected receiver account", where(named("create_order_v2"), otherAccount(1))],
        ["Unexpected order executionLamports", where(named("create_order_v2"), flipByte(42))],
        ["Unexpected order amount", where(named("create_order_v2"), flipByte(51))],
        ["Truncated instruction data", where(named("create_order_v2"), truncate(45))],
        ["Invalid compute price", where(isComputePrice, flipByte(4))],
        ["Unexpected ATA owner or mint", where(isAta, otherAccount(2))],
        ["Unexpected SOL receiver", (ixs) => [...ixs, transfer]],
      ]);
    });

    it("rejects a v0 message whose planned lookup table is missing FESOL-56", async () => {
      const plan = await build([order()], false, await frozenTables());
      await expect(validateGmsolTransactionPlan({ ...plan, lookupTables: {} })).rejects.toThrow(
        "Unresolved lookup table"
      );
    });

    it("rejects each update rule at its own check on the frozen tables FESOL-56", async () => {
      const { plan } = await editableOrderPlan("update");
      await expectRejections(plan, [
        ["Unexpected instruction program", foreignProgram],
        ["Unexpected updated size_delta_value", where(named("update_order_v2"), flipByte(9))],
        ["Unexpected order account", where(named("update_order_v2"), otherAccount(3))],
      ]);
    });

    it("rejects each cancel rule at its own check on the frozen tables FESOL-56", async () => {
      const { plan } = await editableOrderPlan("cancel");
      await expectRejections(plan, [
        ["Unexpected instruction program", foreignProgram],
        ["Unexpected receiver account", where(named("close_order_v2"), otherAccount(4))],
        ["Unexpected rent_receiver account", where(named("close_order_v2"), otherAccount(5))],
        ["Unexpected initial_collateral_token_ata account", where(named("close_order_v2"), otherAccount(17))],
        ["Unexpected close reason", where(named("close_order_v2"), flipByte(9))],
      ]);
    });

    it("rejects a cancellation whose receiver is not the wallet FESOL-56", async () => {
      const { plan, action } = await editableOrderPlan("cancel");
      await expect(
        validateGmsolTransactionPlan({ ...plan, action: { ...action, order: { ...action.order, receiver: other } } })
      ).rejects.toThrow("Order owner and receivers must be the wallet");
    });

    it.each(["update", "cancel"] as const)("checks the %s receiver before its instructions FESOL-56", async (type) => {
      const { plan, action } = await editableOrderPlan(type);
      await expect(
        validateGmsolTransactionPlan({
          ...mutateInstructions(plan, foreignProgram),
          action: { ...action, order: { ...action.order, receiver: other } },
        })
      ).rejects.toMatchObject({ message: "Order owner and receivers must be the wallet" });
    });
  });
});

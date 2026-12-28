import { address, getTransactionEncoder, signTransaction, type Instruction } from "@solana/kit";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { setAbFlagEnabled } from "config/ab";
import { GMSOL_LOOKUP_TABLE_ADDRESSES } from "config/gmsol/lookupTables";
import { GMSOL_STORE_ADDRESS } from "config/gmsol/program";
import { copySolanaBytes } from "lib/solana/bytes";

import { decodeGmsolTransaction, validateGmsolTransactionPlan } from "../validateTransaction";
import { validateGmsolWalletTransaction } from "../validateWalletTransaction";
import { initializeGmsolWasm, other, signingKey } from "./gmsolWasm";
import {
  accountAssertion,
  build,
  computeUnitLimit,
  computeUnitPrice,
  encode,
  frozenTables,
  order,
  raiseComputeBudget,
  walletMessage,
} from "./orderFixtures";

const changed = "Wallet returned a different transaction message";
const unsupported = "Unsupported Lighthouse assertion encoding";
const changes: Record<string, [string, (ix: Instruction[]) => Instruction[]]> = {
  remove: [changed, (ix) => ix.filter((_, i) => i !== 2)],
  reorder: [changed, (ix) => [ix[0], ix[2], ix[1], ...ix.slice(3)]],
  fees: [changed, (ix) => ix.map((x, i) => (i === 1 ? { ...x, data: Uint8Array.of(2, 1, 0, 0, 0) } : x))],
  priceOverCap: [
    "Invalid compute price",
    (ix) => ix.map((x, i) => (i === 2 ? { ...x, data: computeUnitPrice(1_000_001n) } : x)),
  ],
  budgetTrailing: [
    "Unexpected trailing instruction data",
    (ix) => ix.map((x, i) => (i === 2 ? { ...x, data: Uint8Array.of(...computeUnitPrice(1n), 0) } : x)),
  ],
  extraBudget: [changed, (ix) => [...ix, ix[2]]],
  secondLimit: [changed, (ix) => ix.map((x, i) => (i === 2 ? ix[1] : x))],
  unprotectedLowerLimit: [
    changed,
    (ix) => ix.slice(1, -1).map((x, i) => (i === 0 ? { ...x, data: computeUnitLimit(799_999) } : x)),
  ],
  unprotectedOrder: [
    changed,
    (ix) =>
      raiseComputeBudget(ix.slice(1, -1), false).map((x, i, all) =>
        i === all.length - 1
          ? { ...x, data: copySolanaBytes(x.data!).map((byte, at) => (at === 60 ? byte ^ 1 : byte)) }
          : x
      ),
  ],
  unprotectedExtra: [changed, (ix) => [...ix.slice(1, -1), ix[2]]],
  unprotectedMissing: [changed, (ix) => ix.slice(1, -2)],
  program: [changed, (ix) => ix.map((x, i) => (i === 0 ? { ...x, programAddress: address(other) } : x))],
  unrelated: [
    changed,
    (ix) => ix.map((x, i) => (i === 0 ? { ...x, accounts: [{ address: address(other), role: 0 }] } : x)),
  ],
  permissions: [
    changed,
    (ix) => ix.map((x, i) => (i === 0 ? { ...x, accounts: [{ address: address(GMSOL_STORE_ADDRESS), role: 1 }] } : x)),
  ],
  extraAccounts: [
    "Unexpected Lighthouse assertion account",
    (ix) => ix.map((x, i) => (i === 0 ? { ...x, accounts: [...x.accounts!, ...x.accounts!] } : x)),
  ],
  memoryWrite: [
    "Unsupported Lighthouse instruction",
    (ix) => ix.map((x, i) => (i === 0 ? { ...x, data: Uint8Array.of(0, 4, 1) } : x)),
  ],
  memoryClose: [
    "Unsupported Lighthouse instruction",
    (ix) => ix.map((x, i) => (i === 0 ? { ...x, data: Uint8Array.of(1, 4, 1) } : x)),
  ],
  truncated: [
    "Truncated instruction data",
    (ix) => ix.map((x, i) => (i === 0 ? { ...x, data: accountAssertion.slice(0, -1) } : x)),
  ],
  trailing: [
    "Unexpected trailing instruction data",
    (ix) => ix.map((x, i) => (i === 0 ? { ...x, data: Uint8Array.from([...accountAssertion, 0]) } : x)),
  ],
  unknownField: [unsupported, (ix) => ix.map((x, i) => (i === 0 ? { ...x, data: Uint8Array.of(6, 4, 1, 9) } : x))],
  unknownLog: [
    unsupported,
    (ix) => ix.map((x, i) => (i === 0 ? { ...x, data: Uint8Array.of(6, 7, 1, 0, ...new Uint8Array(9)) } : x)),
  ],
  compact: [
    "Noncanonical Lighthouse compact integer",
    (ix) => ix.map((x, i) => (i === 0 ? { ...x, data: Uint8Array.of(6, 4, 129, 0, 0, ...new Uint8Array(9)) } : x)),
  ],
};

async function buildWalletPlan(lookupTables: Record<string, string[]> = {}) {
  const plan = await build([order()], false, lookupTables);
  plan.lookupTables = { [GMSOL_LOOKUP_TABLE_ADDRESSES[0]]: [], [GMSOL_LOOKUP_TABLE_ADDRESSES[1]]: [], ...lookupTables };
  return plan;
}

describe("validateWalletTransaction", () => {
  beforeAll(initializeGmsolWasm);
  beforeEach(() => setAbFlagEnabled("solanaNetwork", true));
  afterEach(() => setAbFlagEnabled("solanaNetwork", false));

  it.each([false, true])("accepts signed Phantom protection assertions (frozen LUTs=%s) TRD-72", async (useTables) => {
    const plan = await buildWalletPlan(useTables ? await frozenTables() : {});
    const signed = await signTransaction(
      [signingKey],
      walletMessage(plan, (ix) => ix)
    );
    const signedBytes = copySolanaBytes(getTransactionEncoder().encode(signed));
    expect(
      validateGmsolWalletTransaction({ originalBytes: plan.groups[0][0], signedBytes, plan }).isChangedByWallet
    ).toBe(true);
  });

  it.each([
    [true, false],
    [true, true],
    [false, false],
    [false, true],
  ])("accepts a changed compute budget (assertions=%s, frozen LUTs=%s) TRD-468", async (isProtected, useTables) => {
    const plan = await buildWalletPlan(useTables ? await frozenTables() : {});
    const [bytes] = plan.groups[0];
    const instructions = [...decodeGmsolTransaction(bytes, plan).message.instructions];
    const signedBytes = encode(plan, raiseComputeBudget(instructions, isProtected));
    expect(validateGmsolWalletTransaction({ originalBytes: bytes, signedBytes, plan }).isChangedByWallet).toBe(true);
  });

  it.each([1_460_000, 2 ** 32 - 1])("accepts limit %s from the wallet but not in the plan TRD-468", async (units) => {
    const plan = await buildWalletPlan();
    const [bytes] = plan.groups[0];
    const [limit, price, ...rest] = decodeGmsolTransaction(bytes, plan).message.instructions;
    const signedBytes = encode(plan, [
      { ...limit, data: computeUnitLimit(units) },
      { ...price, data: computeUnitPrice(1_000_000n) },
      ...rest,
    ]);
    expect(validateGmsolWalletTransaction({ originalBytes: bytes, signedBytes, plan }).isChangedByWallet).toBe(true);
    await expect(validateGmsolTransactionPlan({ ...plan, groups: [[signedBytes]] })).rejects.toThrow(
      "Invalid compute limit"
    );
  });

  it.each(Object.entries(changes))("rejects wallet mutation %s TRD-72", async (name, [message, change]) => {
    const plan = await buildWalletPlan();
    const signedBytes = copySolanaBytes(getTransactionEncoder().encode(walletMessage(plan, change)));
    expect(() => validateGmsolWalletTransaction({ originalBytes: plan.groups[0][0], signedBytes, plan }), name).toThrow(
      expect.objectContaining({ message })
    );
  });
});

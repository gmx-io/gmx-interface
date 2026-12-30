import {
  address,
  blockhash,
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  getAddressEncoder,
  getTransactionEncoder,
  type Instruction,
} from "@solana/kit";

import { GMSOL_LOOKUP_TABLE_ADDRESSES } from "config/gmsol/lookupTables";
import { GMSOL_MARKETS } from "config/gmsol/markets";
import { GMSOL_STORE_ADDRESS, GMSOL_STORE_PROGRAM_ID } from "config/gmsol/program";
import { GMSOL_TOKENS } from "config/gmsol/tokens";
import { copySolanaBytes } from "lib/solana/bytes";

import { getGmsolAta, getGmsolPda, getGmsolPositionAddress } from "../addresses";
import { buildGmsolOrderTransactions } from "../buildOrderTransactions";
import { compactCreateOrderData, decodeGmsolStoreInstruction, readCreateOrderParams } from "../decodeInstruction";
import type { GmsolCreateOrder, GmsolTransactionPlan } from "../types";
import { decodeGmsolTransaction } from "../validateTransaction";
import { owner, sdk } from "./gmsolWasm";

export const market = GMSOL_MARKETS.find(
  (m) => m.marketTokenAddress === "Dqq58gS1TgRMDouUbdvhhzc51XXTNHG921WLxH9X2eB8"
)!;
export const solMarket = GMSOL_MARKETS.find(
  (m) => m.marketTokenAddress === "BvC73rarCMrhEnk3JmqaLntpnrwfUCR5eTrf7HQu6ieg"
)!;
export const lifetime = { recentBlockhash: "11111111111111111111111111111111", lastValidBlockHeight: 1n };

export const positionOrderSides = [
  ["MarketIncrease", true],
  ["MarketIncrease", false],
  ["LimitIncrease", true],
  ["LimitIncrease", false],
  ["MarketDecrease", true],
  ["MarketDecrease", false],
  ["LimitDecrease", true],
  ["LimitDecrease", false],
  ["StopLossDecrease", true],
  ["StopLossDecrease", false],
] as const;

export const compactOrderCases = positionOrderSides
  .filter(([kind]) => kind === "LimitIncrease" || kind === "LimitDecrease" || kind === "StopLossDecrease")
  .flatMap(([kind, isLong]) => [0n, 10n ** 10n].map((minOutput) => ({ kind, isLong, minOutput })));

export function order(
  kind: GmsolCreateOrder["kind"] = "LimitIncrease",
  isLong = true,
  selected = market
): GmsolCreateOrder {
  return {
    kind,
    market: selected,
    collateralToken: selected.longTokenAddress,
    indexTokenDecimals: GMSOL_TOKENS.find((token) => token.address === selected.indexTokenAddress)!.decimals,
    isLong,
    sizeDeltaUsd: 10n ** 31n,
    collateralDeltaAmount: kind.includes("Increase") ? 1000000n : 0n,
    minOutput: 0n,
    acceptablePrice: 100000n * 10n ** 30n,
    triggerPrice: kind.includes("Market") ? undefined : 90000n * 10n ** 30n,
    payToken: undefined,
    payWithNativeSol: false,
    receiveToken: undefined,
    swapPath: [],
    unwrapNative: false,
    validFromTs: undefined,
    decreaseSwapType: undefined,
  };
}

export async function build(orders: GmsolCreateOrder[], atomic = false, lookupTables: Record<string, string[]> = {}) {
  return buildGmsolOrderTransactions({
    owner,
    action: { type: "create", orders, atomic, existingPositionSizeUsd: undefined },
    ...lifetime,
    lookupTables,
    wrappedSolBalance: undefined,
    sdk,
  });
}

// Same layout as the frozen tables: shared accounts in the first, the market only in the second.
export async function frozenTables(selected = market) {
  const marketPda = await getGmsolPda("market", [GMSOL_STORE_ADDRESS, selected.marketTokenAddress]);
  const excluded = new Set([
    owner,
    marketPda,
    await getGmsolPda("user", [GMSOL_STORE_ADDRESS, owner]),
    await getGmsolPositionAddress({
      owner,
      marketToken: selected.marketTokenAddress,
      collateralToken: selected.longTokenAddress,
      isLong: true,
    }),
    await getGmsolAta(owner, selected.longTokenAddress),
    await getGmsolAta(owner, selected.shortTokenAddress),
  ]);
  const single = await build([order("LimitIncrease", true, selected)]);
  const keys = single.groups
    .flat()
    .flatMap((bytes) => [...decodeGmsolTransaction(bytes, single).compiled.staticAccounts]);
  return {
    [GMSOL_LOOKUP_TABLE_ADDRESSES[0]]: [...new Set(keys)].filter((key) => !excluded.has(key)),
    [GMSOL_LOOKUP_TABLE_ADDRESSES[1]]: [marketPda],
  };
}

export const instructionsOf = (plan: GmsolTransactionPlan) =>
  plan.groups.flat().map((bytes) => [...decodeGmsolTransaction(bytes, plan).message.instructions]);

export const gmsolName = (ix: Instruction) => decodeGmsolStoreInstruction(ix)?.name;

export function getCreateOrderParams(ix: Instruction) {
  const decoded = decodeGmsolStoreInstruction(ix);
  if (decoded?.name !== "create_order_v2") return undefined;
  decoded.reader.read(32); // The pinned ABI puts a 32-byte nonce before the parameters.
  return readCreateOrderParams(decoded.reader);
}

export function orderContext(kind: GmsolCreateOrder["kind"], isLong: boolean, orderAddress: string) {
  return {
    kind,
    isLong,
    address: orderAddress,
    marketToken: market.marketTokenAddress,
    owner,
    receiver: owner,
    rentReceiver: owner,
    referrer: undefined,
    initialCollateralToken: kind.includes("Increase") ? market.longTokenAddress : undefined,
    finalOutputToken: kind.includes("Increase") ? undefined : market.longTokenAddress,
    longToken: market.longTokenAddress,
    shortToken: market.shortTokenAddress,
    unwrapNative: false,
    callback: undefined,
  };
}

export const orderUpdate = (kind: GmsolCreateOrder["kind"], isLong: boolean) => ({
  kind,
  indexTokenDecimals: 8,
  isLong,
  sizeDeltaUsd: 20n * 10n ** 30n,
  acceptablePrice: 100001n * 10n ** 30n,
  triggerPrice: 90001n * 10n ** 30n,
  minOutput: undefined,
  validFromTs: undefined,
});

export async function buildAtomicPlan(selected = market) {
  const tables = await frozenTables(selected);
  return build(
    [
      order("MarketIncrease", true, selected),
      order("LimitDecrease", true, selected),
      order("StopLossDecrease", true, selected),
    ],
    true,
    tables
  );
}

// The TradeBox's shape: a native increase that refunds as SOL, then SL before TP, which is not kind id order.
export async function nativeAtomicFixture() {
  const tables = await frozenTables(solMarket);
  const action = {
    type: "create" as const,
    atomic: true,
    existingPositionSizeUsd: undefined,
    orders: [
      {
        ...order("MarketIncrease", true, solMarket),
        payToken: solMarket.longTokenAddress,
        payWithNativeSol: true,
        unwrapNative: true,
        collateralDeltaAmount: 5_000_000n,
      },
      order("StopLossDecrease", true, solMarket),
      order("LimitDecrease", true, solMarket),
    ],
  };
  return { tables, action };
}

export const wrappedSolShortfalls = [
  [0n, 5_000_000n],
  [2_000_000n, 3_000_000n],
  [5_000_000n, 0n],
  [7_000_000n, 0n],
] as const;

export async function buildNativeAtomicPlan(wrappedSolBalance: bigint) {
  const { tables, action } = await nativeAtomicFixture();
  return buildGmsolOrderTransactions({ owner, action, ...lifetime, lookupTables: tables, wrappedSolBalance, sdk });
}

function compile(plan: GmsolTransactionPlan, instructions: Instruction[]) {
  return compileTransaction(
    compressTransactionMessageUsingAddressLookupTables(
      {
        version: 0,
        feePayer: { address: address(plan.owner) },
        lifetimeConstraint: {
          blockhash: blockhash(plan.recentBlockhash),
          lastValidBlockHeight: plan.lastValidBlockHeight,
        },
        instructions,
      },
      Object.fromEntries(Object.entries(plan.lookupTables).map(([key, values]) => [key, values.map(address)]))
    )
  );
}

export const encode = (plan: GmsolTransactionPlan, instructions: Instruction[]) =>
  copySolanaBytes(getTransactionEncoder().encode(compile(plan, instructions)));

export function mutateInstructions(plan: GmsolTransactionPlan, change: (ix: Instruction[]) => Instruction[]) {
  const next = structuredClone(plan);
  next.groups = [[encode(next, change([...decodeGmsolTransaction(next.groups[0][0], next).message.instructions]))]];
  return next;
}

export function compactOrderInstruction(ix: Instruction): Instruction {
  if (ix.programAddress !== GMSOL_STORE_PROGRAM_ID) return ix;
  const accounts = ix.accounts!.map((account) => account.address);
  return { ...ix, data: compactCreateOrderData(copySolanaBytes(ix.data!), accounts) };
}

// Phantom's observed account/token assertion encodings, including Borsh LogLevel ordinal 4.
export const lighthouse = address("L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95");
export const accountAssertion = Uint8Array.of(6, 4, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
export const tokenAssertion = Uint8Array.of(
  10,
  4,
  4,
  2,
  156,
  177,
  63,
  1,
  0,
  0,
  0,
  0,
  4,
  3,
  0,
  0,
  6,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  5,
  8
);

export function walletMessage(plan: GmsolTransactionPlan, change: (ix: Instruction[]) => Instruction[]) {
  const { message } = decodeGmsolTransaction(plan.groups[0][0], plan);
  const assertion: Instruction = {
    programAddress: lighthouse,
    accounts: [{ address: address(owner), role: 3 }],
    data: accountAssertion,
  };
  return compile(plan, change([assertion, ...message.instructions, { ...assertion, data: tokenAssertion }]));
}

export const computeUnitLimit = (units: number) => Uint8Array.of(2, ...new Uint8Array(Uint32Array.of(units).buffer));
export const computeUnitPrice = (price: bigint) => Uint8Array.of(3, ...new Uint8Array(BigUint64Array.of(price).buffer));

// Another wallet's observed change: +60,000 units, its own price and three appended assertions with Borsh LogLevel 5.
export function raiseComputeBudget(ix: Instruction[], isProtected = true): Instruction[] {
  const [limit, price, ...rest] = ix;
  const units = new DataView(copySolanaBytes(limit.data!).buffer).getUint32(1, true);
  const zero = new Uint8Array(8);
  const accountData = Uint8Array.of(6, 5, 3, 0, 0, 225, 245, 5, 0, 0, 0, 0, 4, 3, 0, 0, 1, ...zero, 0);
  const ownerBytes = copySolanaBytes(getAddressEncoder().encode(address(owner)));
  const tokenData = Uint8Array.of(
    ...[10, 5, 6, 8, 2, ...zero, 4, 3, 0, 0, 6, ...zero, 0],
    ...[1, ...ownerBytes, 0, 7, 0, 0]
  );
  const assertion = { programAddress: lighthouse, accounts: [{ address: address(owner), role: 3 }], data: accountData };
  const tokenAccounts = rest.flatMap(({ accounts }) => accounts ?? []).filter(({ role }) => role === 1);
  return [
    { ...limit, data: computeUnitLimit(units + 60_000) },
    { ...price, data: computeUnitPrice(88_651n) },
    ...rest,
    ...(isProtected
      ? [
          assertion,
          ...tokenAccounts.slice(0, 2).map((account) => ({ ...assertion, accounts: [account], data: tokenData })),
        ]
      : []),
  ];
}

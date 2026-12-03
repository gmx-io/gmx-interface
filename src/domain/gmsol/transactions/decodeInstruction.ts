import type { DecreasePositionSwapType } from "@gmsol-labs/gmsol-sdk";
import type { Instruction } from "@solana/kit";

import { GMSOL_STORE_PROGRAM_ID } from "config/gmsol/program";
import { copySolanaBytes } from "lib/solana/bytes";
import { SolanaInstructionReader } from "lib/solana/instructionReader";

import orderAbi from "./orderAbi.json";
import type { GmsolPositionOrderKind } from "./types";

export type GmsolInstructionName = keyof typeof orderAbi;

// Borsh variant indexes of the pinned store's OrderKind and DecreasePositionSwapType enums.
export const GMSOL_POSITION_ORDER_KIND_IDS: Record<GmsolPositionOrderKind, bigint> = {
  MarketIncrease: 3n,
  MarketDecrease: 4n,
  LimitIncrease: 6n,
  LimitDecrease: 7n,
  StopLossDecrease: 8n,
};
export const GMSOL_DECREASE_SWAP_TYPE_IDS: Record<DecreasePositionSwapType, bigint> = {
  NoSwap: 0n,
  PnlTokenToCollateralToken: 1n,
  CollateralToPnlToken: 2n,
};
export const GMSOL_CREATE_ORDER_NONCE_BYTES = 32;

export function readCreateOrderParams(
  reader: SolanaInstructionReader,
  onMinOutput?: (value: bigint | undefined, start: number, end: number) => void
) {
  const readMinOutput = () => {
    const start = reader.offset;
    const value = reader.option(() => reader.uint(16));
    onMinOutput?.(value, start, reader.offset);
    return value;
  };
  return {
    kind: reader.uint(1),
    decreaseSwapType: reader.option(() => reader.uint(1)),
    executionLamports: reader.uint(8),
    swapPathLength: reader.uint(1),
    amount: reader.uint(8),
    size: reader.uint(16),
    isLong: reader.boolean(),
    isCollateralLong: reader.boolean(),
    minOutput: readMinOutput(),
    triggerPrice: reader.option(() => reader.uint(16)),
    acceptablePrice: reader.option(() => reader.uint(16)),
    unwrapNative: reader.boolean(),
    validFromTs: reader.option(() => reader.uint(8)),
  };
}

export function decodeGmsolInstruction<
  A extends Record<string, { discriminator: readonly number[]; accounts: readonly string[] }>,
>(data: Uint8Array, accounts: readonly string[], abi: A) {
  const reader = new SolanaInstructionReader(data);
  const discriminator = reader.read(8);
  const name = (Object.keys(abi) as (keyof A & string)[]).find((key) =>
    abi[key].discriminator.every((byte, index) => byte === discriminator[index])
  );
  if (!name) throw new Error("Unexpected gmsol instruction");
  const names: readonly string[] = abi[name].accounts;
  // Each reviewed ABI table has fixed accounts; callbacks and swap paths require an explicit extension.
  if (accounts.length !== names.length) throw new Error("Unexpected instruction account count");
  const accountMap = Object.fromEntries(names.map((key, index) => [key, accounts[index]]));
  return { name, reader, accounts: accountMap };
}

export function decodeGmsolStoreInstruction(ix: Instruction) {
  if (ix.programAddress !== GMSOL_STORE_PROGRAM_ID) return undefined;
  return decodeGmsolInstruction(
    ix.data ? copySolanaBytes(ix.data) : new Uint8Array(),
    (ix.accounts ?? []).map((account) => account.address),
    orderAbi
  );
}

/** Normalize the zero bound for direct position orders without changing any other instruction bytes. */
export function compactCreateOrderData(data: Uint8Array, accounts: readonly string[]) {
  const decoded = decodeGmsolInstruction(data, accounts, orderAbi);
  if (decoded.name !== "create_order_v2") return data;
  decoded.reader.read(GMSOL_CREATE_ORDER_NONCE_BYTES); // Nonce precedes the order parameters.
  let range: { start: number; end: number } | undefined;
  const params = readCreateOrderParams(decoded.reader, (value, start, end) => {
    if (value === 0n) range = { start, end };
  });
  // Pinned store init_increase/init_decrease normalize None to zero; swap orders are excluded.
  if (!range || !Object.values(GMSOL_POSITION_ORDER_KIND_IDS).includes(params.kind)) return data;
  return Uint8Array.from([...data.slice(0, range.start), 0, ...data.slice(range.end)]);
}

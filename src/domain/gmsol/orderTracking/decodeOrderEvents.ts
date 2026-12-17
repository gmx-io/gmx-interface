import type { CreateOrderKind } from "@gmsol-labs/gmsol-sdk";
import { getAddressDecoder, getBase58Encoder } from "@solana/kit";

import { GMSOL_STORE_PROGRAM_ID } from "config/gmsol/program";
import { U64_MAX } from "sdk/utils/gmsol";

import layout from "./orderEventLayout.json";

type FieldType = string | { option: FieldType } | { array: [FieldType, number] } | { defined: { name: string } };
type TypeLayout = { kind: string; fields?: { name: string; type: FieldType }[]; variants?: { name: string }[] };
type OrderEventValue =
  | string
  | number
  | bigint
  | boolean
  | null
  | OrderEventValue[]
  | { [key: string]: OrderEventValue };

export enum OrderEventName {
  OrderCreated = "OrderCreated",
  OrderUpdated = "OrderUpdated",
  OrderRemoved = "OrderRemoved",
  TradeEvent = "TradeEvent",
}

export type OrderKind = "Liquidation" | "AutoDeleveraging" | CreateOrderKind;

type OrderUpdatedFields = {
  is_create: boolean;
  id: bigint;
  slot: bigint;
  market_token: string;
  owner: string;
  params: {
    kind: OrderKind;
    position: string | null;
  };
};

type OrderRemovedFields = {
  id: bigint;
  slot: bigint;
  kind: OrderKind;
  market_token: string;
  owner: string;
  state: "Pending" | "Completed" | "Cancelled";
  reason: string;
};

type TradeEventFields = {
  trade_id: bigint;
  market_token: string;
  user: string;
  position: string;
  slot: bigint;
  execution_price: bigint;
  price_impact_value: bigint;
};

type OrderEvent<Name extends OrderEventName, Fields> = {
  name: Name;
  outerIndex: number;
  innerIndex: number;
  fields: { store: string; order: string } & Fields;
};

export type DecodedOrderEvent =
  | OrderEvent<OrderEventName.OrderCreated, { position: string | null }>
  | OrderEvent<OrderEventName.OrderUpdated, OrderUpdatedFields>
  | OrderEvent<OrderEventName.OrderRemoved, OrderRemovedFields>
  | OrderEvent<OrderEventName.TradeEvent, TradeEventFields>;
export type OrderEventsResult = {
  network: "solana-mainnet";
  signature: string;
  slot: bigint;
} & (
  | { status: "decoded"; events: DecodedOrderEvent[]; otherEventDiscriminators: string[] }
  | { status: "transaction-failed"; events: [] }
  | { status: "unavailable" | "invalid"; events: []; reason: string }
);

const types = layout.types as Record<string, TypeLayout>;
const base58Encoder = getBase58Encoder();
const addressDecoder = getAddressDecoder();
// Bounds local decode work; this is not a protocol-level string length limit.
const MAX_BASE58_INSTRUCTION_LENGTH = 90_000;
const SIGNATURE_BYTES = 64;
const MAX_BASE58_SIGNATURE_LENGTH = 88;
const PUBLIC_KEY_BYTES = 32;
const MIN_BASE58_PUBLIC_KEY_LENGTH = 32;
const MAX_BASE58_PUBLIC_KEY_LENGTH = 44;
// An event instruction's data is the event tag, the event's discriminator, then its fields.
const EVENT_TAG_BYTES = 8;
const EVENT_DISCRIMINATOR_BYTES = 8;
const EVENT_HEADER_BYTES = EVENT_TAG_BYTES + EVENT_DISCRIMINATOR_BYTES;
const getHexDigits = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

function requireValue(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new Error(reason);
}
function parseRecord(value: unknown): Record<string, unknown> {
  requireValue(value !== null && typeof value === "object" && !Array.isArray(value), "Missing object");
  return value as Record<string, unknown>;
}
function parseList(value: unknown): unknown[] {
  requireValue(Array.isArray(value), "Missing array");
  return value;
}
function parseUint(value: unknown): bigint {
  if (typeof value === "number" && Number.isSafeInteger(value)) value = BigInt(value);
  requireValue(typeof value === "bigint" && value >= 0n && value <= U64_MAX, "Invalid unsigned integer");
  return value;
}
function parseIndex(value: unknown, length: number): number {
  const parsed = parseUint(value);
  requireValue(parsed < BigInt(length), "Account or instruction index out of bounds");
  return Number(parsed);
}
function parsePublicKey(value: unknown): string {
  requireValue(
    typeof value === "string" &&
      value.length >= MIN_BASE58_PUBLIC_KEY_LENGTH &&
      value.length <= MAX_BASE58_PUBLIC_KEY_LENGTH,
    "Invalid public key"
  );
  requireValue(base58Encoder.encode(value).length === PUBLIC_KEY_BYTES, "Invalid public key");
  return value;
}

/** Only the pinned event layouts are accepted; no RPC, state mutation or lifecycle inference. */
function decodeFields(name: string, data: Uint8Array): OrderEventValue {
  let offset = 0;
  function take(length: number): Uint8Array {
    requireValue(Number.isSafeInteger(length) && length >= 0 && offset + length <= data.length, "Truncated event");
    const bytes = data.subarray(offset, offset + length);
    offset += length;
    return bytes;
  }
  function decode(type: FieldType): OrderEventValue {
    if (typeof type === "string") {
      if (type === "pubkey") return addressDecoder.decode(take(PUBLIC_KEY_BYTES));
      if (type === "bool") {
        const tag = take(1)[0];
        requireValue(tag <= 1, "Invalid boolean tag");
        return tag === 1;
      }
      if (type === "string") {
        const bytes = take(4);
        const length = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true);
        return new TextDecoder("utf-8", { fatal: true }).decode(take(length));
      }
      requireValue(["u8", "u64", "i64", "u128", "i128"].includes(type), "Unsupported event primitive");
      const bytes = take(Number(type.slice(1)) / 8);
      if (type === "u8") return bytes[0];
      let value = 0n;
      for (let i = bytes.length - 1; i >= 0; i--) value = (value << 8n) | BigInt(bytes[i]);
      return type[0] === "i" && bytes[bytes.length - 1] >= 128 ? value - (1n << BigInt(bytes.length * 8)) : value;
    }
    if ("option" in type) {
      const tag = take(1)[0];
      requireValue(tag <= 1, "Invalid option tag");
      return tag === 0 ? null : decode(type.option);
    }
    if ("array" in type) return Array.from({ length: type.array[1] }, () => decode(type.array[0]));
    const definition = types[type.defined.name];
    requireValue(definition, "Unknown event type");
    if (definition.kind === "enum") {
      const variant = definition.variants?.[take(1)[0]];
      requireValue(variant, "Unknown event enum");
      return variant.name;
    }
    requireValue(definition.kind === "struct" && definition.fields, "Unsupported event layout");
    return Object.fromEntries(definition.fields.map((field) => [field.name, decode(field.type)]));
  }
  const result = decode({ defined: { name } });
  requireValue(offset === data.length, "Trailing event data");
  return result;
}

export function decodeOrderEvents(input: {
  network: "solana-mainnet";
  signature: string;
  slot: bigint;
  receipt: unknown;
}): OrderEventsResult {
  const scope = { network: input.network, signature: input.signature, slot: input.slot };
  try {
    requireValue(input.network === "solana-mainnet", "Unsupported event network");
    requireValue(
      typeof input.signature === "string" &&
        input.signature.length <= MAX_BASE58_SIGNATURE_LENGTH &&
        base58Encoder.encode(input.signature).length === SIGNATURE_BYTES,
      "Invalid signature"
    );
    requireValue(parseUint(input.slot) > 0n, "Invalid slot");
    const receipt = parseRecord(input.receipt);
    requireValue(
      receipt.version === "legacy" ||
        receipt.version === 0 ||
        receipt.version === 0n ||
        receipt.version === 1 ||
        receipt.version === 1n,
      "Unsupported transaction version"
    );
    requireValue(parseUint(receipt.slot) === input.slot, "Receipt slot mismatch");
    const transaction = parseRecord(receipt.transaction);
    requireValue(parseList(transaction.signatures)[0] === input.signature, "Receipt signature mismatch");
    if (receipt.meta === null || receipt.meta === undefined)
      return { ...scope, status: "unavailable", events: [], reason: "Missing metadata" };
    const meta = parseRecord(receipt.meta);
    if (!("err" in meta)) return { ...scope, status: "unavailable", events: [], reason: "Missing execution result" };
    if (meta.err !== null) {
      requireValue(
        (typeof meta.err === "string" && meta.err.length > 0) ||
          (typeof meta.err === "object" && !Array.isArray(meta.err) && Object.keys(meta.err).length > 0),
        "Invalid execution result"
      );
      return { ...scope, status: "transaction-failed", events: [] };
    }
    if (meta.innerInstructions === null || meta.innerInstructions === undefined)
      return { ...scope, status: "unavailable", events: [], reason: "Missing inner instructions" };
    const message = parseRecord(transaction.message);
    const staticKeys = parseList(message.accountKeys).map(parsePublicKey);
    let loaded: string[] = [];
    if (receipt.version !== "legacy" || (meta.loadedAddresses !== undefined && meta.loadedAddresses !== null)) {
      if (meta.loadedAddresses === null || meta.loadedAddresses === undefined)
        return { ...scope, status: "unavailable", events: [], reason: "Missing loaded addresses" };
      const addresses = parseRecord(meta.loadedAddresses);
      loaded = [...parseList(addresses.writable), ...parseList(addresses.readonly)].map(parsePublicKey);
    }
    const accounts = [...staticKeys, ...loaded];
    const outerInstructions = parseList(message.instructions);
    const seen = new Set<number>();
    const events: DecodedOrderEvent[] = [];
    const otherEventDiscriminators: string[] = [];
    for (const rawGroup of parseList(meta.innerInstructions)) {
      const group = parseRecord(rawGroup);
      const outerIndex = parseIndex(group.index, outerInstructions.length);
      requireValue(!seen.has(outerIndex), "Duplicate inner instruction group");
      seen.add(outerIndex);
      for (const [innerIndex, rawInstruction] of parseList(group.instructions).entries()) {
        const instruction = parseRecord(rawInstruction);
        const program = accounts[parseIndex(instruction.programIdIndex, accounts.length)];
        const ixAccounts = parseList(instruction.accounts).map((i) => accounts[parseIndex(i, accounts.length)]);
        if (program !== GMSOL_STORE_PROGRAM_ID) continue;
        requireValue(
          typeof instruction.data === "string" && instruction.data.length <= MAX_BASE58_INSTRUCTION_LENGTH,
          "Invalid event instruction data"
        );
        const data = base58Encoder.encode(instruction.data);
        const isAuthority = ixAccounts.length === 1 && ixAccounts[0] === layout.envelope.eventAuthority;
        const isEvent = getHexDigits(data.subarray(0, EVENT_TAG_BYTES)) === layout.envelope.tagHex;
        if (!isEvent && !isAuthority) continue;
        requireValue(isEvent && isAuthority && data.length >= EVENT_HEADER_BYTES, "Invalid event envelope");
        const discriminator = getHexDigits(data.subarray(EVENT_TAG_BYTES, EVENT_HEADER_BYTES));
        const definition = layout.events.find((event) => event.discriminatorHex === discriminator);
        if (!definition) {
          otherEventDiscriminators.push(discriminator);
          continue;
        }
        // The discriminator selects the pinned layout that validates this event's fields.
        const event = {
          name: definition.name,
          outerIndex,
          innerIndex,
          fields: decodeFields(definition.name, data.subarray(EVENT_HEADER_BYTES)),
        } as DecodedOrderEvent;
        if ("slot" in event.fields) requireValue(event.fields.slot === input.slot, "Event slot mismatch");
        events.push(event);
      }
    }
    return { ...scope, status: "decoded", events, otherEventDiscriminators };
  } catch (error) {
    return {
      ...scope,
      status: "invalid",
      events: [],
      reason: error instanceof Error ? error.message : "Invalid event receipt",
    };
  }
}

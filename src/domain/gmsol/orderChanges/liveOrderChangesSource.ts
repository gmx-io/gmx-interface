import { address, getAddressDecoder } from "@solana/kit";

import { GMSOL_STORE_ADDRESS, GMSOL_STORE_PROGRAM_ID } from "config/gmsol/program";
import { metrics } from "lib/metrics";
import { SOLANA_RPC_TIMEOUT_MS } from "lib/solana/constants";
import { getSolanaRpc } from "lib/solana/rpc";
import { PendingOrderChangeKind, type PendingOrderChangesData } from "sdk/utils/orderChanges/types";
import type { OrderInfo } from "sdk/utils/orders/types";

import { GmsolPendingChange, parseGmsolPendingChange, type GmsolRawPendingChange } from "./gmsolOrderChangeState";
import type { GmsolOrderChangeSettings, GmsolOrderChangesSource } from "./types";
import { getGmsolMarketAddress, getGmsolPda } from "../transactions/addresses";

// raw offsets, discriminator included, as laid out by gmsol-labs/gmx-solana 54beec27 (PROT-341)
const STORE = {
  discriminator: "8230f7f4b6bf1e1a",
  size: 10232,
  requestExpiration: 5016,
  oracleMaxAge: 5024,
  requestChangeDelay: 5072,
} as const;
const ORDER = { discriminator: "86addfb94d561c33", size: 2472, id: 16 } as const;
const ORDER_UPDATE = {
  discriminator: "30e44d092bd7e598",
  size: 296,
  flags: 9,
  order: 80,
  owner: 112,
  orderId: 144,
  effectiveAt: 176,
  sizeDeltaValue: 184,
  triggerPrice: 216,
} as const;
// OrderUpdateFlag bits
const SIZE_DELTA_VALUE_FLAG = 1;
const TRIGGER_PRICE_FLAG = 1 << 2;

type RpcAccount = { owner: string; data: readonly [string, "base64"] } | null;

const addressDecoder = getAddressDecoder();

function toBytes(account: RpcAccount) {
  return account?.owner === GMSOL_STORE_PROGRAM_ID
    ? Uint8Array.from(atob(account.data[0]), (char) => char.charCodeAt(0))
    : undefined;
}

function hasLayout(data: Uint8Array | undefined, layout: { discriminator: string; size: number }): data is Uint8Array {
  return (
    data?.length === layout.size &&
    Array.from(data.subarray(0, 8), (byte) => byte.toString(16).padStart(2, "0")).join("") === layout.discriminator
  );
}

function readU64(data: Uint8Array, offset: number) {
  return new DataView(data.buffer, data.byteOffset).getBigUint64(offset, true);
}

function readU128(data: Uint8Array, offset: number) {
  return (readU64(data, offset + 8) << 64n) | readU64(data, offset);
}

function readAddress(data: Uint8Array, offset: number) {
  return addressDecoder.decode(data.subarray(offset, offset + 32));
}

export function decodeGmsolOrderChangeSettings(data: Uint8Array | undefined): GmsolOrderChangeSettings {
  if (!hasLayout(data, STORE)) {
    throw new Error("Unexpected gmsol store account");
  }

  return {
    requestChangeDelay: readU64(data, STORE.requestChangeDelay),
    oracleMaxAge: readU64(data, STORE.oracleMaxAge),
    requestExpiration: readU64(data, STORE.requestExpiration),
  };
}

/** The requested values of an OrderUpdate that belongs to this order, its owner and its pending update */
export function decodeGmsolOrderUpdate(
  data: Uint8Array | undefined,
  expected: { order: string; owner: string; orderId: bigint; effectiveAt: bigint }
): GmsolRawPendingChange["update"] {
  if (
    !hasLayout(data, ORDER_UPDATE) ||
    readAddress(data, ORDER_UPDATE.order) !== expected.order ||
    readAddress(data, ORDER_UPDATE.owner) !== expected.owner ||
    readU64(data, ORDER_UPDATE.orderId) !== expected.orderId ||
    readU64(data, ORDER_UPDATE.effectiveAt) !== expected.effectiveAt
  ) {
    return undefined;
  }

  const flags = data[ORDER_UPDATE.flags];

  return {
    sizeDeltaValue: flags & SIZE_DELTA_VALUE_FLAG ? readU128(data, ORDER_UPDATE.sizeDeltaValue) : undefined,
    triggerPrice: flags & TRIGGER_PRICE_FLAG ? readU128(data, ORDER_UPDATE.triggerPrice) : undefined,
  };
}

async function getMultipleAccounts(addresses: string[]): Promise<RpcAccount[]> {
  const { value } = await getSolanaRpc()
    .getMultipleAccounts(
      addresses.map((key) => address(key)),
      { encoding: "base64", commitment: "confirmed" }
    )
    .send({ abortSignal: AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS) });

  return value;
}

const reportedUnknownChanges = new Set<string>();

// pending changes are read every few seconds: one report per order and value
function reportUnknownPendingChange(orderKey: string, pendingChange: number, effectiveAt: bigint | undefined) {
  const id = `${orderKey}:${pendingChange}:${effectiveAt}`;

  if (!reportedUnknownChanges.has(id)) {
    reportedUnknownChanges.add(id);
    const message =
      effectiveAt === undefined
        ? `gmsol pending_change ${pendingChange} without pending_effective_at`
        : `Unknown gmsol pending_change ${pendingChange}`;
    metrics.pushError(new Error(message), "solana.orderChanges", { orderKey });
  }
}

type PendingUpdate = { order: OrderInfo; effectiveAt: bigint };

// the OrderUpdate address takes the order's id at the request, which only the order account holds
async function readOrderUpdates(owner: string, pendingUpdates: PendingUpdate[]) {
  const updates: Record<string, GmsolRawPendingChange["update"]> = {};

  if (!pendingUpdates.length) {
    return updates;
  }

  const orderAccounts = await getMultipleAccounts(pendingUpdates.map(({ order }) => order.key));
  const lookups = await Promise.all(
    pendingUpdates.map(async ({ order, effectiveAt }, index) => {
      const data = toBytes(orderAccounts[index]);
      if (!hasLayout(data, ORDER)) return [];

      const orderId = readU64(data, ORDER.id);
      const orderIdBytes = new Uint8Array(8);
      new DataView(orderIdBytes.buffer).setBigUint64(0, orderId, true);
      const updateAddress = await getGmsolPda(
        "order_update",
        [order.key, await getGmsolMarketAddress(order.marketAddress)],
        [orderIdBytes]
      );

      return [{ order, orderId, effectiveAt, updateAddress }];
    })
  );
  const found = lookups.flat();
  if (!found.length) {
    return updates;
  }

  const updateAccounts = await getMultipleAccounts(found.map(({ updateAddress }) => updateAddress));

  found.forEach(({ order, orderId, effectiveAt }, index) => {
    updates[order.key] = decodeGmsolOrderUpdate(toBytes(updateAccounts[index]), {
      order: order.key,
      owner,
      orderId,
      effectiveAt,
    });
  });

  return updates;
}

/** pending_change and pending_effective_at from gmx-api, the requested values and the store amounts over RPC */
export const GMSOL_LIVE_ORDER_CHANGES_SOURCE: GmsolOrderChangesSource = {
  id: "live",
  fetchSettings: async () => {
    const [store] = await getMultipleAccounts([GMSOL_STORE_ADDRESS]);

    return decodeGmsolOrderChangeSettings(toBytes(store));
  },
  fetchPendingChanges: async ({ owner, orders }) => {
    // an API without the fields serves no pending change
    const pending = orders.flatMap((order) => {
      const { pendingChange, pendingEffectiveAt } = order.solana ?? {};
      return pendingChange ? [{ order, pendingChange, effectiveAt: pendingEffectiveAt }] : [];
    });

    let updates: Record<string, GmsolRawPendingChange["update"]> = {};
    try {
      updates = await readOrderUpdates(
        owner,
        pending.flatMap(({ order, pendingChange, effectiveAt }) =>
          pendingChange === GmsolPendingChange.Update && effectiveAt !== undefined ? [{ order, effectiveAt }] : []
        )
      );
    } catch {
      // the pending update still blocks a new change; without its values the text names only the effective time
    }

    const data: PendingOrderChangesData = {};
    for (const { order, pendingChange, effectiveAt } of pending) {
      const change = parseGmsolPendingChange(order, {
        pendingChange,
        pendingEffectiveAt: effectiveAt,
        update: updates[order.key],
      });

      if (change?.kind === PendingOrderChangeKind.Unknown) {
        reportUnknownPendingChange(order.key, pendingChange, effectiveAt);
      }

      if (change) {
        data[order.key] = change;
      }
    }

    return data;
  },
};

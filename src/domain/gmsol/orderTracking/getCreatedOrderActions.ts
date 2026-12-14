import { GMSOL_STORE_ADDRESS, GMSOL_STORE_PROGRAM_ID } from "config/gmsol/program";

import { decodeOrderEvents, OrderEventName } from "./decodeOrderEvents";
import type { TrackedOrder } from "./reduceOrderLifecycle";

/** Correlates confirmed creation events with addresses from the validated transaction plan. */
export function getCreatedOrderActions({
  signature,
  slot,
  receipt,
  owner,
  orderAddresses,
}: {
  signature: string;
  slot: bigint;
  receipt: unknown;
  owner: string;
  orderAddresses: readonly string[];
}) {
  const decoded = decodeOrderEvents({ network: "solana-mainnet", signature, slot, receipt });
  if (decoded.status !== "decoded") throw new Error("Order creation evidence is unavailable");
  const expected = new Set(orderAddresses);
  if (expected.size === 0 || expected.size !== orderAddresses.length)
    throw new Error("Invalid expected order addresses");
  const orders: TrackedOrder[] = [];
  for (const event of decoded.events) {
    const { name, fields } = event;
    if (name !== OrderEventName.OrderUpdated || fields.is_create !== true || !expected.has(fields.order)) continue;
    const params = fields.params;
    if (
      fields.store !== GMSOL_STORE_ADDRESS ||
      fields.owner !== owner ||
      typeof fields.id !== "bigint" ||
      typeof fields.order !== "string" ||
      typeof fields.market_token !== "string" ||
      typeof params.kind !== "string" ||
      (params.position !== null && typeof params.position !== "string") ||
      orders.some((order) => order.orderAddress === fields.order)
    ) {
      throw new Error("Order creation evidence does not match the transaction");
    }
    orders.push({
      network: "solana-mainnet",
      program: GMSOL_STORE_PROGRAM_ID,
      store: GMSOL_STORE_ADDRESS,
      orderAddress: fields.order,
      actionId: fields.id,
      owner,
      marketToken: fields.market_token,
      positionAddress: params.position ?? undefined,
      kind: params.kind,
      creationSignature: signature,
    });
  }
  if (orders.length !== expected.size) throw new Error("Order creation events are incomplete");
  return { orders, evidence: decoded };
}

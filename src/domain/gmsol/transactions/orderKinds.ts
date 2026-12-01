import { OrderType } from "sdk/utils/orders/types";

import type { GmsolPositionOrderKind } from "./types";

// UI order types are not the Borsh ordinals in decodeInstruction.ts.
export const GMSOL_ORDER_TYPES: Readonly<Record<GmsolPositionOrderKind, OrderType>> = {
  MarketIncrease: OrderType.MarketIncrease,
  LimitIncrease: OrderType.LimitIncrease,
  MarketDecrease: OrderType.MarketDecrease,
  LimitDecrease: OrderType.LimitDecrease,
  StopLossDecrease: OrderType.StopLossDecrease,
};

const kinds = Object.keys(GMSOL_ORDER_TYPES) as GmsolPositionOrderKind[];
const kindByOrderType = new Map(kinds.map((kind) => [GMSOL_ORDER_TYPES[kind], kind] as const));

export function getGmsolPositionOrderKind(orderType: OrderType) {
  return kindByOrderType.get(orderType);
}

export function isGmsolIncreaseKind(kind: string) {
  return kind === "MarketIncrease" || kind === "LimitIncrease";
}

export function isGmsolMarketKind(kind: string) {
  return kind === "MarketIncrease" || kind === "MarketDecrease";
}

export function isGmsolTriggerKind(kind: string) {
  return kind === "LimitDecrease" || kind === "StopLossDecrease";
}

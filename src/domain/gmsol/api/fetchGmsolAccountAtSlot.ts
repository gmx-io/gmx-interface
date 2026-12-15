import type { GmxApiSdk } from "sdk/clients/v2";
import type { ApiOrderInfo } from "sdk/utils/orders/types";
import type { ApiPositionInfo } from "sdk/utils/positions/types";

export type GmsolSlotted<T> = { data: T; slot: number | undefined };

async function readGmsolAccount<T>(
  read: (onResponse: (metadata: { slot: number | undefined }) => void) => Promise<T>
): Promise<GmsolSlotted<T>> {
  let slot: number | undefined;
  const data = await read((metadata) => {
    slot = metadata.slot;
  });
  return { data, slot };
}

export function fetchGmsolPositions(
  sdk: GmxApiSdk,
  owner: string,
  minContextSlot: number | undefined
): Promise<GmsolSlotted<ApiPositionInfo[]>> {
  return readGmsolAccount((onResponse) => sdk.fetchPositionsInfo({ address: owner, minContextSlot, onResponse }));
}

export function fetchGmsolOrders(
  sdk: GmxApiSdk,
  owner: string,
  minContextSlot: number | undefined
): Promise<GmsolSlotted<ApiOrderInfo[]>> {
  return readGmsolAccount((onResponse) => sdk.fetchOrders({ address: owner, minContextSlot, onResponse }));
}

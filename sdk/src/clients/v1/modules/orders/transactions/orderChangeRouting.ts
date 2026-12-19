import type { GmxSdk } from "clients/v1";
import { tryGetContract, getContract } from "configs/contracts";
import { ORDER_CHANGE_DELAY_KEY, orderTypeKey } from "configs/dataStore";
import { getIsDelayedOrderChange } from "utils/orderChanges/utils";
import type { OrderType } from "utils/orders/types";

/**
 * The orders whose cancels and edits go to OrderChangeRouter: while the order change delay is on, ExchangeRouter
 * rejects them. Read from the chain, so a caller needs only the order keys
 */
export async function getDelayedOrderKeys(sdk: GmxSdk, orderKeys: string[]): Promise<Set<string>> {
  if (orderKeys.length === 0 || tryGetContract(sdk.chainId, "OrderChangeRouter") === undefined) {
    return new Set();
  }

  const calls: Record<string, { methodName: string; params: unknown[] }> = {
    delay: { methodName: "getUint", params: [ORDER_CHANGE_DELAY_KEY] },
  };

  orderKeys.forEach((orderKey, index) => {
    calls[`orderType${index}`] = { methodName: "getUint", params: [orderTypeKey(orderKey)] };
  });

  const res = await sdk.executeMulticall({
    dataStore: { contractAddress: getContract(sdk.chainId, "DataStore"), abiId: "DataStore", calls },
  });
  const values = res.data.dataStore;
  const isOrderChangeEnabled = BigInt(values.delay.returnValues[0]) > 0n;

  return new Set(
    orderKeys.filter((_, index) =>
      getIsDelayedOrderChange({
        isOrderChangeEnabled,
        orderType: Number(values[`orderType${index}`].returnValues[0]) as OrderType,
      })
    )
  );
}

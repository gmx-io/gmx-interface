import type { GmxSdk } from "clients/v1";
import { tryGetContract, getContract } from "configs/contracts";
import { ORDER_CHANGE_DELAY_KEY, orderTypeKey } from "configs/dataStore";
import { NATIVE_TOKEN_ADDRESS } from "configs/tokens";
import { getExecutionFee } from "utils/fees/executionFee";
import { getIsDelayedOrderChange, ORDER_CHANGE_APPLY_GAS_LIMIT } from "utils/orderChanges/utils";
import type { OrderType } from "utils/orders/types";
import type { TokensData } from "utils/tokens/types";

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

/**
 * The keeper takes the cost of applying a delayed edit from the order's execution fee, so the edit request tops the
 * fee up by it, as the app does
 */
export async function getOrderChangeApplyFee(sdk: GmxSdk, knownTokensData?: TokensData): Promise<bigint> {
  const [gasLimits, gasPrice, tokensData] = await Promise.all([
    sdk.utils.getGasLimits(),
    sdk.utils.getGasPrice(),
    knownTokensData?.[NATIVE_TOKEN_ADDRESS] ? knownTokensData : sdk.tokens.getTokensData().then((r) => r.tokensData),
  ]);
  const fee =
    tokensData && gasPrice !== undefined
      ? getExecutionFee(sdk.chainId, gasLimits, tokensData, ORDER_CHANGE_APPLY_GAS_LIMIT, gasPrice, 0n)
      : undefined;

  if (!fee) {
    throw new Error("Order change apply fee is unavailable");
  }

  return fee.feeTokenAmount;
}

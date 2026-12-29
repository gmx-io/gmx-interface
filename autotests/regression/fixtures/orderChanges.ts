import { decodeFunctionData, encodeFunctionResult, type Hex } from "viem";

import DataStore from "../../../sdk/src/abis/DataStore";
import { ORDER_CHANGE_DELAY_KEY } from "../../../sdk/src/configs/dataStore";

// While the delay is on, edits and cancels of limit and trigger orders go to OrderChangeRouter. The live value is a
// contract setting that can change any day, so tests that send such requests pin it.
export function readOrderChangeDelay(_target: string, data: Hex): Hex | undefined {
  try {
    const call = decodeFunctionData({ abi: DataStore, data });
    if (call.functionName !== "getUint" || call.args[0] !== ORDER_CHANGE_DELAY_KEY) return;
    return encodeFunctionResult({ abi: DataStore, functionName: "getUint", result: 5n });
  } catch {
    return;
  }
}

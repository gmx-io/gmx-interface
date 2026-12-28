import { decodeFunctionData, encodeErrorResult, getAddress, toHex } from "viem";

import { getAbi } from "../../../sdk/src/abis/getAbi";
import type { ContractsChainId } from "../../../sdk/src/configs/chains";
import { getContract } from "../../../sdk/src/configs/contracts";

export type RpcRequest = { id: number | string; method: string; params?: unknown[] };

export function unsignedTransactionReview(chainId: ContractsChainId, account: string) {
  const calls: { method: string; to: string }[] = [];
  const exchangeRouter = getAddress(getContract(chainId, "ExchangeRouter"));
  const orderChangeRouter = getAddress(getContract(chainId, "OrderChangeRouter"));
  const glvRouter = getAddress(getContract(chainId, "GlvRouter"));
  const routerAbi = (to: string) =>
    to === glvRouter ? getAbi(chainId, "GlvRouter") : getAbi(chainId, "ExchangeRouter");
  return {
    calls,
    respond(request: RpcRequest) {
      const tx = request.params?.[0] as { from?: string; to?: string; data?: string } | undefined;
      if (!tx?.from || !tx.to || !tx.data || getAddress(tx.from) !== account) return;
      const to = getAddress(tx.to);
      if (to === getAddress(getContract(chainId, "RewardRouterV3")) && request.method === "eth_estimateGas") {
        const call = decodeFunctionData({ abi: getAbi(chainId, "RewardRouterV3"), data: tx.data });
        if (!["stakeGmx", "handleRewards"].includes(call.functionName)) return;
        calls.push({ method: request.method, to });
        return { jsonrpc: "2.0", id: request.id, result: toHex(3_000_000n) };
      }
      if (
        chainId === 42161 &&
        to === getAddress(getContract(42161, "MultichainTransferRouter")) &&
        request.method === "eth_estimateGas"
      ) {
        calls.push({ method: request.method, to });
        return { jsonrpc: "2.0", id: request.id, result: toHex(3_000_000n) };
      }
      if (![exchangeRouter, orderChangeRouter, glvRouter].includes(to)) return;
      const root = decodeFunctionData({ abi: routerAbi(to), data: tx.data });
      if (root.functionName !== "multicall") return;
      if (request.method === "eth_estimateGas") {
        calls.push({ method: request.method, to });
        return { jsonrpc: "2.0", id: request.id, result: toHex(3_000_000n) };
      }
      if (request.method !== "eth_call") return;
      const methods = root.args[0].map((data) => decodeFunctionData({ abi: routerAbi(to), data }).functionName);
      const simulation =
        to === exchangeRouter
          ? methods.includes("makeExternalCalls")
          : methods.some((method) => method.startsWith("simulateExecuteLatest"));
      if (!simulation) return;
      calls.push({ method: request.method, to });
      return {
        jsonrpc: "2.0",
        id: request.id,
        error: {
          code: 3,
          message: "execution reverted",
          data: encodeErrorResult({ abi: getAbi(chainId, "CustomErrors"), errorName: "EndOfOracleSimulation" }),
        },
      };
    },
  };
}

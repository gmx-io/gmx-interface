import { withRetry } from "viem";

import { getContract } from "config/contracts";
import { metrics } from "lib/metrics";
import { sleep } from "lib/sleep";
import { getPublicClientWithRpc } from "lib/wallets/walletConfig";
import { abis } from "sdk/abis";
import type { ContractsChainId } from "sdk/configs/chains";
import { withdrawalSwapFeatureDisabledKey } from "sdk/configs/dataStore";

import { getIsPoolWithdrawalSwapEnabled } from "./useDisabledFeatures";

export class WithdrawalSwapDisabledError extends Error {
  constructor() {
    super("Withdrawal swaps are switched off");
    this.name = "WithdrawalSwapDisabledError";
  }
}

// The RPC client drops a hanging RPC after 10 s, so this leaves time for the next one to answer
const SWITCHES_READ_TIMEOUT_MS = 12_000;

/**
 * The page reads the switches once a minute. A source chain or GMX Account sale isn't simulated with its execution
 * like a wallet sale, so the switches are read again before the signature, and a failed read refuses the sale.
 */
export async function assertWithdrawalSwapEnabled({
  chainId,
  isGlv,
  longTokenSwapPath,
  shortTokenSwapPath,
}: {
  chainId: ContractsChainId;
  isGlv: boolean;
  longTokenSwapPath: string[];
  shortTokenSwapPath: string[];
}) {
  if (longTokenSwapPath.length === 0 && shortTokenSwapPath.length === 0) {
    return;
  }

  const readIsSwapEnabled = async (handler: "WithdrawalHandler" | "GlvWithdrawalHandler") => {
    const isDisabled = await getPublicClientWithRpc(chainId).readContract({
      address: getContract(chainId, "DataStore"),
      abi: abis.DataStore,
      functionName: "getBool",
      args: [withdrawalSwapFeatureDisabledKey(getContract(chainId, handler))],
    });

    return !isDisabled;
  };

  let isSwapEnabled: boolean;

  try {
    const [isWithdrawalSwapEnabled, isGlvWithdrawalSwapEnabled] = await Promise.race([
      sleep(SWITCHES_READ_TIMEOUT_MS).then(() => Promise.reject(new Error("Withdrawal swap switches read timeout"))),
      withRetry(
        () =>
          Promise.all([
            readIsSwapEnabled("WithdrawalHandler"),
            isGlv ? readIsSwapEnabled("GlvWithdrawalHandler") : true,
          ]),
        { retryCount: 1 }
      ),
    ]);

    isSwapEnabled = getIsPoolWithdrawalSwapEnabled({ isGlv, isWithdrawalSwapEnabled, isGlvWithdrawalSwapEnabled });
  } catch (error) {
    metrics.pushError(error, "lpWithdrawal.withdrawalSwapCheck");
    throw error;
  }

  if (!isSwapEnabled) {
    throw new WithdrawalSwapDisabledError();
  }
}

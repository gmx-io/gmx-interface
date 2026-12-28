import { withRetry } from "viem";

import { getContract } from "config/contracts";
import { metrics } from "lib/metrics";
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

/**
 * The page reads the switches once a minute. A source chain sale sent in between would only fail after its GM or GLV
 * is bridged, so they are read again before the signature, and a failed read refuses the sale.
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
    const [isWithdrawalSwapEnabled, isGlvWithdrawalSwapEnabled] = await withRetry(
      () =>
        Promise.all([readIsSwapEnabled("WithdrawalHandler"), isGlv ? readIsSwapEnabled("GlvWithdrawalHandler") : true]),
      { retryCount: 1 }
    );

    isSwapEnabled = getIsPoolWithdrawalSwapEnabled({ isGlv, isWithdrawalSwapEnabled, isGlvWithdrawalSwapEnabled });
  } catch (error) {
    metrics.pushError(error, "sourceChainWithdrawal.withdrawalSwapCheck");
    throw error;
  }

  if (!isSwapEnabled) {
    throw new WithdrawalSwapDisabledError();
  }
}

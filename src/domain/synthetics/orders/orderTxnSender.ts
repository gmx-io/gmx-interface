import { t } from "@lingui/macro";
import noop from "lodash/noop";

import { isSolanaNetwork, type NetworkId } from "config/chains";
import type { GmsolOrderTxnCallback } from "domain/gmsol/transactions/sendGmsolOrderTxn";
import type { ExpressTxnParams } from "domain/synthetics/express";
import type { SidecarOrderEntry } from "domain/synthetics/sidecarOrders/types";
import type { ValidationResult } from "domain/synthetics/trade/utils/validation";
import type { WalletCallsBatch } from "lib/transactions/sendWalletCalls";
import type { TransactionWaiterResult, TxnCallback } from "lib/transactions/types";
import type { MarketInfo } from "sdk/utils/markets/types";
import type { OrderType } from "sdk/utils/orders/types";
import type { SignedTokenPermit } from "sdk/utils/tokens/types";

import type { OrderBatch, OrderBatchEntryRef, OrderTxnOrigin, OrderTxnTarget } from "./orderBatch";
import type { BatchOrderTxnCtx, BatchSimulationParams } from "./sendBatchOrderTxn";
import type { CallbackUiCtx } from "./useOrderTxnCallbacks";

export type OrderTxnCallback =
  | { network: "evm"; callback: TxnCallback<BatchOrderTxnCtx> }
  | { network: "solana"; callback: GmsolOrderTxnCallback };

export type OrderTxnResult = { sentEntries: OrderBatchEntryRef[]; wait: () => Promise<TransactionWaiterResult> };

export type NativeFeeReserve = { amount: bigint | undefined; isUnavailable: boolean };
/** What the native pay funds; each needs a different fee and rent reserve. */
export type NativeFeeReserveAction = "increase" | "swap" | "wrap";

export type NativeFeeReserveParams = {
  action: NativeFeeReserveAction;
  marketInfo: MarketInfo | undefined;
  hasPosition: boolean;
  sidecarEntries: readonly SidecarOrderEntry[];
  payTokenAddress?: string;
  /** A swap's pay and receive tokens; existing wallet accounts for them need no rent. */
  swapTokenAddresses?: readonly [from: string, to: string];
};

/** SOL⇄WSOL hides Execution details, so only orders get a fee row. */
export type NativeNetworkFeeEstimateParams = NativeFeeReserveParams & {
  action: Exclude<NativeFeeReserveAction, "wrap">;
};

export type NativeNetworkFeeEstimate = {
  decimals: number;
  symbol: string;
  totalFeeAmount: bigint;
  totalFeeUsd: bigint;
  networkFeeAmount: bigint;
  networkFeeUsd: bigint;
  keeperFeeAmount: bigint;
  keeperFeeUsd: bigint;
  persistentRentAmount: bigint;
  persistentRentUsd: bigint;
  refundableRentAmount: bigint;
  refundableRentUsd: bigint;
};

export type NativeNetworkFeeEstimateResult = {
  estimate: NativeNetworkFeeEstimate | undefined;
  isLoading: boolean;
  isUnavailable: boolean;
};

export type PartiallyConfirmedOrder = {
  orderType: OrderType;
  triggerPrice?: bigint;
};

type CheckOrderTxnParams = {
  origin: OrderTxnOrigin;
  target: OrderTxnTarget;
  /** A confirmed earlier transaction left signed orders unsent: the orders it created or updated. */
  onPartialConfirm?: (confirmedOrders: PartiallyConfirmedOrder[]) => void;
};

export type OrderTxnSender = {
  isWalletReady: boolean;
  /** A watched account can differ from the active signing wallet. A status check does not need this capability. */
  isWalletOwner: (owner: string | undefined) => boolean;
  blockingError: ValidationResult;
  busyReason: string | undefined;
  pendingSubmission: { isChecking: boolean; check: (params: CheckOrderTxnParams) => Promise<boolean> } | undefined;
  /** Market-scoped trigger snapshot, also available before the form can build a batch. */
  getTriggerOrdersError: (marketAddress: string) => string | undefined;
  // Eligibility/data gates precede form validation; order and reserve errors follow it.
  getOrderBatchError: (params: {
    orderBatch: OrderBatch | undefined;
    isGmxAccount: boolean;
    requiresSettledTradeData: boolean;
  }) => ValidationResult & { phase?: "prerequisite" };
  getIsOrderBatchSendable: (orderBatch: OrderBatch | undefined) => boolean;
  getNativeFeeReserve: (params: NativeFeeReserveParams) => NativeFeeReserve | undefined;
  getNativeNetworkFeeEstimate?: (params: NativeNetworkFeeEstimateParams) => NativeNetworkFeeEstimateResult | undefined;
  registerNativePayWrapped: (params: { origin: OrderTxnOrigin; onNativePayWrapped: () => boolean }) => () => void;
  makeOrderTxnCallback: (ctx: CallbackUiCtx) => OrderTxnCallback;
  sendOrderTxn: (params: {
    orderBatch: OrderBatch;
    isGmxAccount: boolean;
    expressParams: ExpressTxnParams | undefined;
    simulationParams: BatchSimulationParams | undefined;
    tokenPermits: SignedTokenPermit[] | undefined;
    walletCallsBatch: WalletCallsBatch | undefined;
    batchFlow?: string;
    callback: OrderTxnCallback | undefined;
  }) => Promise<OrderTxnResult>;
};

function unavailable(): never {
  throw new Error("Solana order sender is unavailable");
}

const getLoadingError = () => ({ buttonErrorMessage: t`Loading...` });
const unavailableSolanaSender: OrderTxnSender = {
  isWalletReady: false,
  isWalletOwner: () => false,
  get blockingError() {
    return getLoadingError();
  },
  busyReason: undefined,
  pendingSubmission: undefined,
  getOrderBatchError: getLoadingError,
  getTriggerOrdersError: () => t`Loading...`,
  getIsOrderBatchSendable: () => false,
  getNativeFeeReserve: () => ({ amount: undefined, isUnavailable: true }),
  getNativeNetworkFeeEstimate: () => ({ estimate: undefined, isLoading: true, isUnavailable: false }),
  registerNativePayWrapped: () => noop,
  makeOrderTxnCallback: () => ({ network: "solana", callback: unavailable }),
  sendOrderTxn: async () => unavailable(),
};

export function getOrderTxnSender({
  networkId,
  evmSender,
  solanaSender,
}: {
  networkId: NetworkId;
  evmSender: OrderTxnSender | undefined;
  solanaSender: OrderTxnSender | undefined;
}): OrderTxnSender {
  // The selected network, not the presence of its lazy provider, determines which wallet may be used.
  if (isSolanaNetwork(networkId)) return solanaSender ?? unavailableSolanaSender;
  if (!evmSender) throw new Error("EVM order sender provider is required");
  return evmSender;
}

export type OrderTxnButtonOverride = { text: string; disabled: boolean; onClick: (() => Promise<void>) | undefined };

export function getOrderTxnButtonOverride({
  sender,
  origin,
  target,
  isSubmitting,
  isCurrentTarget,
  onChecked,
  onPartialConfirm,
}: CheckOrderTxnParams & {
  sender: OrderTxnSender;
  isSubmitting: boolean;
  isCurrentTarget: () => boolean;
  onChecked: () => void;
}): OrderTxnButtonOverride | undefined {
  if (!sender.isWalletReady) return undefined;
  const { busyReason, pendingSubmission } = sender;
  if (pendingSubmission?.isChecking) {
    return { text: t`Checking transaction status...`, disabled: true, onClick: undefined };
  }
  if (busyReason !== undefined) {
    return isSubmitting ? undefined : { text: busyReason, disabled: true, onClick: undefined };
  }
  if (!pendingSubmission) return undefined;
  return {
    text: t`Check transaction status`,
    disabled: false,
    // Never fall through to a submit if this record disappears between render and click.
    onClick: async () => {
      if (!isCurrentTarget()) return;
      const isComplete = await pendingSubmission.check({
        origin,
        target,
        onPartialConfirm: onPartialConfirm
          ? (confirmedOrderTypes) => {
              if (isCurrentTarget()) onPartialConfirm(confirmedOrderTypes);
            }
          : undefined,
      });
      if (isComplete && isCurrentTarget()) onChecked();
    },
  };
}

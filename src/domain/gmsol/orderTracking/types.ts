import type { OrderStatusTitleData } from "domain/synthetics/orders/getOrderStatusTitle";
import type { OrderTxnType } from "sdk/utils/orders/types";

export type SolanaOrderNotificationStepState = {
  submission: "sending" | "submitted" | "failed" | "unknown";
  signature?: string;
};

export type SolanaOrderNotificationState = {
  operation: OrderTxnType | "prepare";
  // Swaps, wraps and unwraps keep the status toast but show no Show error / Copy error.
  isSwap: boolean;
  orders: readonly OrderStatusTitleData[];
  stepStates?: readonly SolanaOrderNotificationStepState[];
  submission: "sending" | "submitted" | "failed" | "unknown";
  signatures: readonly string[];
  trackExecution: boolean;
  isTracking: boolean;
  execution: "unresolved" | "executed" | "cancelled";
  cancelledBy: "owner" | undefined;
  executionSignature: string | undefined;
  failure: "rejected" | "expired" | "signatureExpired" | "walletTimeout" | "prepared" | "paySetToWsol" | undefined;
  insufficientSol: boolean;
  debug: string | undefined;
};

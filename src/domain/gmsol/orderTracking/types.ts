import type { OrderStatusTitleData } from "domain/synthetics/orders/getOrderStatusTitle";
import type { OrderTxnType } from "sdk/utils/orders/types";

export type SolanaOrderNotificationState = {
  operation: OrderTxnType | "prepare";
  orders: readonly OrderStatusTitleData[];
  submission: "sending" | "submitted" | "failed" | "unknown";
  signatures: readonly string[];
  trackExecution: boolean;
  isTracking: boolean;
  execution: "unresolved" | "executed" | "cancelled";
  cancelledBy: "owner" | undefined;
  executionSignature: string | undefined;
  failure: "rejected" | "expired" | "walletTimeout" | "insufficientSol" | "prepared" | "paySetToWsol" | undefined;
  insufficientSol?: boolean;
  debug: string | undefined;
};

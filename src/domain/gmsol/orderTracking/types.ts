import type { PendingGmsolBatchRemainder } from "domain/gmsol/transactions/pendingSubmission";
import type { OrderStatusTitleData } from "domain/synthetics/orders/getOrderStatusTitle";
import type { OrderTxnType } from "sdk/utils/orders/types";

export type SolanaOrderNotificationStepState = {
  submission: "sending" | "submitted" | "failed" | "unknown" | "notSent";
  signature?: string;
};

export type SolanaOrderNotificationState = {
  operation: OrderTxnType | "prepare" | "wrap" | "unwrapAll";
  orders: readonly OrderStatusTitleData[];
  stepStates?: readonly SolanaOrderNotificationStepState[];
  batchRemainder?: PendingGmsolBatchRemainder;
  isBatchRemainderUnknown?: boolean;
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

import { parseError } from "lib/errors";
import {
  sendOrderSimulatedMetric,
  sendOrderTxnSubmittedMetric,
  sendTxnErrorMetric,
  sendTxnSentMetric,
  type OrderMetricId,
} from "lib/metrics";
import { TxnEventName } from "lib/transactions/types";

import type { GmsolOrderTxnCallback } from "../transactions/sendGmsolOrderTxn";

/** A preparation transaction and later batch steps are not additional user submissions. */
export function withGmsolOrderTxnMetrics(
  callback: GmsolOrderTxnCallback,
  metricId: OrderMetricId | undefined
): GmsolOrderTxnCallback {
  if (!metricId) return callback;
  let lastSimulatedBatchId: string | undefined;
  return (event) => {
    try {
      callback(event);
    } finally {
      if (event.event === TxnEventName.Error) {
        const { error } = event.data;
        sendTxnErrorMetric(metricId, error, parseError(error)?.errorContext ?? "unknown");
      } else {
        const { batchId, step, transaction } = event.data;
        if (step.index === 0 && transaction && transaction.index === transaction.count - 1) {
          switch (event.event) {
            case TxnEventName.Simulated:
              // A pre-broadcast expiry can require another successful simulation of the same transaction.
              if (lastSimulatedBatchId !== batchId) {
                lastSimulatedBatchId = batchId;
                sendOrderSimulatedMetric(metricId);
              }
              break;
            case TxnEventName.Sending:
              sendOrderTxnSubmittedMetric(metricId);
              break;
            case TxnEventName.Sent:
              sendTxnSentMetric(metricId);
              break;
          }
        }
      }
    }
  };
}

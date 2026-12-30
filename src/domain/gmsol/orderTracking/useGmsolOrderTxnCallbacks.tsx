import { useCallback } from "react";

import { SOLANA_NETWORK_ID } from "config/chains";
import { useGmxSdk } from "context/GmxSdkContext/GmxSdkContext";
import type { GmsolSubmissionOrigin } from "domain/gmsol/transactions/pendingSubmission";
import type { GmsolOrderTxnCallback } from "domain/gmsol/transactions/sendGmsolOrderTxn";
import { solanaActiveSession } from "lib/solana/activeSession";
import { TxnEventName } from "lib/transactions/types";

import { gmsolOrderNotifications } from "./GmsolOrderNotificationStore";
import { getGmsolNotificationOperation } from "./orderStatusTitles";

export function useGmsolOrderTxnCallbacks({
  onNativePayWrapped,
}: {
  onNativePayWrapped: ((origin: GmsolSubmissionOrigin | undefined) => boolean) | undefined;
}): GmsolOrderTxnCallback {
  const sdk = useGmxSdk(SOLANA_NETWORK_ID);
  return useCallback<GmsolOrderTxnCallback>(
    (event) => {
      if (event.event === TxnEventName.Simulated || event.event === TxnEventName.Sending) return;
      const {
        automaticRecovery,
        batchId,
        batchRemainder,
        isBatchRemainderUnknown,
        hasUnsentBatchSteps,
        origin,
        session,
        step,
        transaction,
      } = event.data;
      const stepKey = step.batch ? batchId : `${batchId}:${step.index}`;
      const trackExecution = step.batch ? step.batch.trackExecution : step.trackExecution;
      const isLastTransaction = !transaction || transaction.index === transaction.count - 1;
      if (event.event === TxnEventName.Error) {
        gmsolOrderNotifications.fail({
          stepKey,
          stepIndex: step.batch ? step.index : undefined,
          hasUnsentBatchSteps,
          batchRemainder,
          session,
          sdk,
          trackExecution,
          error: event.data.error,
          onPrepared: !automaticRecovery && onNativePayWrapped ? () => onNativePayWrapped(origin) : undefined,
        });
        return;
      }
      // A stale final confirmation still consumes the step, but cannot update a toast or start tracking.
      if (event.event !== TxnEventName.Confirmed && !solanaActiveSession.getIsCurrent(session)) return;
      switch (event.event) {
        case TxnEventName.Submitted:
          gmsolOrderNotifications.begin({
            stepKey,
            session,
            operation: getGmsolNotificationOperation(step.operation),
            orders: step.batch ? step.batch.titles : step.titles,
            trackExecution,
            isBatch: Boolean(step.batch),
            automaticRecovery,
          });
          return;
        case TxnEventName.Sent:
          gmsolOrderNotifications.sent(stepKey, event.data.signature);
          return;
        case TxnEventName.Confirmed:
          gmsolOrderNotifications.confirm({
            stepKey,
            stepIndex: step.batch && isLastTransaction ? step.index : undefined,
            batchRemainder,
            isBatchRemainderUnknown,
            session,
            sdk,
            trackExecution,
            signature: event.data.signature,
            trackingRequest: event.data.trackingRequest,
            isLast: (step.batch ? step.index === step.count - 1 : true) && isLastTransaction,
          });
          return;
      }
    },
    [sdk, onNativePayWrapped]
  );
}

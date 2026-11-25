import { useCallback } from "react";

import { SOLANA_NETWORK_ID } from "config/chains";
import { useGmxSdk } from "context/GmxSdkContext/GmxSdkContext";
import type { GmsolSubmissionOrigin } from "domain/gmsol/transactions/pendingSubmission";
import type { GmsolOrderTxnCallback } from "domain/gmsol/transactions/sendGmsolOrderTxn";
import { solanaActiveSession } from "lib/solana/activeSession";
import { TxnEventName } from "lib/transactions/types";

import { gmsolOrderNotifications } from "./GmsolOrderNotificationStore";
import { getGmsolNotificationOperation, getIsGmsolSwapOperation } from "./orderStatusTitles";

export function useGmsolOrderTxnCallbacks({
  onNativePayWrapped,
}: {
  onNativePayWrapped: ((origin: GmsolSubmissionOrigin | undefined) => boolean) | undefined;
}): GmsolOrderTxnCallback {
  const sdk = useGmxSdk(SOLANA_NETWORK_ID);
  return useCallback<GmsolOrderTxnCallback>(
    (event) => {
      if (event.event === TxnEventName.Simulated || event.event === TxnEventName.Sending) return;
      const { batchId, origin, session, step, transaction } = event.data;
      const stepKey = `${batchId}:${step.index}`;
      if (event.event === TxnEventName.Error) {
        gmsolOrderNotifications.fail({
          stepKey,
          session,
          sdk,
          trackExecution: step.trackExecution,
          error: event.data.error,
          onPrepared: onNativePayWrapped && (() => onNativePayWrapped(origin)),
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
            isSwap: getIsGmsolSwapOperation(step.operation),
            orders: step.titles,
            trackExecution: step.trackExecution,
          });
          return;
        case TxnEventName.Sent:
          gmsolOrderNotifications.sent(stepKey, event.data.signature);
          return;
        case TxnEventName.Confirmed:
          gmsolOrderNotifications.confirm({
            stepKey,
            session,
            sdk,
            trackExecution: step.trackExecution,
            signature: event.data.signature,
            trackingRequest: event.data.trackingRequest,
            isLast: !transaction || transaction.index === transaction.count - 1,
          });
          return;
      }
    },
    [sdk, onNativePayWrapped]
  );
}

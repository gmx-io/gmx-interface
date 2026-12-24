import { type Dispatch, type MutableRefObject, type SetStateAction, useEffect, useRef } from "react";

import type { ContractsChainId } from "config/chains";
import type { ErrorLike } from "lib/errors";
import { metrics } from "lib/metrics";
import { sendTxnErrorMetric } from "lib/metrics/utils";
import { setByKey, updateByKey } from "lib/objects";
import { type RelayTaskOutcome, waitForRelayTaskOutcome } from "lib/transactions/relayTaskStatus";

import type { PendingExpressTxnParams, RelayTaskStatus } from "./types";

export function usePollRelayTaskOutcomes({
  chainId,
  pendingExpressTxns,
  latestRelayTaskStatuses,
  setRelayTaskStatuses,
  setPendingExpressTxns,
}: {
  chainId: ContractsChainId;
  pendingExpressTxns: { [key: string]: Partial<PendingExpressTxnParams> };
  latestRelayTaskStatuses: MutableRefObject<{ [taskId: string]: RelayTaskStatus }>;
  setRelayTaskStatuses: Dispatch<SetStateAction<{ [taskId: string]: RelayTaskStatus }>>;
  setPendingExpressTxns: Dispatch<SetStateAction<{ [key: string]: Partial<PendingExpressTxnParams> }>>;
}) {
  const polledTaskIdsRef = useRef<Set<string>>(new Set());
  const taskChainIdRef = useRef<Map<string, ContractsChainId>>(new Map());

  useEffect(() => {
    const pendingTasks = Object.values(pendingExpressTxns).filter(
      (p): p is Partial<PendingExpressTxnParams> & { taskId: string } =>
        Boolean(p.taskId) && !latestRelayTaskStatuses.current[p.taskId!] && !polledTaskIdsRef.current.has(p.taskId!)
    );

    if (pendingTasks.length === 0) return;

    for (const { key, taskId, metricId } of pendingTasks) {
      if (!taskChainIdRef.current.has(taskId)) {
        taskChainIdRef.current.set(taskId, chainId);
      }

      const taskChainId = taskChainIdRef.current.get(taskId)!;

      polledTaskIdsRef.current.add(taskId);

      (async () => {
        let outcome: RelayTaskOutcome | undefined;

        try {
          // the callee owns the wait window and its transient retries; a second window here would
          // double the pending time and re-fire the failure metric for the same operation
          outcome = await waitForRelayTaskOutcome({ chainId: taskChainId, taskId });
        } catch (error) {
          metrics.pushError(error as ErrorLike, "pollRelayTaskOutcome");
        }

        taskChainIdRef.current.delete(taskId);

        if (!outcome) {
          // no verdict is not a failure: the relay can be down while the operation still lands, so it stays
          // pending for on-chain events to settle; the task stays in polledTaskIdsRef so it is not polled again
          sendTxnErrorMetric(metricId, new Error("The relay did not report an outcome for this operation"), "relayer");
          if (key) {
            setPendingExpressTxns((old) => updateByKey(old, key, { isRelayOutcomeUnknown: true }));
          }
          return;
        }

        setRelayTaskStatuses((old) => setByKey(old, taskId, { taskId, ...outcome }));
        polledTaskIdsRef.current.delete(taskId);
      })();
    }
  }, [pendingExpressTxns, latestRelayTaskStatuses, chainId, setRelayTaskStatuses, setPendingExpressTxns]);
}

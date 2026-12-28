import { useCallback, useSyncExternalStore } from "react";

import type { NetworkId } from "config/chains";
import type { ExpressTxnParams } from "domain/synthetics/express";
import { getIsOrderBatchSent, type OrderBatch } from "domain/synthetics/orders/orderBatch";
import type { OrderTxnResult } from "domain/synthetics/orders/orderTxnSender";
import { reportHandledRejection } from "lib/metrics/reportHandledRejection";
import { sleep } from "lib/sleep";

type Submission =
  | { kind: "wrap"; send: () => Promise<unknown> }
  | {
      kind: "order";
      orderBatch: OrderBatch | undefined;
      estimate: Promise<ExpressTxnParams | undefined> | undefined;
      isOneClick: boolean;
      send: (estimate: ExpressTxnParams | undefined) => Promise<OrderTxnResult>;
    };

// A prompt or estimate can outlive every instance of the form. Keep only unsettled wallet/network pairs.
const pending = new Set<string>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function notify() {
  listeners.forEach((listener) => listener());
}

export function useTradeboxSubmission(networkId: NetworkId, walletAccount: string | undefined) {
  const key =
    walletAccount && `${networkId}:${walletAccount.startsWith("0x") ? walletAccount.toLowerCase() : walletAccount}`;
  const stage = useSyncExternalStore<"trade" | "processing">(subscribe, () =>
    key && pending.has(key) ? "processing" : "trade"
  );
  const submitTradeboxTransaction = useCallback(
    async (submission: Submission): Promise<boolean> => {
      if (!key || pending.has(key)) return false;
      pending.add(key);
      notify();
      const startedAt = performance.now();
      let isOneClick = submission.kind === "order" && submission.isOneClick;
      try {
        if (submission.kind === "wrap") {
          await submission.send();
          return true;
        }
        const { orderBatch, estimate } = submission;
        const fulfilledEstimate = orderBatch?.evmTxnParams && estimate ? await estimate : undefined;
        if (fulfilledEstimate?.subaccount) isOneClick = true;
        const result = await submission.send(fulfilledEstimate);
        return orderBatch !== undefined && getIsOrderBatchSent({ orderBatch, result });
      } catch (error) {
        if (!isOneClick) throw error;
        reportHandledRejection("tradebox.submit")(error);
        return false;
      } finally {
        // 1CT can finish before the double-click window or remain in the wallet after it. Wait for both.
        if (isOneClick) {
          const remaining = 2000 - (performance.now() - startedAt);
          if (remaining > 0) await sleep(Math.ceil(remaining));
        }
        pending.delete(key);
        notify();
      }
    },
    [key]
  );
  return { stage, submitTradeboxTransaction };
}

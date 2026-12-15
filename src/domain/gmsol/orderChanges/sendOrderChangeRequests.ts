import { t } from "@lingui/macro";

import type { GmsolOrderStep } from "domain/gmsol/transactions/sendGmsolOrderTxn";
import { OrderBatchEntryList, type OrderBatch, type OrderBatchEntryRef } from "domain/synthetics/orders/orderBatch";
import { formatTimeOfDay } from "lib/dates";
import { helperToast } from "lib/helperToast";
import type { OrderChangeConfig } from "sdk/utils/orderChanges/types";
import type { OrdersInfoData } from "sdk/utils/orders/types";

import {
  getGmsolOrderChangeErrorMessage,
  getIsGmsolDelayedChange,
  GmsolOrderChangeProgramError,
} from "./gmsolOrderChangeState";
import type { GmsolOrderChangeRequest, GmsolOrderChangeTxns } from "./types";

export type GmsolOrderChangeRequestStep = { step: GmsolOrderStep; request: GmsolOrderChangeRequest };

/** The cancels and edits of delayed order types become requests; the rest of the batch is sent as before */
export function splitGmsolOrderChangeSteps({
  steps,
  orderBatch,
  ordersInfoData,
  config,
}: {
  steps: GmsolOrderStep[];
  orderBatch: OrderBatch;
  ordersInfoData: OrdersInfoData | undefined;
  config: OrderChangeConfig | undefined;
}): { requestSteps: GmsolOrderChangeRequestStep[]; otherSteps: GmsolOrderStep[] } {
  const requestSteps: GmsolOrderChangeRequestStep[] = [];
  const otherSteps: GmsolOrderStep[] = [];

  for (const step of steps) {
    const request = getRequest({ step, orderBatch, ordersInfoData, config });

    if (request) {
      requestSteps.push({ step, request });
    } else {
      otherSteps.push(step);
    }
  }

  return { requestSteps, otherSteps };
}

function getRequest({
  step,
  orderBatch,
  ordersInfoData,
  config,
}: {
  step: GmsolOrderStep;
  orderBatch: OrderBatch;
  ordersInfoData: OrdersInfoData | undefined;
  config: OrderChangeConfig | undefined;
}): GmsolOrderChangeRequest | undefined {
  const { action } = step;
  const [entry] = step.entries;

  if (action.type !== "cancel" && action.type !== "update") {
    return undefined;
  }

  const orderKey =
    entry.list === OrderBatchEntryList.Cancel
      ? orderBatch.cancelOrderParams[entry.index].orderKey
      : orderBatch.updateOrderParams[entry.index].orderKey;
  const order = ordersInfoData?.[orderKey];

  if (!order || !getIsGmsolDelayedChange(config, order.orderType)) {
    return undefined;
  }

  if (action.type === "cancel") {
    return { kind: "cancel", orderKey, order: action.order };
  }

  return {
    kind: "update",
    orderKey,
    order: action.order,
    changes: action.changes,
    activeSizeDeltaUsd: order.sizeDeltaUsd,
    activeContractTriggerPrice: order.contractTriggerPrice,
  };
}

/**
 * Each request is its own transaction, so one failure leaves the others sent. Like the other steps, each one is
 * checked again before its wallet prompt: canSend stops the batch, shouldSkipStep skips a cancel that changed.
 */
export async function sendGmsolOrderChangeRequests({
  owner,
  requestSteps,
  txns,
  canSend,
  shouldSkipStep,
}: {
  owner: string;
  requestSteps: GmsolOrderChangeRequestStep[];
  txns: GmsolOrderChangeTxns;
  canSend: (step: GmsolOrderStep) => boolean;
  shouldSkipStep?: (step: GmsolOrderStep) => boolean;
}): Promise<OrderBatchEntryRef[]> {
  const sentEntries: OrderBatchEntryRef[] = [];

  for (const { step, request } of requestSteps) {
    if (!canSend(step)) break;
    if (shouldSkipStep?.(step)) continue;

    const isCancel = request.kind === "cancel";

    let effectiveTime: bigint;

    try {
      ({ effectiveTime } = await txns.request({ owner, request }));
    } catch (error) {
      const message =
        (error instanceof GmsolOrderChangeProgramError && getGmsolOrderChangeErrorMessage(error.code)) ||
        (isCancel ? t`Cancel request failed` : t`Edit request failed`);

      helperToast.error(message, { keepOtherToasts: true });
      continue;
    }

    sentEntries.push(...step.entries);
    // the effective time of the confirmed request, as on EVM
    const time = formatTimeOfDay(Number(effectiveTime));

    helperToast.success(
      isCancel ? t`Cancel request sent. Takes effect at ${time}` : t`Edit request sent. Takes effect at ${time}`,
      { toastId: `order-change-requested-${request.orderKey}`, keepOtherToasts: true }
    );
  }

  return sentEntries;
}

import { describe, expect, it } from "vitest";

import type { OrderCreatedEventData, OrderStatus } from "context/SyntheticsEvents/types";
import { OrderType } from "sdk/utils/orders/types";

import { getOutstandingSubmissionTriggerOrders } from "../failedSubmissionTriggerOrders";

const SUBMISSION_TXN = "0xaaaa000000000000000000000000000000000000000000000000000000000001";
const OTHER_TXN = "0xbbbb000000000000000000000000000000000000000000000000000000000002";

function orderStatus(
  key: string,
  orderType: OrderType,
  status: Partial<OrderStatus> = {},
  data: Partial<OrderCreatedEventData> = {}
): OrderStatus {
  return {
    key,
    createdAt: 0,
    createdTxnHash: SUBMISSION_TXN,
    data: { key, orderType, isTwap: false, ...data } as OrderCreatedEventData,
    ...status,
  };
}

describe("getOutstandingSubmissionTriggerOrders", () => {
  it("selects only the still-open TP/SL created with the failed order TRD-200", () => {
    const failedMarketOrder = orderStatus("main", OrderType.MarketIncrease, { cancelledTxnHash: "0xcancel" });

    const orderStatuses = [
      failedMarketOrder,
      orderStatus("tp", OrderType.LimitDecrease),
      orderStatus("sl", OrderType.StopLossDecrease),
      orderStatus("similar-sl-other-submission", OrderType.StopLossDecrease, { createdTxnHash: OTHER_TXN }),
      orderStatus("executed-tp", OrderType.LimitDecrease, { executedTxnHash: "0xexec" }),
      orderStatus("canceled-sl", OrderType.StopLossDecrease, { cancelledTxnHash: "0xcancel2" }),
      orderStatus("twap-decrease", OrderType.LimitDecrease, {}, { isTwap: true }),
      orderStatus("missed-creation", OrderType.LimitDecrease, { createdTxnHash: undefined }),
      orderStatus("limit-increase", OrderType.LimitIncrease),
    ];

    expect(getOutstandingSubmissionTriggerOrders({ failedOrderStatuses: [failedMarketOrder], orderStatuses })).toEqual([
      { key: "tp", isTwap: false, orderType: OrderType.LimitDecrease },
      { key: "sl", isTwap: false, orderType: OrderType.StopLossDecrease },
    ]);
  });

  it("selects nothing when the failed order's creation transaction is unknown TRD-200", () => {
    const failedMarketOrder = orderStatus("main", OrderType.MarketIncrease, {
      createdTxnHash: undefined,
      cancelledTxnHash: "0xcancel",
    });

    expect(
      getOutstandingSubmissionTriggerOrders({
        failedOrderStatuses: [failedMarketOrder],
        orderStatuses: [failedMarketOrder, orderStatus("tp", OrderType.LimitDecrease)],
      })
    ).toEqual([]);
  });
});

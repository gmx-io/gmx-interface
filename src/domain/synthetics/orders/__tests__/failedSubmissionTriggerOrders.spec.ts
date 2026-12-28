import { describe, expect, it } from "vitest";

import type {
  OrderCreatedEventData,
  OrderStatus,
  PendingExpressTxnParams,
  PendingOrderData,
  PositionDecreaseEvent,
} from "context/SyntheticsEvents/types";
import { getPendingOrderKey } from "context/SyntheticsEvents/utils";
import { StatusCode } from "sdk/utils/express";
import { DecreasePositionSwapType, OrderType } from "sdk/utils/orders/types";

import { getFailedSubmissionTriggerOrders, getSubmissionTxnHash } from "../failedSubmissionTriggerOrders";
import { getClosedPositionTwapParts } from "../getClosedPositionTwapParts";

const ACCOUNT = "0xc5D70274c31b82f9240ee6288c2Df5e371A732F3";
const SUBMISSION_TXN = "0xaaaa000000000000000000000000000000000000000000000000000000000001";
const OTHER_TAB_TXN = "0xbbbb000000000000000000000000000000000000000000000000000000000002";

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
    data: { key, account: ACCOUNT, orderType, isTwap: false, ...data } as OrderCreatedEventData,
    ...status,
  };
}

const pendingMarketIncrease = (createdAt: number, transactionHash?: string) =>
  ({
    account: ACCOUNT,
    marketAddress: "0x47c031236e19d024b42f8AE6780E44A573170703",
    initialCollateralTokenAddress: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
    swapPath: [],
    shouldUnwrapNativeToken: false,
    isLong: true,
    orderType: OrderType.MarketIncrease,
    decreasePositionSwapType: DecreasePositionSwapType.NoSwap,
    txnType: "create",
    createdAt,
    transactionHash,
  }) as Partial<PendingOrderData> as PendingOrderData;

describe("getFailedSubmissionTriggerOrders", () => {
  it("selects only the still-open TP/SL created in the failed submission's transaction TRD-200", () => {
    const orderStatuses = [
      orderStatus("main", OrderType.MarketIncrease, { cancelledTxnHash: "0xc1" }),
      orderStatus("tp", OrderType.LimitDecrease),
      orderStatus("sl", OrderType.StopLossDecrease),
      orderStatus("executed-tp", OrderType.LimitDecrease, { executedTxnHash: "0xe1" }),
      orderStatus("canceled-sl", OrderType.StopLossDecrease, { cancelledTxnHash: "0xc2" }),
      orderStatus("twap-decrease", OrderType.LimitDecrease, {}, { isTwap: true }),
      // the same trade from another tab: it failed too, but its TP/SL are not this submission's
      orderStatus("other-main", OrderType.MarketIncrease, { createdTxnHash: OTHER_TAB_TXN, cancelledTxnHash: "0xc3" }),
      orderStatus("other-tp", OrderType.LimitDecrease, { createdTxnHash: OTHER_TAB_TXN }),
      orderStatus("other-sl", OrderType.StopLossDecrease, { createdTxnHash: OTHER_TAB_TXN }),
    ];

    expect(getFailedSubmissionTriggerOrders({ submissionTxnHash: SUBMISSION_TXN, orderStatuses })).toEqual({
      account: ACCOUNT,
      orders: [
        { key: "tp", isTwap: false, orderType: OrderType.LimitDecrease },
        { key: "sl", isTwap: false, orderType: OrderType.StopLossDecrease },
      ],
    });
  });

  it("offers nothing when only another submission's order failed or the transaction is unknown TRD-200", () => {
    const orderStatuses = [
      orderStatus("main", OrderType.MarketIncrease),
      orderStatus("tp", OrderType.LimitDecrease),
      orderStatus("other-main", OrderType.MarketIncrease, { createdTxnHash: OTHER_TAB_TXN, cancelledTxnHash: "0xc3" }),
      orderStatus("other-tp", OrderType.LimitDecrease, { createdTxnHash: OTHER_TAB_TXN }),
    ];

    expect(getFailedSubmissionTriggerOrders({ submissionTxnHash: SUBMISSION_TXN, orderStatuses })).toBeUndefined();
    expect(getFailedSubmissionTriggerOrders({ submissionTxnHash: undefined, orderStatuses })).toBeUndefined();
  });
});

describe("getSubmissionTxnHash", () => {
  it("resolves the wallet hash, following speed-ups, or this submission's relay transaction TRD-200", () => {
    const first = pendingMarketIncrease(1000);
    const second = pendingMarketIncrease(2000);
    const expressTxn = (key: string, createdAt: number, taskId: string | undefined) =>
      ({ key, createdAt, taskId, pendingOrdersKeys: [getPendingOrderKey(first)] }) as PendingExpressTxnParams;
    const pendingExpressTxns = {
      a: expressTxn("a", 1000, "task-1"),
      b: expressTxn("b", 2000, "task-2"),
    };
    const relayTaskStatuses = {
      "task-1": { taskId: "task-1", statusCode: StatusCode.Success, transactionHash: SUBMISSION_TXN },
      "task-2": { taskId: "task-2", statusCode: StatusCode.Success, transactionHash: OTHER_TAB_TXN },
    };

    const repricedTxnHashes = { "0xsent": "0xspedup", "0xspedup": "0xspedupagain" };

    expect(
      [
        pendingMarketIncrease(1000, "0xwallet"),
        pendingMarketIncrease(1000, "0xsent"),
        first,
        second,
        pendingMarketIncrease(3000),
      ].map((pendingOrder) =>
        getSubmissionTxnHash({ pendingOrder, pendingExpressTxns, relayTaskStatuses, repricedTxnHashes })
      )
    ).toEqual(["0xwallet", "0xspedupagain", SUBMISSION_TXN, OTHER_TAB_TXN, undefined]);
  });
});

describe("remaining TWAP parts after a market close", () => {
  it("offers cancellation only after this close executes and leaves the position empty", () => {
    const chainId = 42161;
    const pendingOrder = {
      ...pendingMarketIncrease(1000, SUBMISSION_TXN),
      orderType: OrderType.MarketDecrease,
      twapExitCleanup: { chainId, orderKeys: ["exit-1", "exit-2"] },
    };
    const close = orderStatus("close", OrderType.MarketDecrease);
    const event = {
      account: ACCOUNT,
      orderKey: close.key,
      marketAddress: pendingOrder.marketAddress,
      collateralTokenAddress: pendingOrder.initialCollateralTokenAddress,
      isLong: true,
      sizeInUsd: 0n,
      orderType: OrderType.MarketDecrease,
    } as PositionDecreaseEvent;
    const params = {
      chainId,
      pendingOrder,
      submissionTxnHash: SUBMISSION_TXN,
      orderStatuses: { close, "exit-1": orderStatus("exit-1", OrderType.LimitDecrease, { executedTxnHash: "0xe1" }) },
    };

    expect(getClosedPositionTwapParts({ ...params, positionDecreaseEvents: [] })).toBeUndefined();
    expect(
      getClosedPositionTwapParts({
        ...params,
        orderStatuses: { close: { ...close, cancelledTxnHash: "0xc1" } },
        positionDecreaseEvents: [],
      })
    ).toBeUndefined();
    expect(
      getClosedPositionTwapParts({ ...params, positionDecreaseEvents: [{ ...event, sizeInUsd: 1n }] })
    ).toBeUndefined();
    expect(
      getClosedPositionTwapParts({ ...params, submissionTxnHash: OTHER_TAB_TXN, positionDecreaseEvents: [event] })
    ).toBeUndefined();
    expect(
      getClosedPositionTwapParts({ ...params, positionDecreaseEvents: [event] })?.orders.map(({ key }) => key)
    ).toEqual(["exit-2"]);
  });
});

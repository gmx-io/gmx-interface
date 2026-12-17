import { afterEach, describe, expect, it, vi } from "vitest";

import type { IHttp } from "sdk/utils/http/types";
import type { MarketInfo } from "sdk/utils/markets";
import { OrderType } from "sdk/utils/orders";
import { TradeActionType } from "sdk/utils/tradeHistory/types";

import { getFeesBreakdown } from "components/TradeHistory/TradeHistoryRow/utils/position";

import { fetchGmsolTradeActions } from "../fetchGmsolTradeActions";

const OWNER = "vNwtfG2iBVjr8txWMEEayFD423A8FrC7AbNJyps3YfE";
const MARKET = "2gYBsHNtxwj6Ydz159frrp7em7rT4KfEnk9a6AXDMyNV";
const POSITION = "93U7dTbEv35Ynsx8RTWCoAnsD9GvFp7B6zUB6b4LwwLe";
const ORDER = "585ECknmWA3yX8GGBA4ghK5wehKa9eKn1EZrCEH2yqSp";
const TRADE_ID = "000481426099-F3mk7-000331-000007-000010";
const TX_HASH = "4DfveWH2fYkuuBwc2UHuD1jJWFpmrzBZRQCVWDNSzVRZSgdv9E2WddaEvzrV9x8XiUygkcn2aGaNFJgUpmrB2ojW";
const GMSOL_USD_SCALE = 10n ** 10n;

const marketsInfoData = {
  [MARKET]: {
    marketTokenAddress: MARKET,
    marketAddress: MARKET,
    indexToken: { address: "BTC", symbol: "BTC", decimals: 8 },
    longToken: { address: "USDC", symbol: "USDC", decimals: 6, isStable: true },
    shortToken: { address: "WSOL", symbol: "WSOL", decimals: 9 },
  } as unknown as MarketInfo,
};

function tradeEvent(id = TRADE_ID, overrides: Record<string, string> = {}) {
  return {
    id,
    timestamp: "2026-12-14T13:28:54.000000Z",
    flags: "1",
    marketToken: MARKET,
    user: OWNER,
    position: POSITION,
    order: ORDER,
    executionPrice: "152503479053858",
    beforeSizeInTokens: "2948849816",
    beforeSizeInUsd: "44975999999999995805696",
    beforeCollateralAmount: "149758064",
    afterSizeInTokens: "0",
    afterSizeInUsd: "0",
    afterCollateralAmount: "0",
    pnlPnl: "-81499842692315805696",
    priceImpactValue: "4510128955912542926",
    priceImpactDiff: "1000000000000000000",
    feesOrderFeeForPoolAmount: "1620",
    feesOrderFeeForReceiverAmount: "160328",
    feesTotalBorrowingFeeAmount: "235794",
    feesFundingFeeAmount: "39688",
    feesClaimableFundingFeeLongTokenAmount: "0",
    feesClaimableFundingFeeShortTokenAmount: "7303168",
    feesLiquidationFeeAmount: "0",
    pricesIndexMin: "152488160000000",
    pricesIndexMax: "152585400000000",
    pricesLongMin: "677270000000",
    pricesLongMax: "679169400000",
    pricesShortMin: "99978700000000",
    pricesShortMax: "99986300000000",
    ...overrides,
  };
}

function createApi(events: ReturnType<typeof tradeEvent>[], options?: { orderKind?: string; txHash?: string }) {
  const postJson = vi.fn(async (_path: string, body: { query: string }) => {
    if (body.query.includes("tradeEvents"))
      return { data: { tradeEvents: events, completedSwaps: [], orderUpdates: [], cancellations: [] } };
    return {
      data: {
        orderRemoveds:
          options?.orderKind === "missing" ? [] : [{ order: ORDER, kind: options?.orderKind ?? "MarketDecrease" }],
        instructionRelations:
          options?.txHash === "missing" ? [] : [{ innerId: events[0]?.id, txHash: options?.txHash ?? TX_HASH }],
      },
    };
  });
  return { postJson } as unknown as Pick<IHttp, "postJson">;
}

afterEach(() => vi.restoreAllMocks());

describe("fetchGmsolTradeActions", () => {
  it("uses the selected single-position event bounds", async () => {
    const query = {
      account: OWNER,
      marketsInfoData,
      marketsDirectionsFilter: [{ marketAddress: MARKET, direction: "long" as const }],
      fromTxTimestamp: 1_700_000_000,
      toTxTimestamp: 1_800_000_000,
    };
    const api = createApi([tradeEvent()]);
    const positionLifecycle = { positionKey: POSITION, openingId: TRADE_ID, endId: TRADE_ID };
    const page = await fetchGmsolTradeActions({ ...query, api, positionLifecycle, cursor: undefined, pageSize: 100 });

    const expectedScope = {
      position: POSITION,
      opening: TRADE_ID,
      end: TRADE_ID,
      includeSwaps: false,
    };
    expect(api.postJson).toHaveBeenNthCalledWith(
      1,
      "",
      expect.objectContaining({ variables: expect.objectContaining(expectedScope) })
    );
    expect(page.tradeActions).toMatchObject([{ id: TRADE_ID, positionLifecycleId: TRADE_ID }]);
  });

  it("maps a production-shaped executed decrease to the shared GMX history contract", async () => {
    const api = createApi([tradeEvent()]);
    const result = await fetchGmsolTradeActions({
      account: OWNER,
      cursor: undefined,
      pageSize: 10,
      fromTxTimestamp: undefined,
      toTxTimestamp: undefined,
      marketsInfoData,
      marketsDirectionsFilter: undefined,
      api,
    });

    expect(result.nextCursor).toBeUndefined();
    expect(result.tradeActions).toHaveLength(1);
    expect(result.tradeActions[0]).toMatchObject({
      type: "position",
      id: TRADE_ID,
      account: OWNER,
      marketAddress: MARKET,
      positionKey: POSITION,
      orderKey: ORDER,
      orderType: OrderType.MarketDecrease,
      isLong: true,
      sizeDeltaUsd: 44975999999999995805696n * GMSOL_USD_SCALE,
      executionPrice: 152503479053858n * 10n ** 8n * GMSOL_USD_SCALE,
      basePnlUsd: -81499842692315805696n * GMSOL_USD_SCALE,
      priceImpactUsd: 3510128955912542926n * GMSOL_USD_SCALE,
      positionFeeAmount: 1620n + 160328n,
      transactionHash: TX_HASH,
      timestamp: Date.parse("2026-12-14T13:28:54Z") / 1000,
    });
    expect(api.postJson).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["LimitIncrease", OrderType.LimitIncrease],
    ["LimitDecrease", OrderType.LimitDecrease],
    ["StopLossDecrease", OrderType.StopLossDecrease],
    ["Liquidation", OrderType.Liquidation],
  ])("preserves the indexed order kind %s", async (kind, orderType) => {
    const isIncrease = kind === "LimitIncrease";
    const api = createApi(
      [
        tradeEvent(
          "event",
          isIncrease ? { flags: "6", beforeSizeInUsd: "0", afterSizeInUsd: "100000000000000000000" } : { flags: "1" }
        ),
      ],
      { orderKind: kind }
    );
    const result = await fetchGmsolTradeActions({
      account: OWNER,
      cursor: undefined,
      pageSize: 10,
      fromTxTimestamp: undefined,
      toTxTimestamp: undefined,
      marketsInfoData,
      marketsDirectionsFilter: undefined,
      api,
    });
    expect(result.tradeActions[0]?.orderType).toBe(orderType);
  });

  it("continues after a full index page when producing a smaller UI page", async () => {
    const events = Array.from({ length: 100 }, (_, index) =>
      tradeEvent(`event-${String(99 - index).padStart(3, "0")}`)
    );
    const api = createApi(events);
    const result = await fetchGmsolTradeActions({
      account: OWNER,
      cursor: undefined,
      pageSize: 1,
      fromTxTimestamp: undefined,
      toTxTimestamp: undefined,
      marketsInfoData,
      marketsDirectionsFilter: undefined,
      api,
    });
    expect(result.tradeActions).toHaveLength(1);
    expect(result.nextCursor).toBe("event-099");
  });

  it("shows a completed standalone swap and excludes unrelated conversion events", async () => {
    const removalId = "000478534728-8ef5c-000145-000004-000003";
    const executionId = "000478534728-8ef5c-000145-000003";
    const swapId = executionId + "-000003";
    const store = "CTDLvGGXnoxvqLyTpGzdGLg9pD6JexKxKXSV8tqqo8bN";
    const swapEvent = {
      id: swapId,
      owner: OWNER,
      timestamp: "2026-12-07T09:23:43.000000Z",
      marketToken: MARKET,
      reportParamsIsTokenInLong: "true",
      reportParamsTokenInAmount: "2000000",
      reportResultTokenOutAmount: "31737975",
      reportResultPriceImpactValue: "-813215844153612510",
      reportResultTokenInFeesFeeAmountForReceiver: "1386",
      reportResultTokenInFeesFeeAmountForPool: "14",
      reportParamsPricesLongTokenPriceMin: "99984000000000",
    };
    const postJson = vi.fn(async (_path: string, { query }: { query: string }) => {
      if (query.includes("SolanaSwapExecutions")) {
        return {
          data: {
            executeIncreaseOrSwapOrderV2s: [
              {
                id: executionId,
                order: ORDER,
                owner: OWNER,
                store,
                initialCollateralToken: "USDC",
                finalOutputToken: "WSOL",
              },
            ],
            swapExecutedContexts: [{ ...swapEvent, id: "internal-conversion" }, swapEvent],
          },
        };
      }
      if (query.includes("SolanaSwapRelations")) {
        return {
          data: {
            instructionRelations: [
              { innerId: "internal-conversion", parentId: "position-execution", txHash: TX_HASH },
              { innerId: swapId, parentId: executionId, txHash: TX_HASH },
            ],
          },
        };
      }
      return {
        data: {
          completedSwaps: [{ id: removalId, order: ORDER, kind: "MarketSwap" }],
          orderUpdates: [],
          cancellations: [],
        },
      };
    });
    const result = await fetchGmsolTradeActions({
      account: OWNER,
      cursor: undefined,
      pageSize: 10,
      fromTxTimestamp: undefined,
      toTxTimestamp: undefined,
      marketsInfoData,
      marketsDirectionsFilter: [{ marketAddress: MARKET, direction: "swap" }],
      api: { postJson } as unknown as Pick<IHttp, "postJson">,
    });

    expect(result.tradeActions).toEqual([
      expect.objectContaining({
        type: "swap",
        id: swapId,
        orderType: OrderType.MarketSwap,
        initialCollateralDeltaAmount: 2_000_000n,
        executionAmountOut: 31_737_975n,
        swapPath: [MARKET],
        transactionHash: TX_HASH,
      }),
    ]);
  });

  const page = (api: Pick<IHttp, "postJson">, overrides: Partial<Parameters<typeof fetchGmsolTradeActions>[0]> = {}) =>
    fetchGmsolTradeActions({
      account: OWNER,
      cursor: undefined,
      pageSize: 10,
      fromTxTimestamp: undefined,
      toTxTimestamp: undefined,
      marketsInfoData,
      marketsDirectionsFilter: undefined,
      api,
      ...overrides,
    });

  it.each([{ visibleIds: [] }, { visibleIds: [TRADE_ID] }])(
    "shows an ADL reduction with visible trades $visibleIds",
    async ({ visibleIds }) => {
      const adlOrder = "adl-order";
      const adl = tradeEvent("adl-trade", {
        order: adlOrder,
        flags: "3",
        afterSizeInTokens: "2000000000",
        afterSizeInUsd: "30000000000000000000000",
      });
      const events = [adl, ...visibleIds.map((id) => tradeEvent(id))];
      const api = {
        postJson: vi.fn(async (_path: string, { query }: { query: string }) =>
          query.includes("tradeEvents")
            ? { data: { tradeEvents: events, completedSwaps: [], orderUpdates: [], cancellations: [] } }
            : {
                data: {
                  orderRemoveds: [
                    { order: adlOrder, kind: "AutoDeleveraging" },
                    { order: ORDER, kind: "MarketDecrease" },
                  ],
                  instructionRelations: [],
                },
              }
        ),
      } as unknown as Pick<IHttp, "postJson">;

      const result = await page(api);
      expect(result.isPartial).toBe(false);
      expect(result.tradeActions.map(({ id }) => id)).toEqual(["adl-trade", ...visibleIds]);
      expect(result.tradeActions[0]).toMatchObject({
        isAutoDeleveraging: true,
        eventName: TradeActionType.OrderExecuted,
        orderType: OrderType.MarketDecrease,
        executionPrice: expect.any(BigInt),
        basePnlUsd: expect.any(BigInt),
      });
      expect(api.postJson).toHaveBeenCalledTimes(2);

      const decrease = { orderType: [OrderType.MarketDecrease], eventName: TradeActionType.OrderExecuted };
      const adlOnly = await page(api, { orderEventCombinations: [{ ...decrease, isAutoDeleveraging: true }] });
      const regularOnly = await page(api, { orderEventCombinations: [decrease] });
      expect(adlOnly.tradeActions.map(({ id }) => id)).toEqual(["adl-trade"]);
      expect(regularOnly.tradeActions.map(({ id }) => id)).toEqual(visibleIds);
    }
  );

  it("keeps healthy rows when order or numeric data is absent", async () => {
    const result = await page(
      createApi([
        tradeEvent(),
        { ...tradeEvent("missing-order"), order: "unrelated-order" },
        { ...tradeEvent("missing-value"), executionPrice: null } as unknown as ReturnType<typeof tradeEvent>,
      ])
    );
    expect(result.isPartial).toBe(true);
    expect(result.tradeActions.map(({ id }) => id)).toEqual([TRADE_ID]);

    const missingKind = await page(createApi([tradeEvent()], { orderKind: "missing" }));
    expect(missingKind).toMatchObject({ tradeActions: [], isPartial: true });
  });

  it.each([
    ["MarketIncrease", "7", "11000000", 1_000_000n],
    ["MarketDecrease", "3", "9000000", 1_000_000n],
  ])("preserves an executed %s with the same size when collateral moves", async (orderKind, flags, after, delta) => {
    const result = await page(
      createApi(
        [
          tradeEvent(TRADE_ID, {
            flags,
            afterSizeInUsd: "10",
            beforeSizeInUsd: "10",
            beforeCollateralAmount: "10000000",
            afterCollateralAmount: after,
          }),
        ],
        { orderKind }
      )
    );
    expect(result.tradeActions).toEqual([
      expect.objectContaining({ sizeDeltaUsd: 0n, initialCollateralDeltaAmount: delta }),
    ]);
  });

  it("preserves paid funding without rounding a second asset back into the collateral token", async () => {
    const result = await page(
      createApi([
        tradeEvent(TRADE_ID, {
          flags: "3",
          pricesLongMin: "100000000000000",
          pricesShortMin: "125000000000",
          feesFundingFeeAmount: "2000000",
          feesClaimableFundingFeeShortTokenAmount: "1",
          feesOrderFeeForPoolAmount: "0",
          feesOrderFeeForReceiverAmount: "0",
          feesTotalBorrowingFeeAmount: "0",
          priceImpactValue: "0",
          priceImpactDiff: "0",
        }),
      ])
    );
    const trade = result.tradeActions[0];
    if (trade.type !== "position") throw new Error("Expected a position trade");
    expect(getFeesBreakdown(trade).totalUsd).toBe(-2n * 10n ** 30n + 125n * 10n ** 19n);
  });

  it("loads executed trades without requesting order activity or waiting for signatures", async () => {
    const postJson = vi.fn(async (_path: string, { query }: { query: string }) => {
      if (query.includes("query SolanaTradeHistory(")) {
        expect(query).not.toContain("orderUpdateds");
        expect(query).not.toContain('state_eq: "Cancelled"');
        return { data: { tradeEvents: [tradeEvent()], completedSwaps: [] } };
      }
      expect(query).not.toContain("instructionRelations");
      return { data: { orderRemoveds: [{ order: ORDER, kind: "MarketDecrease" }] } };
    });
    const api = { postJson } as unknown as Pick<IHttp, "postJson">;

    expect(await page(api, { deferSignatures: true })).toMatchObject({
      isPartial: false,
      tradeActions: [{ id: TRADE_ID, eventName: TradeActionType.OrderExecuted, transactionHash: "" }],
    });
    expect(postJson).toHaveBeenCalledTimes(2);
  });

  it.each([true, false])(
    "distinguishes a margin withdrawal from a decrease (margin: %s)",
    async (isDepositOrWithdraw) => {
      const withdrawal = tradeEvent("withdrawal", {
        afterSizeInUsd: "44975999999999995805696",
        afterSizeInTokens: "2948849816",
        afterCollateralAmount: "149000000",
      });
      const result = await page(createApi([withdrawal, tradeEvent()]), {
        orderEventCombinations: [
          { eventName: TradeActionType.OrderExecuted, orderType: [OrderType.MarketDecrease], isDepositOrWithdraw },
        ],
      });

      expect(result.tradeActions.map(({ id }) => id)).toEqual([isDepositOrWithdraw ? "withdrawal" : TRADE_ID]);
    }
  );

  it.each([
    { marketsDirectionsFilter: [{ marketAddress: "another-market", direction: "long" as const }] },
    { orderEventCombinations: [{ eventName: TradeActionType.OrderExecuted, orderType: [OrderType.Liquidation] }] },
  ])("keeps the continuation cursor when no trades match the filters (%j)", async (filters) => {
    const events = Array.from({ length: 100 }, (_, index) =>
      tradeEvent(`event-${String(99 - index).padStart(3, "0")}`)
    );
    const api = createApi(events);
    const result = await page(api, {
      pageSize: 100,
      ...filters,
    });
    expect(result).toMatchObject({ tradeActions: [], nextCursor: "event-000", isPartial: false });
    expect(api.postJson).toHaveBeenCalledTimes(2);
  });
});

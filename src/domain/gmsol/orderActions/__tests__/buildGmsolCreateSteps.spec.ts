import { maxUint256 } from "viem";
import { describe, expect, it } from "vitest";

import { OrderBatchEntryList as List, OrderTxnOrigin, type OrderBatch } from "domain/synthetics/orders/orderBatch";
import {
  buildClosePositionOrderBatch,
  buildEditCollateralOrderBatch,
} from "domain/synthetics/orders/positionOrderBatches";
import { buildTradeboxGmsolBatch, buildTradeboxTriggerParams } from "domain/synthetics/orders/tradeboxOrderBatch";
import { ARBITRUM } from "sdk/configs/chains";
import { DecreasePositionSwapType, OrderType } from "sdk/utils/orders/types";

import { getGmsolOrderChangeConfig } from "../../orderChanges/gmsolOrderChangeState";
import { buildGmsolOrderSteps } from "../buildGmsolOrderSteps";
import { frozenP7 } from "./fixtures/frozenP7";
import {
  common,
  decrease,
  loadOrders,
  makeApiOrder,
  makePosition,
  makeTriggers,
  mapBatch,
  marketInfo,
  marketsInfoData,
  owner,
  sidecar,
  sol,
  tokensData,
  tradeboxForm,
  usd,
  usdc,
  wsol,
} from "./orderBatchScenario";

const position = makePosition();
const form = {
  chainId: ARBITRUM,
  account: owner,
  position,
  executionFee: undefined,
  allowedSlippage: 50,
  referralCode: undefined,
} satisfies Pick<
  Parameters<typeof buildClosePositionOrderBatch>[0],
  "chainId" | "account" | "position" | "executionFee" | "allowedSlippage" | "referralCode"
>;
const tpKey = "8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR";
const slKey = "CktRuQ2mttgRGkXJtyksdKHjUdc2C4TgDzyB98oEzy8";

describe("order batch -> canonical Solana create steps (P7)", () => {
  it.each([true, false])(
    "preserves close slippage, SOL/WSOL receive, no stale margin-deposit cancel (long=%s)",
    (isLong) => {
      const position = makePosition(isLong);
      const amounts = decrease(position, position.sizeInUsd);
      for (const receiveToken of [sol, wsol]) {
        const batch = buildClosePositionOrderBatch({
          ...form,
          position,
          decreaseAmounts: amounts,
          receiveToken,
          receiveUsd: undefined,
          swapPath: [],
          isMarket: true,
          isTwap: false,
          duration: { hours: 0, minutes: 0 },
          numberOfParts: 0,
          marginDepositCancelParams: [{ orderKey: tpKey, receiver: owner }],
        })!;
        expect(batch.origin).toBe(OrderTxnOrigin.Close);
        expect(batch.target).toEqual({ positionKey: position.key, orderKey: undefined });
        expect(batch.cancelOrderParams).toEqual([]); // known EVM/Solana divergence
        const result = mapBatch(batch, position);
        const step = frozenP7.close[isLong ? "long" : "short"][receiveToken === sol ? "sol" : "wsol"];
        expect(result).toStrictEqual({ refusals: [], steps: [step] });
        expect(result.steps[0].action).toMatchObject({
          orders: [{ unwrapNative: receiveToken === sol, collateralToken: wsol.address, minOutput: 0n }],
        });
      }
    }
  );

  it.each([true, false])(
    "uses the historical flat edit policies for both collateral directions (long=%s) TRD-83",
    (isLong) => {
      const position = makePosition(isLong);
      const amount = 100_000_000n;
      for (const selectedCollateralToken of [sol, wsol]) {
        for (const isDeposit of [true, false]) {
          const batch = buildEditCollateralOrderBatch({
            ...form,
            position,
            isDeposit,
            selectedCollateralToken,
            markPrice: position.markPrice,
            receiveUsd: 90n * usd,
            depositSwapAmounts: undefined,
            collateralDeltaAmount: amount,
          })!;
          expect(batch.origin).toBe(OrderTxnOrigin.EditCollateral);
          expect(batch.createOrderParams[0]).toMatchObject({
            collateralTokenAddress: wsol.address,
            collateralDeltaAmount: amount,
            sizeDeltaUsd: 0n,
            sizeDeltaInTokens: 0n,
            executionFeeAmount: 0n,
            executionGasLimit: 0n,
            receiver: owner,
          });
          const result = mapBatch(batch, position);
          const step =
            frozenP7[isDeposit ? "deposit" : "withdraw"][isLong ? "long" : "short"][
              selectedCollateralToken === sol ? "sol" : "wsol"
            ];
          expect(result).toStrictEqual({ refusals: [], steps: [step] });
          expect(result.steps[0].action).toMatchObject({
            orders: [
              {
                sizeDeltaUsd: 0n,
                collateralDeltaAmount: amount,
                payWithNativeSol: isDeposit && selectedCollateralToken === sol,
                unwrapNative: selectedCollateralToken === sol,
              },
            ],
          });
        }
      }
    }
  );

  it("maps actual market/limit increase form math, including a raw infinite limit price and hidden limit sidecars", () => {
    for (const fromToken of [wsol, sol]) {
      for (const isLimit of [false, true]) {
        const { amounts, batch: build } = tradeboxForm(position, isLimit, fromToken, !isLimit);
        if (isLimit) expect(amounts.acceptablePrice).toBe(maxUint256);
        const ignored = [sidecar(decrease(position, 30n * usd, OrderType.StopLossDecrease))];
        const batch = build(isLimit ? ignored : [])!;
        expect(batch.origin).toBe(OrderTxnOrigin.Tradebox);
        expect(batch.createOrderParams).toHaveLength(1);
        const result = mapBatch(batch, position);
        const step = frozenP7.increase[isLimit ? "limit" : "market"][fromToken === sol ? "sol" : "wsol"];
        expect(result).toStrictEqual({ refusals: [], steps: [step] });
        expect(result.steps[0].action).toMatchObject({
          orders: [
            {
              unwrapNative: fromToken === sol,
              payWithNativeSol: fromToken === sol,
              collateralDeltaAmount: amounts.initialCollateralAmount,
              payToken: wsol.address,
            },
          ],
        });
      }
    }
  });

  it.each([true, false])("preserves market slippage and refunds only native SOL payment (long=%s)", (isLong) => {
    const position = makePosition(isLong);
    const trigger = { ...decrease(position, 30n * usd, OrderType.StopLossDecrease), collateralDeltaAmount: 4_900_000n };
    for (const payToken of [sol, wsol]) {
      const batch = tradeboxForm(position, false, payToken).batch([sidecar(trigger)])!;
      const primary = batch.createOrderParams[0];
      if (!("acceptablePrice" in primary)) throw Error("Expected a position increase");
      primary.acceptablePrice = 2_000n * usd;
      const result = mapBatch(batch, position);
      expect(result.steps[0].action).toMatchObject({
        atomic: true,
        orders: [
          {
            kind: "MarketIncrease",
            isLong,
            acceptablePrice: (isLong ? 2_010n : 1_990n) * usd,
            payToken: wsol.address,
            payWithNativeSol: payToken === sol,
            unwrapNative: payToken === sol,
          },
          {
            kind: "StopLossDecrease",
            isLong,
            acceptablePrice: trigger.acceptablePrice,
            collateralDeltaAmount: 4_900_000n,
            payToken: undefined,
            payWithNativeSol: false,
            unwrapNative: false,
          },
        ],
      });
    }
  });

  it("refuses an explicit limit sidecar instead of discarding a submitted child", () => {
    const rows = [sidecar(decrease(position, 30n * usd, OrderType.StopLossDecrease))];
    const limit = tradeboxForm(position, true).batch(rows)!;
    const market = tradeboxForm(position, false).batch(rows)!;
    limit.createOrderParams.push(market.createOrderParams[1]);
    const result = mapBatch(limit, position);
    expect(result.steps).toEqual([]);
    expect(result.refusals.map(({ reason }) => reason)).toEqual(["tpsl", "tpsl"]);
  });

  it("keeps [increase, SL, TP] as one atomic intent with original entries; never rescues valid children of a refused increase", () => {
    const { batch: build } = tradeboxForm(position, false);
    const rows = [
      sidecar(decrease(position, 45n * usd, OrderType.StopLossDecrease)),
      sidecar(decrease(position, 68n * usd, OrderType.LimitDecrease)),
    ];
    const batch = build(rows)!;
    const editableMarket = { ...marketInfo, indexToken: { ...marketInfo.indexToken } };
    const result = buildGmsolOrderSteps({
      orderBatch: batch,
      session: { owner },
      marketsInfoData: { [position.marketAddress]: editableMarket },
      tokensData,
      positionsInfoData: { [position.key]: position },
      ordersInfoData: {},
      closedMarkets: undefined,
    });
    const entries = [0, 1, 2].map((index) => ({ list: List.Create, index }));
    // Neither a later store update nor an edit to the draft can alter the submitted intent or its titles.
    editableMarket.indexToken.symbol = "changed";
    Object.assign(batch.createOrderParams[0], { payTokenAmount: 0n });
    expect(result).toStrictEqual({ refusals: [], steps: [frozenP7.group.atomic] });
    expect(result.steps[0].action).toMatchObject({
      atomic: true,
      orders: [{ kind: "MarketIncrease" }, { kind: "StopLossDecrease" }, { kind: "LimitDecrease" }],
    });
    const invalid = mapBatch(batch, position);
    expect(invalid.steps).toEqual([]);
    expect(invalid.refusals.map((failure) => failure.entry)).toEqual(entries);
    expect(build([{ ...rows[0], price: { ...rows[0].price, error: "invalid visible row" } }])).toBeUndefined();
    expect(build([{ ...rows[0], txnType: "update" }])).toBeUndefined();
    expect(build([{ ...rows[0], txnType: "cancel" }])).toBeUndefined();
    expect(build([{ ...rows[0], price: { ...rows[0].price, value: null } }])?.createOrderParams).toHaveLength(1);
  });

  it("opens without a current position and sizes its attached orders against the new increase only", () => {
    const { amounts, batch } = tradeboxForm(position, false, wsol, true, false);
    const mapOpening = (orderBatch: OrderBatch) =>
      buildGmsolOrderSteps({
        orderBatch,
        session: { owner },
        marketsInfoData,
        tokensData,
        positionsInfoData: {},
        ordersInfoData: {},
        closedMarkets: {},
      });
    const rows = [sidecar(decrease(position, 30n * usd, OrderType.StopLossDecrease))];
    expect(mapOpening(batch(rows)!)).toStrictEqual({ refusals: [], steps: [frozenP7.group.open] });
    const tooBig = batch([sidecar(decrease(position, amounts.sizeDeltaUsd + usd, OrderType.LimitDecrease))])!;
    expect(mapOpening(tooBig).steps).toEqual([]);
    expect(mapBatch(tooBig, position)).toStrictEqual({
      refusals: [],
      steps: [frozenP7.group.currentOversizedForOpening],
    });
  });

  it("compares the limit preview after the current position would already have liquidated", () => {
    const liquidatedBeforeLimit = { ...position, liquidationPrice: 98n * usd };
    const { amounts, batch } = tradeboxForm(liquidatedBeforeLimit, true);
    const mapped = mapBatch(batch([])!, liquidatedBeforeLimit);
    expect(mapped).toStrictEqual({ refusals: [], steps: [frozenP7.increase.liquidated] });
    expect(mapped.steps[0].action).toMatchObject({ orders: [{ acceptablePrice: amounts.acceptablePrice }] });
    const bad = batch([])!;
    bad.createOrderParams[0].allowedSlippage = 50;
    expect(mapBatch(bad, liquidatedBeforeLimit).refusals[0].reason).toBe("fields");
  });

  it("keeps single tradebox TP/SL distinct from attached triggers and refuses a missing or foreign position", () => {
    for (const triggerOrderType of [OrderType.LimitDecrease, OrderType.StopLossDecrease] as const) {
      const amounts = decrease(position, 40n * usd, triggerOrderType);
      const primary = buildTradeboxTriggerParams({
        commonParams: common,
        marketAddress: position.marketAddress,
        indexTokenAddress: position.indexToken.address,
        collateralTokenAddress: wsol.address,
        decreaseAmounts: amounts,
        isLong: true,
        autoCancel: false,
      })!;
      const batch = buildTradeboxGmsolBatch({
        primary,
        positionKey: position.key,
        account: owner,
        marketInfo,
        collateralAddress: wsol.address,
        chainId: ARBITRUM,
        isIncrease: false,
        isLimit: false,
        isLong: true,
        isTpSlEnabled: true,
        hasSidecarError: true,
        entries: [sidecar(amounts)],
      })!;
      const result = mapBatch(batch, position);
      const step = triggerOrderType === OrderType.LimitDecrease ? frozenP7.trigger.tp : frozenP7.trigger.sl;
      expect(result).toStrictEqual({ refusals: [], steps: [step] });
      expect(mapBatch(batch, { ...position, account: tpKey }).steps).toEqual([]);
      expect(mapBatch({ ...batch, target: { orderKey: undefined, positionKey: slKey } }, position).steps).toEqual([]);
    }
  });

  it("matches replacement cancels by kind and position, not list index; updates don't resize full-close orders", () => {
    const orders = loadOrders(
      makeApiOrder(tpKey, { decreasePositionSwapType: DecreasePositionSwapType.SwapPnlTokenToCollateralToken }),
      makeApiOrder(slKey, {
        orderType: OrderType.StopLossDecrease,
        acceptablePrice: 0n,
        triggerPrice: (75n * usd) / 10n ** BigInt(position.indexToken.decimals),
      })
    );
    const tp = orders[tpKey];
    const sl = orders[slKey];
    if (tp.isTwap || tp.isSwap || sl.isTwap || sl.isSwap) throw Error("No position orders from API");
    const tpAmounts = decrease(position, position.sizeInUsd, OrderType.LimitDecrease);
    const slAmounts = decrease(position, position.sizeInUsd, OrderType.StopLossDecrease);
    expect([tpAmounts.isFullClose, slAmounts.isFullClose]).toEqual([true, true]);
    const { orderBatch, rowEntries } = makeTriggers(position, [
      { amounts: tpAmounts, existingFullCloseOrder: tp, sizeDeltaUsd: maxUint256 },
      { amounts: slAmounts, existingFullCloseOrder: sl, sizeDeltaUsd: maxUint256 },
    ]);
    expect(orderBatch.origin).toBe(OrderTxnOrigin.Triggers);
    expect(rowEntries).toEqual([
      { list: List.Create, index: 0 },
      { list: List.Update, index: 0 },
    ]);
    const result = mapBatch(orderBatch, position, orders);
    expect(result).toStrictEqual({
      refusals: [],
      steps: [frozenP7.replacement.create, frozenP7.replacement.cancel, frozenP7.replacement.update],
    });
    // with a delay the new order would exist while the replaced one can still fill
    const settings = { requestChangeDelay: 60n, oracleMaxAge: 3600n, requestExpiration: 3600n };
    const delayed = { isActive: true, settings, config: getGmsolOrderChangeConfig(settings), pendingOrderChanges: {} };
    const refused = mapBatch(orderBatch, position, orders, delayed);
    expect(refused.steps).toEqual([]);
    expect(new Set(refused.refusals.map(({ reason }) => reason))).toEqual(new Set(["orderChangeReplace"]));
    for (const bad of [
      { ...tp, initialCollateralTokenAddress: usdc.address },
      { ...tp, isLong: false },
      { ...tp, marketAddress: slKey },
      { ...tp, orderType: OrderType.StopLossDecrease },
      { ...tp, sizeDeltaUsd: 10n * usd },
      { ...tp, decreasePositionSwapType: DecreasePositionSwapType.NoSwap },
    ])
      expect(mapBatch(orderBatch, position, { ...orders, [tpKey]: bad }).steps).toEqual([]);
    expect(mapBatch(orderBatch, position, { [slKey]: sl }).steps).toEqual([]);
    expect(mapBatch({ ...orderBatch, createOrderParams: [] }, position, orders).steps).toEqual([]);
  });

  it("form order survives a TP update preceding an SL create with no cancel", () => {
    const orders = loadOrders(makeApiOrder(tpKey));
    const tp = orders[tpKey];
    if (tp.isTwap || tp.isSwap) throw Error("No position TP from API");
    const { orderBatch, rowEntries } = makeTriggers(position, [
      { amounts: decrease(position, position.sizeInUsd, OrderType.LimitDecrease), existingFullCloseOrder: tp },
      { amounts: undefined },
      { amounts: decrease(position, 30n * usd, OrderType.StopLossDecrease) },
    ]);
    expect(rowEntries).toEqual([{ list: List.Update, index: 0 }, undefined, { list: List.Create, index: 0 }]);
    expect(mapBatch(orderBatch, position, orders)).toStrictEqual({
      refusals: [],
      steps: [frozenP7.mixed.update, frozenP7.mixed.create],
    });
  });

  it("refuses duplicate children, orphan sidecar edits and ineligible limit groups as complete groups", () => {
    const form = tradeboxForm(position, false);
    const row = sidecar(decrease(position, 30n * usd, OrderType.LimitDecrease));
    const double = form.batch([row, row])!;
    expect(mapBatch(double).refusals.map(({ entry }) => entry.index)).toEqual([0, 1, 2]);
    const mixed = form.batch([row])!;
    mixed.cancelOrderParams.push({ orderKey: tpKey, receiver: owner });
    expect(mapBatch(mixed).steps).toEqual([]);
    const limit = tradeboxForm(position, true).batch([])!;
    limit.createOrderParams.push(mixed.createOrderParams[1]);
    expect(mapBatch(limit).steps).toEqual([]);
    const oversized = form.batch([row])!;
    Object.assign(oversized.createOrderParams[1], {
      sizeDeltaUsd: position.sizeInUsd + form.amounts.sizeDeltaUsd + usd,
    });
    expect(mapBatch(oversized).steps).toEqual([]);
  });

  it("rejects nonzero unsupported fields, non-collateral receive, oversized size, wrong accounts and closed market", () => {
    const amounts = decrease(position, 40n * usd);
    const make = () =>
      buildClosePositionOrderBatch({
        ...form,
        decreaseAmounts: amounts,
        receiveToken: sol,
        receiveUsd: undefined,
        swapPath: [],
        isMarket: true,
        isTwap: false,
        duration: { hours: 0, minutes: 0 },
        numberOfParts: 0,
        marginDepositCancelParams: [],
      })!;
    for (const override of [
      { executionFeeAmount: 1n },
      { executionGasLimit: 1n },
      { validFromTime: 1n },
      { autoCancel: true },
      { receiver: undefined },
      { receiver: tpKey },
      { swapPath: [position.marketAddress] },
      { minOutputUsd: 1n },
      { externalSwapQuote: {} },
      { indexTokenAddress: slKey },
      { receiveTokenAddress: usdc.address },
      { sizeDeltaUsd: position.sizeInUsd + 1n },
      { orderType: OrderType.MarketSwap },
    ]) {
      const batch = make();
      Object.assign(batch.createOrderParams[0], override);
      const result = mapBatch(batch);
      expect(result.steps).toEqual([]);
      expect(result.refusals).toHaveLength(1);
    }
    const context = {
      orderBatch: make(),
      marketsInfoData,
      tokensData,
      positionsInfoData: { [position.key]: position },
      ordersInfoData: {},
      closedMarkets: undefined,
    };
    expect(buildGmsolOrderSteps({ ...context, session: undefined }).refusals[0].reason).toBe("session");
    expect(buildGmsolOrderSteps({ ...context, session: { owner: tpKey } }).refusals[0].reason).toBe("receiver");
    expect(buildGmsolOrderSteps({ ...context, session: { owner }, marketsInfoData: {} }).refusals[0].reason).toBe(
      "market"
    );
    const closed = (orderBatch: OrderBatch) =>
      buildGmsolOrderSteps({
        orderBatch,
        session: { owner },
        marketsInfoData,
        tokensData,
        ordersInfoData: {},
        closedMarkets: { [position.marketAddress]: true },
        positionsInfoData: { [position.key]: position },
      });
    expect(closed(make()).refusals[0].reason).toBe("marketClosed");
    expect(closed(tradeboxForm(position, true).batch([])!)).toStrictEqual({
      refusals: [],
      steps: [frozenP7.increase.closedLimit],
    });
    expect(
      closed(
        buildEditCollateralOrderBatch({
          ...form,
          selectedCollateralToken: sol,
          collateralDeltaAmount: 1n,
          isDeposit: true,
          depositSwapAmounts: undefined,
          receiveUsd: undefined,
          markPrice: position.markPrice,
        })!
      ).refusals[0].reason
    ).toBe("marketClosed");
  });
});

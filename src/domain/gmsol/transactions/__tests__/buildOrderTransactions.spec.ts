import type { Instruction } from "@solana/kit";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { setAbFlagEnabled } from "config/ab";
import { GMSOL_MARKETS, GMSOL_MAX_SWAP_PATH_LENGTH } from "config/gmsol/markets";
import {
  GMSOL_STORE_PROGRAM_ID,
  SOLANA_COMPUTE_BUDGET_PROGRAM_ID,
  SOLANA_ASSOCIATED_TOKEN_PROGRAM_ID as ASSOCIATED_TOKEN_PROGRAM,
  SOLANA_SYSTEM_PROGRAM_ID,
  SOLANA_TOKEN_PROGRAM_ID,
} from "config/gmsol/program";
import { GMSOL_NATIVE_TOKEN } from "config/gmsol/tokens";
import { makePosition, sol, wsol } from "domain/gmsol/orderActions/__tests__/orderBatchScenario";
import { buildGmsolDepositAction } from "domain/gmsol/orderActions/buildOrderActions";
import { buildGmsolAttachedTrigger } from "domain/gmsol/tradebox/buildTradeboxOrderAction";
import { decodeGmsolStoreInstruction, readCreateOrderParams } from "domain/gmsol/transactions/decodeInstruction";
import { FULL_POSITION_CLOSE_SIZE_DELTA_USD } from "domain/tpsl/utils";
import { copySolanaBytes } from "lib/solana/bytes";
import { mockMarginCheckMarketInfo, mockTokensData } from "sdk/test/mock";
import { DecreasePositionSwapType, OrderType } from "sdk/utils/orders/types";
import { getAcceptablePriceInfo } from "sdk/utils/prices";

import { getGmsolWithdrawSolCosts } from "../solReserve";
import { decodeGmsolTransaction, validateGmsolTransactionPlan } from "../validateTransaction";
import { initializeGmsolWasm, owner, sdk } from "./gmsolWasm";
import {
  build,
  buildAtomicPlan,
  buildNativeAtomicPlan,
  compactOrderCases,
  compactOrderInstruction,
  frozenTables,
  getCreateOrderParams,
  gmsolName,
  instructionsOf,
  order,
  positionOrderSides,
  solMarket,
  wrappedSolShortfalls,
} from "./orderFixtures";

describe("buildOrderTransactions", () => {
  beforeAll(initializeGmsolWasm);
  beforeEach(() => setAbFlagEnabled("solanaNetwork", true));
  afterEach(() => setAbFlagEnabled("solanaNetwork", false));

  it.each([false, true])(
    "keeps the Max fee ceiling aligned with the pinned builder price (atomic=%s)",
    async (atomic) => {
      const orders = atomic
        ? [
            order("MarketIncrease", true, solMarket),
            order("LimitDecrease", true, solMarket),
            order("StopLossDecrease", true, solMarket),
          ]
        : [order()];
      const plan = await build(orders, atomic, await frozenTables(solMarket));
      const prices = instructionsOf(plan)
        .flat()
        .filter((ix) => ix.programAddress === SOLANA_COMPUTE_BUDGET_PROGRAM_ID && ix.data?.[0] === 3);
      expect(prices.length).toBeGreaterThan(0);
      for (const ix of prices) {
        const bytes = copySolanaBytes(ix.data!);
        // The shipped WASM and atomic recompilation both request 50,000 micro-lamports/CU, not the validator's 1M cap.
        expect(new DataView(bytes.buffer).getBigUint64(1, true)).toBe(50_000n);
      }
    }
  );

  it("estimates withdrawal funding against the pinned builder for pure and mixed pools TRD-464", async () => {
    for (const selected of [order().market, solMarket]) {
      const withdrawal = {
        ...order("MarketDecrease", true, selected),
        sizeDeltaUsd: 0n,
        collateralDeltaAmount: 1000000n,
      };
      const actual = await validateGmsolTransactionPlan(await build([withdrawal]));
      const [expected] = getGmsolWithdrawSolCosts({
        isPureMarket: selected.longTokenAddress === selected.shortTokenAddress,
        missingWalletTokenAccounts: undefined,
      });
      expect(actual.transactionCosts).toHaveLength(1);
      // prepare_user is idempotent; an existing position already has its user account funded.
      const preparations = [
        ...new Map(actual.transactionCosts[0].preparations.map((item) => [item.address, item])).values(),
      ];
      expect(preparations.filter((item) => item.kind === "escrowTokenAccount")).toHaveLength(
        expected.createdAccounts.escrowTokenAccount
      );
      expect(preparations.filter((item) => item.kind === "walletTokenAccount")).toHaveLength(
        expected.createdAccounts.walletTokenAccount
      );
      expect(preparations.filter((item) => item.kind === "position")).toHaveLength(0);
      expect(actual.transactionCosts[0].createdAccounts.order).toBe(expected.createdAccounts.order);
      expect(expected.createdAccounts.user).toBe(0);
      expect(expected.createdAccounts.position).toBe(0);
      expect(actual.transactionCosts[0].keeperLamports).toBe(expected.keeperLamports);
    }
  });

  describe("create order encoding", () => {
    it.each([
      {
        name: "USDC pays WBTC collateral through one market for a market increase",
        kind: "MarketIncrease" as const,
        payToken: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        swapPath: ["7RNev94wKusSmFEqo3gvv1d1zMweP6sa2LtjJjroAvym"],
        payWithNativeSol: false,
      },
      {
        name: "native SOL pays USDC collateral for a market increase in BTC/USD [USDC-USDC]",
        kind: "MarketIncrease" as const,
        payToken: GMSOL_NATIVE_TOKEN.wrappedAddress!,
        swapPath: [solMarket.marketTokenAddress],
        payWithNativeSol: true,
        positionMarket: GMSOL_MARKETS.find(
          (item) => item.marketTokenAddress === "Dqq58gS1TgRMDouUbdvhhzc51XXTNHG921WLxH9X2eB8"
        ),
      },
      {
        name: "native SOL pays WBTC collateral through two markets for a limit increase",
        kind: "LimitIncrease" as const,
        payToken: GMSOL_NATIVE_TOKEN.wrappedAddress!,
        swapPath: ["BvC73rarCMrhEnk3JmqaLntpnrwfUCR5eTrf7HQu6ieg", "7RNev94wKusSmFEqo3gvv1d1zMweP6sa2LtjJjroAvym"],
        payWithNativeSol: true,
      },
    ])("builds $name", async ({ kind, payToken, swapPath, payWithNativeSol, positionMarket }) => {
      const market =
        positionMarket ??
        GMSOL_MARKETS.find(
          (item) =>
            item.longTokenAddress === item.shortTokenAddress &&
            item.longTokenAddress === "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh"
        )!;
      const routedOrder = {
        ...order(kind, true, market),
        payToken,
        payWithNativeSol,
        swapPath,
        minOutput: kind === "LimitIncrease" ? 0n : 700_000n,
        unwrapNative: payWithNativeSol,
      };
      const plan = await build([routedOrder], false, await frozenTables(market));
      const costs = await validateGmsolTransactionPlan(plan);
      const createInstruction = instructionsOf(plan)
        .flat()
        .map((ix) => ({ ix, decoded: decodeGmsolStoreInstruction(ix, { allowExtraAccounts: true }) }))
        .find(({ decoded }) => decoded?.name === "create_order_v2");
      const create = createInstruction?.decoded;
      create?.reader.read(32);
      const createParams = create && readCreateOrderParams(create.reader);

      expect(costs.orderAddresses).toHaveLength(1);
      expect(createParams?.swapPathLength).toBe(BigInt(swapPath.length));
      expect(createParams?.minOutput ?? 0n).toBe(routedOrder.minOutput);
      expect(GMSOL_MAX_SWAP_PATH_LENGTH).toBeGreaterThanOrEqual(swapPath.length);
    });

    it("keeps a routed market increase and attached TP/SL orders together", async () => {
      const positionMarket = GMSOL_MARKETS.find(
        (item) =>
          item.longTokenAddress === item.shortTokenAddress &&
          item.longTokenAddress === "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh"
      )!;
      const swapMarket = GMSOL_MARKETS.find(
        (item) => item.marketTokenAddress === "7RNev94wKusSmFEqo3gvv1d1zMweP6sa2LtjJjroAvym"
      )!;
      const primary = {
        ...order("MarketIncrease", true, positionMarket),
        payToken: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
        swapPath: [swapMarket.marketTokenAddress],
        minOutput: 700_000n,
      };
      const triggers = ([OrderType.LimitDecrease, OrderType.StopLossDecrease] as const).map((triggerOrderType) =>
        buildGmsolAttachedTrigger({
          primary,
          existingPositionSizeUsd: undefined,
          decrease: {
            triggerOrderType,
            sizeDeltaUsd: primary.sizeDeltaUsd,
            collateralDeltaAmount: 0n,
            triggerPrice: 90000n * 10n ** 30n,
            acceptablePrice: 100000n * 10n ** 30n,
            decreaseSwapType: DecreasePositionSwapType.NoSwap,
          },
        })
      );
      const plan = await build([primary, ...triggers], true, await frozenTables(positionMarket));

      const costs = await validateGmsolTransactionPlan(plan);
      const routeLengths = instructionsOf(plan)
        .flat()
        .flatMap((ix) => {
          const decoded = decodeGmsolStoreInstruction(ix, { allowExtraAccounts: true });
          if (decoded?.name !== "create_order_v2") return [];
          decoded.reader.read(32);
          return [readCreateOrderParams(decoded.reader).swapPathLength];
        });

      expect(costs.orderAddresses).toHaveLength(3);
      expect(routeLengths).toEqual([1n, 0n, 0n]);
    });

    it.each([
      ["MarketIncrease", true],
      ["MarketIncrease", false],
      ["MarketDecrease", true],
      ["MarketDecrease", false],
    ] as const)("encodes a collateral-only %s (isLong=%s) TRD-83", async (kind, isLong) => {
      const plan = await build([{ ...order(kind, isLong), sizeDeltaUsd: 0n, collateralDeltaAmount: 1000000n }]);
      await validateGmsolTransactionPlan(plan);
      const create = instructionsOf(plan)
        .flat()
        .map(getCreateOrderParams)
        .find((params) => params !== undefined);
      expect(create).toMatchObject({ size: 0n, amount: 1000000n });
    });

    it("preserves the pinned WASM deposit message except for its optional position initialization", async () => {
      const tables = await frozenTables();
      const serialize = vi.spyOn(sdk.TransactionGroup.prototype, "serialize");
      try {
        const plan = await build([{ ...order("MarketIncrease"), sizeDeltaUsd: 0n }], false, tables);
        const [result] = serialize.mock.results;
        if (result.type !== "return") throw new Error("Expected serialized WASM transactions");
        const raw = Uint8Array.from(result.value[0][0]);
        const original = decodeGmsolTransaction(raw, plan);
        const prepareIndex = original.message.instructions.findIndex((ix) => gmsolName(ix) === "prepare_position");
        expect(prepareIndex).toBeGreaterThanOrEqual(0);
        expect(original.compiled.addressTableLookups?.length).toBeGreaterThan(0);
        expect(decodeGmsolTransaction(plan.groups[0][0], plan).compiled).toEqual({
          ...original.compiled,
          instructions: original.compiled.instructions.filter((_, i) => i !== prepareIndex),
        });
        await expect(validateGmsolTransactionPlan({ ...plan, groups: [[raw]] })).rejects.toThrow(
          "Unexpected prepared position"
        );
      } finally {
        serialize.mockRestore();
      }
    });

    it("encodes the selected SOL or WSOL refund asset for a collateral-only deposit", async () => {
      const position = makePosition();
      for (const payToken of [sol, wsol]) {
        const action = buildGmsolDepositAction({ position, payToken, amount: 1_000_000n, allowedSlippage: 50 });
        if (action.type !== "create") throw new Error("Expected create");
        const plan = await build(action.orders);
        await validateGmsolTransactionPlan(plan);
        const create = instructionsOf(plan)
          .flat()
          .map(getCreateOrderParams)
          .find((params) => params !== undefined);
        expect(create).toMatchObject({ amount: 1_000_000n, size: 0n, unwrapNative: payToken === sol });
      }
    });

    it.each(positionOrderSides)("preserves WASM price bounds for %s (isLong=%s) FESOL-56", async (kind, isLong) => {
      const precision = 10n ** 30n;
      const priceUnit = 10n ** 18n; // BTC has 8 decimals; gmsol USD has 20.
      const indexPrice = 90_000n * precision + priceUnit / 2n;
      const tokens = mockTokensData({ BTC: { decimals: 8, prices: { minPrice: indexPrice, maxPrice: indexPrice } } });
      const mathMarket = { ...mockMarginCheckMarketInfo(tokens), tradeMath: "gmsol" as const };
      const input = order(kind, isLong);
      const isIncrease = kind.includes("Increase");
      const isMarket = kind.includes("Market");
      const math = getAcceptablePriceInfo({
        marketInfo: mathMarket,
        isIncrease,
        isLimit: !isMarket,
        isLong,
        indexPrice,
        sizeDeltaUsd: input.sizeDeltaUsd,
        maxNegativePriceImpactBps: undefined,
      });
      const plan = await build([
        {
          ...input,
          acceptablePrice: math.acceptablePrice,
          triggerPrice: isMarket ? undefined : indexPrice,
          minOutput: isIncrease ? 1234567n : precision + 1n,
        },
      ]);
      const params = instructionsOf(plan)
        .flat()
        .map(getCreateOrderParams)
        .find((create) => create !== undefined)!;
      expect(params.size).toBe(10n ** 21n);
      expect(params.minOutput).toBe(isIncrease ? 1234567n : 10n ** 20n + 1n);
      const bound = params.acceptablePrice! * priceUnit;
      const maximum = isLong === isIncrease;
      expect(maximum ? bound <= math.acceptablePrice : bound >= math.acceptablePrice).toBe(true);
      expect(maximum ? math.acceptablePrice - bound : bound - math.acceptablePrice).toBeLessThan(priceUnit);
      if (!isMarket) {
        const ceil = kind === "LimitDecrease" ? isLong : !isLong;
        expect(params.triggerPrice).toBe(90_000n * 10n ** 12n + (ceil ? 1n : 0n));
      }
    });

    it.each(compactOrderCases)(
      "compacts only a zero output bound for $kind (isLong=$isLong, minOutput=$minOutput) FESOL-56",
      async ({ kind, isLong, minOutput }) => {
        const plan = await build([{ ...order(kind, isLong), minOutput }]);
        let saved = 0;
        for (const ix of instructionsOf(plan)[0]) {
          if (ix.programAddress !== GMSOL_STORE_PROGRAM_ID) continue;
          const compact = compactOrderInstruction(ix);
          saved += ix.data!.length - compact.data!.length;
          const expected = getCreateOrderParams(ix);
          if (expected) {
            expect(getCreateOrderParams(compact)).toEqual({
              ...expected,
              minOutput: minOutput === 0n ? undefined : expected.minOutput,
            });
          }
        }
        expect(saved).toBe(minOutput === 0n ? 16 : 0);
      }
    );
  });

  describe("atomic increases with TP/SL", () => {
    it("keeps an increase and TP/SL in one size-bounded v0 transaction with lookup tables FESOL-56", async () => {
      const plan = await buildAtomicPlan();
      expect(plan.groups).toHaveLength(1);
      expect(plan.groups[0]).toHaveLength(1);
      expect(plan.groups[0][0].length).toBeLessThanOrEqual(1232);
      expect(decodeGmsolTransaction(plan.groups[0][0], plan).compiled.addressTableLookups?.length).toBeGreaterThan(0);
      for (const isLong of [true, false]) {
        const orders = [
          order("MarketIncrease", isLong),
          ...(["LimitDecrease", "StopLossDecrease"] as const).map((kind) => ({
            ...order(kind, isLong),
            sizeDeltaUsd: FULL_POSITION_CLOSE_SIZE_DELTA_USD,
          })),
        ];
        const fullClosePlan = await build(orders, true, await frozenTables());
        await validateGmsolTransactionPlan(fullClosePlan);
        const sizes = instructionsOf(fullClosePlan)
          .flat()
          .flatMap((ix) => {
            const params = getCreateOrderParams(ix);
            return params ? [params.size] : [];
          });
        expect(sizes).toEqual([orders[0].sizeDeltaUsd / 10n ** 10n, (1n << 128n) - 1n, (1n << 128n) - 1n]);
      }
    });

    it("omits all three zero output bounds in an atomic transaction FESOL-56", async () => {
      const plan = await buildAtomicPlan();
      for (const ix of instructionsOf(plan)[0]) {
        const params = getCreateOrderParams(ix);
        if (params) expect(params.minOutput).toBeUndefined();
      }
    });

    it("prepares wallet accounts before an indivisible increase with TP/SL", async () => {
      const plan = await buildAtomicPlan(solMarket);
      expect(plan.groups.map((group) => group.length)).toEqual([1, 1]);
      const instructions = instructionsOf(plan);
      const isOrder = (ix: Instruction) => gmsolName(ix) === "create_order_v2";
      expect(instructions.map((group) => group.filter(isOrder).length)).toEqual([0, 3]);
      expect(plan.groups.flat().every((bytes) => bytes.length <= 1232)).toBe(true);
    });

    it("rejects TP/SL attached to a limit increase FESOL-56", async () => {
      const tables = await frozenTables();
      await expect(build([order(), order("LimitDecrease")], true, tables)).rejects.toThrow(
        "TP/SL on a limit increase is not supported"
      );
    });

    it.each(wrappedSolShortfalls)(
      "wraps only the WSOL shortfall before atomic TP/SL (balance=%s, shortfall=%s) TRD-72",
      async (wrapped, shortfall) => {
        const plan = await buildNativeAtomicPlan(wrapped);
        const isWrap = (ix: Instruction) =>
          ix.programAddress === SOLANA_SYSTEM_PROGRAM_ID || ix.programAddress === SOLANA_TOKEN_PROGRAM_ID;
        expect(plan.groups.map((group) => group.length)).toEqual([1, 1]);
        expect(plan.groups[1][0].length).toBe(1184);
        const [setup, orders] = instructionsOf(plan);
        expect(setup.filter(isWrap)).toHaveLength(shortfall > 0n ? 2 : 0);
        expect(orders.filter(isWrap)).toEqual([]);
        expect(
          orders.filter((ix) => ix.programAddress === ASSOCIATED_TOKEN_PROGRAM && ix.accounts?.[2].address !== owner)
        ).toHaveLength(6);
        const created = orders.flatMap((ix) => {
          const params = getCreateOrderParams(ix);
          return params ? [[params.kind, params.amount, params.unwrapNative]] : [];
        });
        expect(created).toEqual([
          [3n, 5_000_000n, true],
          [8n, 0n, false],
          [7n, 0n, false],
        ]);
      }
    );
  });
});

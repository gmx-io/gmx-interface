import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { setAbFlagEnabled } from "config/ab";
import { GMSOL_MARKETS } from "config/gmsol/markets";
import { SOLANA_COMPUTE_BUDGET_PROGRAM_ID } from "config/gmsol/program";
import { GMSOL_NATIVE_TOKEN } from "config/gmsol/tokens";
import { SOLANA_COMPUTE_BUDGET_INSTRUCTION } from "lib/solana/instructions";

import { buildGmsolOrderTransactions } from "../buildOrderTransactions";
import { GMSOL_SWAP_COMPUTE_UNITS } from "../solReserve";
import type { GmsolOrderAction, GmsolSwapOrder } from "../types";
import { decodeGmsolTransaction, validateGmsolTransactionPlan } from "../validateTransaction";
import { initializeGmsolWasm, owner, sdk } from "./gmsolWasm";
import { lifetime, market } from "./orderFixtures";

const WRAPPED_SOL_MINT = GMSOL_NATIVE_TOKEN.wrappedAddress!;
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const WBTC = "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh";
const wsolUsdc = GMSOL_MARKETS.find((m) => m.marketTokenAddress === "BvC73rarCMrhEnk3JmqaLntpnrwfUCR5eTrf7HQu6ieg")!;
const wbtcUsdc = GMSOL_MARKETS.find((m) => m.marketTokenAddress === "7RNev94wKusSmFEqo3gvv1d1zMweP6sa2LtjJjroAvym")!;

function swapOrder(p: Partial<GmsolSwapOrder> = {}): GmsolSwapOrder {
  return {
    kind: "MarketSwap",
    market: wsolUsdc,
    swapPath: [wsolUsdc.marketTokenAddress],
    payToken: USDC,
    payWithNativeSol: false,
    outToken: WRAPPED_SOL_MINT,
    unwrapNative: false,
    amountIn: 1_000_000n,
    minOutput: 5_000_000n,
    ...p,
  };
}

const buildAction = (action: GmsolOrderAction) =>
  buildGmsolOrderTransactions({ owner, action, ...lifetime, lookupTables: {}, wrappedSolBalance: undefined, sdk });
const buildSwap = (order: GmsolSwapOrder) => buildAction({ type: "swap", order });

describe("swap and wrap transactions", () => {
  beforeAll(initializeGmsolWasm);
  beforeEach(() => setAbFlagEnabled("solanaNetwork", true));
  afterEach(() => setAbFlagEnabled("solanaNetwork", false));

  it("validates pinned WASM market and limit swaps over one and two pools, with native SOL in or out TRD-110", async () => {
    const cases: GmsolSwapOrder[] = [
      swapOrder(),
      swapOrder({ kind: "LimitSwap", unwrapNative: true }),
      swapOrder({ payToken: WRAPPED_SOL_MINT, payWithNativeSol: true, outToken: USDC }),
      swapOrder({
        market: wbtcUsdc,
        swapPath: [wsolUsdc.marketTokenAddress, wbtcUsdc.marketTokenAddress],
        payToken: WRAPPED_SOL_MINT,
        payWithNativeSol: true,
        outToken: WBTC,
      }),
      swapOrder({
        kind: "LimitSwap",
        swapPath: [wbtcUsdc.marketTokenAddress, wsolUsdc.marketTokenAddress],
        payToken: WBTC,
        unwrapNative: true,
      }),
    ];
    for (const order of cases) {
      const plan = await buildSwap(order);
      const { orderAddresses, keeperLamports, wrapLamports } = await validateGmsolTransactionPlan(plan);
      expect(orderAddresses).toHaveLength(1);
      expect(keeperLamports).toBe(300_000n);
      expect(wrapLamports).toBe(order.payWithNativeSol ? order.amountIn : 0n);
      const { message } = decodeGmsolTransaction(plan.groups[0][0], plan);
      const limitIx = message.instructions.find(
        (ix) =>
          ix.programAddress === SOLANA_COMPUTE_BUDGET_PROGRAM_ID &&
          ix.data?.[0] === SOLANA_COMPUTE_BUDGET_INSTRUCTION.setComputeUnitLimit
      );
      expect(limitIx?.data).toBeDefined();
      const units = new DataView(limitIx!.data!.buffer, limitIx!.data!.byteOffset, limitIx!.data!.byteLength).getUint32(
        1,
        true
      );
      if (order.payWithNativeSol) expect(units).toBe(GMSOL_SWAP_COMPUTE_UNITS);
      else expect(units).toBeLessThanOrEqual(GMSOL_SWAP_COMPUTE_UNITS);
    }
  });

  it("rejects swap plans whose path, tokens or bound differ from the intent TRD-110", async () => {
    const intent = swapOrder({
      market: wbtcUsdc,
      swapPath: [wsolUsdc.marketTokenAddress, wbtcUsdc.marketTokenAddress],
      payToken: WRAPPED_SOL_MINT,
      outToken: WBTC,
    });
    const plan = await buildSwap(intent);
    const tampered: [Partial<GmsolSwapOrder>, RegExp][] = [
      [{ minOutput: 4_999_999n }, /min_?output/i],
      [{ amountIn: 999_999n }, /amount/i],
      [{ swapPath: [wbtcUsdc.marketTokenAddress, wsolUsdc.marketTokenAddress] }, /./],
      [{ outToken: USDC }, /./],
      [{ kind: "LimitSwap" }, /kind/i],
    ];
    for (const [change, error] of tampered) {
      await expect(
        validateGmsolTransactionPlan({ ...plan, action: { type: "swap", order: { ...intent, ...change } } })
      ).rejects.toThrow(error);
    }
    // Route checks fail in the builder, before WASM is called.
    for (const order of [
      swapOrder({ swapPath: [wbtcUsdc.marketTokenAddress] }),
      swapOrder({ market, swapPath: [market.marketTokenAddress] }),
      swapOrder({ swapPath: [wsolUsdc.marketTokenAddress, wbtcUsdc.marketTokenAddress, wsolUsdc.marketTokenAddress] }),
    ]) {
      await expect(buildSwap(order)).rejects.toThrow();
    }
  });

  it("builds wallet-only SOL wrap and full WSOL unwrap and rejects any other instruction TRD-110", async () => {
    const wrap = await buildAction({ type: "wrap", lamports: 123_456n });
    expect((await validateGmsolTransactionPlan(wrap)).wrapLamports).toBe(123_456n);
    await expect(validateGmsolTransactionPlan({ ...wrap, action: { type: "wrap", lamports: 1n } })).rejects.toThrow();
    await expect(validateGmsolTransactionPlan({ ...wrap, action: { type: "unwrapAll" } })).rejects.toThrow();

    const unwrap = await buildAction({ type: "unwrapAll" });
    expect((await validateGmsolTransactionPlan(unwrap)).keeperLamports).toBe(0n);
    await expect(validateGmsolTransactionPlan({ ...unwrap, action: { type: "wrap", lamports: 1n } })).rejects.toThrow();
  });

  it("validates pinned WASM cancellation of limit swaps, with and without native SOL out TRD-110", async () => {
    for (const unwrapNative of [false, true]) {
      const swap = swapOrder({ kind: "LimitSwap", unwrapNative });
      const { orderAddresses } = await validateGmsolTransactionPlan(await buildSwap(swap));
      // A swap order has no position, so gmsol keeps no long/short escrow for it.
      const accounts = {
        isLong: false,
        address: orderAddresses[0],
        marketToken: swap.market.marketTokenAddress,
        owner,
        receiver: owner,
        rentReceiver: owner,
        referrer: undefined,
        initialCollateralToken: swap.payToken,
        finalOutputToken: swap.outToken,
        longToken: undefined,
        shortToken: undefined,
        unwrapNative,
        callback: undefined,
      };
      const plan = await buildAction({ type: "cancel", order: accounts });
      expect((await validateGmsolTransactionPlan(plan)).keeperLamports).toBe(0n);
      await expect(
        validateGmsolTransactionPlan({
          ...plan,
          action: { type: "cancel", order: { ...accounts, finalOutputToken: USDC } },
        })
      ).rejects.toThrow();
    }
  });
});

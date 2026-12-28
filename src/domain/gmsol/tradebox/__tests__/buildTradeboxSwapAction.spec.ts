import { describe, expect, it } from "vitest";

import { ARBITRUM } from "config/chains";
import { GMSOL_MARKETS } from "config/gmsol/markets";
import { GMSOL_NATIVE_TOKEN, GMSOL_TOKENS } from "config/gmsol/tokens";
import {
  selectTradeboxInflatedToAmount,
  selectTradeboxRawInternalSwapAmounts,
} from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import type { SyntheticsState } from "context/SyntheticsStateContext/SyntheticsStateContextProvider";
import { buildGmsolSwapRouting } from "domain/gmsol/swapRouting";
import { GmsolTradeboxError, buildGmsolTradeboxSwapAction } from "domain/gmsol/tradebox/buildTradeboxOrderAction";
import { NATIVE_TOKEN_ADDRESS } from "sdk/configs/tokens";
import type { TokenData } from "sdk/utils/tokens/types";
import { TradeMode, TradeType } from "sdk/utils/trade/types";

const { wrappedAddress: WRAPPED_SOL_MINT } = GMSOL_NATIVE_TOKEN;
const token = (address: string) => GMSOL_TOKENS.find((item) => item.address === address)! as unknown as TokenData;
// BONK/USD[WSOL-USDC]: a real path that holds both the native wrap token and a stable.
const market = GMSOL_MARKETS.find((item) => item.longTokenAddress === WRAPPED_SOL_MINT)!;
const wsol = token(WRAPPED_SOL_MINT);
// Native SOL carries only the native marker; the wrap flag belongs to the WSOL mint alone.
const nativeSol = {
  ...wsol,
  address: NATIVE_TOKEN_ADDRESS,
  isNative: true,
  isWrapped: false,
  wrappedAddress: WRAPPED_SOL_MINT,
};
const usdc = token(market.shortTokenAddress);
const swapPath = [market.marketTokenAddress];

const build = (override: Partial<Parameters<typeof buildGmsolTradeboxSwapAction>[0]> = {}) =>
  buildGmsolTradeboxSwapAction({
    fromToken: usdc,
    toToken: wsol,
    amountIn: 1_000_000n,
    amountOut: 500_000n,
    minOutputAmount: 1_000_000n,
    swapPath,
    tradeMode: TradeMode.Market,
    allowedSlippage: 100,
    ...override,
  });

describe("Solana swap minimum output and wrap rules FESOL-110", () => {
  it.each([
    {
      name: "a market swap of native SOL bounds the output by slippage",
      fromToken: nativeSol,
      toToken: usdc,
      expected: {
        type: "swap",
        order: { kind: "MarketSwap", payWithNativeSol: true, payToken: WRAPPED_SOL_MINT, outToken: usdc.address },
        minOutput: 990_000n,
      },
    },
    {
      name: "a market swap into native SOL unwraps the WSOL mint",
      fromToken: usdc,
      toToken: nativeSol,
      expected: {
        type: "swap",
        order: { kind: "MarketSwap", payWithNativeSol: false, payToken: usdc.address, outToken: WRAPPED_SOL_MINT },
        minOutput: 990_000n,
      },
    },
    {
      name: "a limit swap executes at the limit amount, not at the slippage bound",
      fromToken: usdc,
      toToken: nativeSol,
      tradeMode: TradeMode.Limit,
      allowedSlippage: 0,
      expected: {
        type: "swap",
        order: { kind: "LimitSwap", payWithNativeSol: false, outToken: WRAPPED_SOL_MINT },
        minOutput: 500_000n,
      },
    },
    {
      name: "a limit swap keeps the limit amount even when a slippage is set",
      fromToken: usdc,
      toToken: nativeSol,
      tradeMode: TradeMode.Limit,
      allowedSlippage: 100,
      expected: { type: "swap", order: { kind: "LimitSwap" }, minOutput: 500_000n },
    },
  ] as const)("$name", ({ fromToken, toToken, tradeMode, allowedSlippage, expected }) => {
    // A case that omits a field keeps the default, never overrides it with undefined.
    const action = build({
      fromToken,
      toToken,
      tradeMode: tradeMode ?? TradeMode.Market,
      allowedSlippage: allowedSlippage ?? 100,
    });

    if (expected.type !== "swap") throw new Error("Expected swap");
    if (action.type !== "swap") throw new Error("Expected swap");
    expect(action.order).toMatchObject({ ...expected.order, swapPath, market, amountIn: 1_000_000n });
    expect(action.order.minOutput).toBe(expected.minOutput);
  });

  it.each([
    { name: "SOL to WSOL wraps the wallet's native balance", fromToken: nativeSol, toToken: wsol },
    // The path and out amount are irrelevant: wrapping never creates a gmsol order.
    {
      name: "SOL to WSOL wraps even with an out amount set",
      fromToken: nativeSol,
      toToken: wsol,
      amountOut: 1n,
    },
  ])("$name", ({ fromToken, toToken, amountOut }) => {
    const action = build({ fromToken, toToken, amountOut, tradeMode: TradeMode.Market });

    expect(action).toEqual({ type: "wrap", lamports: 1_000_000n });
  });

  it("does not inflate SOL wrap amount when entering WSOL in Receive with slippage TRD-110", () => {
    const oneSol = 1_000_000_000n;
    const solPrice = { minPrice: 200n * 10n ** 30n, maxPrice: 200n * 10n ** 30n };
    const pricedSol = { ...nativeSol, prices: solPrice };
    const pricedWsol = { ...wsol, prices: solPrice };
    const state = {
      globals: {
        chainId: ARBITRUM,
        swapRouting: buildGmsolSwapRouting(undefined),
        tokensDataResult: {
          tokensData: {
            [pricedSol.address]: pricedSol,
            [pricedWsol.address]: pricedWsol,
          },
        },
        marketsInfo: { marketsInfoData: {} },
        uiFeeFactor: 0n,
        closedMarkets: undefined,
      },
      settings: {
        allowedSlippage: 30,
      },
      tradebox: {
        tradeType: TradeType.Swap,
        tradeMode: TradeMode.Market,
        focusedInput: "to",
        fromTokenAddress: pricedSol.address,
        toTokenAddress: pricedWsol.address,
        fromTokenInputValue: "",
        toTokenInputValue: "1",
        triggerRatioInputValue: "",
        allowedSlippage: 30,
        selectedAllowedSwapSlippageBps: 30,
      },
    } as unknown as SyntheticsState;

    expect(selectTradeboxInflatedToAmount(state)).toBe(oneSol);
    const swapAmounts = selectTradeboxRawInternalSwapAmounts(state);
    expect(swapAmounts?.amountIn).toBe(oneSol);
    expect(swapAmounts?.amountOut).toBe(oneSol);

    const action = buildGmsolTradeboxSwapAction({
      fromToken: pricedSol,
      toToken: pricedWsol,
      amountIn: swapAmounts!.amountIn,
      amountOut: swapAmounts!.amountOut,
      minOutputAmount: swapAmounts!.minOutputAmount,
      swapPath: [],
      tradeMode: TradeMode.Market,
      allowedSlippage: 30,
    });
    expect(action).toEqual({ type: "wrap", lamports: oneSol });
  });

  it("paying WSOL unwraps all of it, never a partial swap", () => {
    const action = build({ fromToken: wsol, toToken: nativeSol, tradeMode: TradeMode.Market });

    expect(action).toEqual({ type: "unwrapAll" });
  });

  it.each([
    {
      name: "a limit wrap",
      override: { fromToken: nativeSol, toToken: wsol, tradeMode: TradeMode.Limit },
      code: "mode",
    },
    {
      name: "a limit unwrap",
      override: { fromToken: wsol, toToken: nativeSol, tradeMode: TradeMode.Limit },
      code: "mode",
    },
    // WSOL can only leave the wallet by closing its account, so any other receive token is refused.
    {
      name: "a WSOL pay into a mint other than SOL",
      override: { fromToken: wsol, toToken: usdc },
      code: "unwrapReceive",
    },
    { name: "an empty swap path", override: { swapPath: [] }, code: "swapPath" },
    {
      name: "a path longer than two markets",
      override: { swapPath: [market.marketTokenAddress, market.marketTokenAddress, market.marketTokenAddress] },
      code: "swapPath",
    },
    { name: "a path ending in an unknown market", override: { swapPath: ["unknown"] }, code: "market" },
    { name: "a zero pay amount", override: { amountIn: 0n }, code: "amounts" },
    { name: "a zero out amount", override: { amountOut: 0n }, code: "amounts" },
    { name: "a missing pay token", override: { fromToken: undefined }, code: "amounts" },
    { name: "a missing receive token", override: { toToken: undefined }, code: "amounts" },
  ] as const)("rejects $name", ({ override, code }) => {
    expect(() => build(override)).toThrow(new GmsolTradeboxError(code));
  });
});

import { cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { OrderTxnOrigin } from "domain/synthetics/orders/orderBatch";
import type { OrderTxnSender } from "domain/synthetics/orders/orderTxnSender";
import { renderHookProbe } from "domain/testUtils/renderHookProbe";
import type { Token } from "sdk/utils/tokens/types";

import { useTradeboxNativePayWrapped } from "../hooks/useTradeboxNativePayWrapped";

afterEach(cleanup);

type Selection = { fromToken: Token | undefined; collateralTokenAddress: string | undefined; isIncrease: boolean };
type SelectionChange = [string, (native: Token & { wrappedAddress: string }) => Partial<Selection>];

async function mountPay() {
  // The shared TradeBox cannot import the Solana token registry at startup.
  const { GMSOL_NATIVE_TOKEN: native } = await import("config/gmsol/tokens");
  const testSelection: Selection = {
    fromToken: native,
    collateralTokenAddress: native.wrappedAddress,
    isIncrease: true,
  };
  const unregister = vi.fn();
  const register = vi.fn<OrderTxnSender["registerNativePayWrapped"]>().mockReturnValue(unregister);
  const setFromTokenAddress = vi.fn();
  const view = renderHookProbe(
    (selection: Selection) => useTradeboxNativePayWrapped({ ...selection, register, setFromTokenAddress }),
    testSelection
  );
  const [{ origin, onNativePayWrapped }] = register.mock.calls[0];
  expect(origin).toBe(OrderTxnOrigin.Tradebox);
  return { ...view, native, testSelection, onNativePayWrapped, setFromTokenAddress, register, unregister };
}

describe("TradeBox prepared Pay", () => {
  it("switches native Pay to its wrapped collateral using the registered origin's handler", async () => {
    const view = await mountPay();
    expect(view.onNativePayWrapped()).toBe(true);
    expect(view.setFromTokenAddress.mock.calls).toEqual([[view.native.wrappedAddress]]);
    view.unmount();
    expect(view.unregister).toHaveBeenCalledOnce();
  });

  it.each([
    [
      "already wrapped",
      (native) => ({
        fromToken: { ...native, address: native.wrappedAddress, isNative: false, symbol: "WSOL" },
      }),
    ],
    ["missing token", () => ({ fromToken: undefined })],
    ["not the native address", (native) => ({ fromToken: { ...native, address: native.wrappedAddress } })],
    ["no native flag", (native) => ({ fromToken: { ...native, isNative: false } })],
    ["different collateral", () => ({ collateralTokenAddress: "other" })],
    ["no collateral", () => ({ collateralTokenAddress: undefined })],
    ["no longer increasing", () => ({ isIncrease: false })],
  ] satisfies SelectionChange[])("keeps the user's latest selection after the prompt: %s", async (_reason, change) => {
    const view = await mountPay();
    const promptHandler = view.onNativePayWrapped;
    view.rerender({ ...view.testSelection, ...change(view.native) });
    expect(promptHandler()).toBe(false);
    expect(view.setFromTokenAddress).not.toHaveBeenCalled();
    view.rerender(view.testSelection);
    expect(promptHandler()).toBe(true);
    expect(view.register).toHaveBeenCalledOnce();
  });
});

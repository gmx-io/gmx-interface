import { i18n } from "@lingui/core";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { TradeMode } from "sdk/utils/trade/types";

import { TradeBoxStory } from "./TradeBox.ct.stories";

vi.mock(
  "context/SyntheticsEvents/SyntheticsEventsProvider",
  () => import("../../../../playwright/mocks/syntheticsEventsProvider")
);
vi.mock("@privy-io/react-auth", () => import("../../../../playwright/mocks/privyReactAuth"));
vi.mock("@privy-io/wagmi", () => import("../../../../playwright/mocks/privyWagmi"));
// Exercise the shared form with GMSOL math: routed Long and direct Short payments, without a live wallet.
vi.mock("domain/testUtils/mockMarketInfo", async (original) => {
  const module = await original<typeof import("domain/testUtils/mockMarketInfo")>();
  return {
    ...module,
    createMockMarketInfo: (...args: Parameters<typeof module.createMockMarketInfo>) => ({
      ...module.createMockMarketInfo(...args),
      tradeMath: "gmsol",
      longInterestUsd: 100000n * 10n ** 30n,
      longInterestInTokens: 100n * 10n ** 18n,
      positionImpactFactorNegative: 0n,
      positionImpactFactorPositive: 0n,
    }),
  };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const scenarios = [false, true].flatMap((manualLeverage) =>
  (["Long", "Short"] as const).flatMap((direction) =>
    (["usd", "token"] as const).map((displayMode) => ({ manualLeverage, direction, displayMode }))
  )
);

it.each(scenarios)(
  "preserves $direction $displayMode clears with independent inputs=$manualLeverage TRD-429",
  async ({ manualLeverage, direction, displayMode }) => {
    i18n.load("en", {});
    i18n.activate("en");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Offline form regression")));

    const view = render(
      <TradeBoxStory
        seedIncreaseCollateralSwap={direction === "Long"}
        seedTradeMode={direction === "Short" ? TradeMode.Limit : undefined}
        seedSizeDisplayMode={displayMode}
        manualLeverage={manualLeverage}
      />
    );
    if (direction === "Short") fireEvent.click(view.getByRole("button", { name: "Short", exact: true }));
    fireEvent.click(view.getByRole("button", { name: "Limit", exact: true }));
    const margin = view.container.querySelector<HTMLInputElement>('[data-qa="margin-input"]')!;
    const size = view.container.querySelector<HTMLInputElement>('[data-qa="position-size-input"]')!;
    const price = view.container.querySelector<HTMLInputElement>('[data-qa="trigger-price-input"]')!;
    const validPrice = direction === "Long" ? "1800" : "3000";
    const invalidPrice = direction === "Long" ? "110000" : "1";
    const seedAmounts = async () => {
      fireEvent.change(price, { target: { value: validPrice } });
      fireEvent.focus(margin);
      fireEvent.change(margin, { target: { value: direction === "Long" ? "0.03" : "60" } });
      if (manualLeverage) {
        fireEvent.focus(size);
        fireEvent.change(size, { target: { value: displayMode === "usd" ? "100" : "0.05" } });
      }
      await waitFor(() =>
        expect(
          Number(size.value),
          `${direction}/${displayMode}/${manualLeverage} margin=${margin.value} price=${price.value}`
        ).toBeGreaterThan(0)
      );
    };

    for (const cleared of ["margin", "size"] as const) {
      await seedAmounts();
      const previous = { margin: margin.value, size: size.value };
      fireEvent.change(price, { target: { value: invalidPrice } });
      expect(margin.value).toBe(previous.margin);
      expect(size.value).toBe(previous.size);
      const input = cleared === "margin" ? margin : size;
      const other = cleared === "margin" ? size : margin;
      fireEvent.focus(input);
      fireEvent.change(input, { target: { value: "" } });
      expect(input.value).toBe("");
      if (manualLeverage) {
        expect(Number(other.value)).toBe(Number(previous[cleared === "margin" ? "size" : "margin"]));
      } else {
        expect(other.value).toBe("");
      }
      fireEvent.focus(other);
      fireEvent.change(price, { target: { value: validPrice } });
      expect(input.value).toBe("");
      if (manualLeverage) {
        expect(Number(other.value)).toBe(Number(previous[cleared === "margin" ? "size" : "margin"]));
      } else {
        expect(other.value).toBe("");
      }
    }
  }
);

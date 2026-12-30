import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { ComponentProps, useCallback, useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { expandDecimals } from "lib/numbers";

import { TPSLInputRow } from "./TPSLInputRow";

beforeAll(() => {
  i18n.load("en", {});
  i18n.activate("en");
});

afterEach(cleanup);

const positionData = {
  sizeInTokens: expandDecimals(1, 18),
  positionSizeInTokens: expandDecimals(1, 18),
  collateralUsd: expandDecimals(10, 30),
  entryPrice: expandDecimals(100, 30),
  referencePrice: expandDecimals(100, 30),
  isLong: true,
  indexTokenDecimals: 18,
};

const shortPositionData = { ...positionData, isLong: false };

function renderRow(props: Partial<ComponentProps<typeof TPSLInputRow>> = {}) {
  const view = render(
    <I18nProvider i18n={i18n}>
      <TPSLInputRow
        type="takeProfit"
        priceValue=""
        onPriceChange={vi.fn()}
        positionData={positionData}
        variant="full"
        {...props}
      />
    </I18nProvider>
  );

  const inputs = view.getAllByRole("textbox") as HTMLInputElement[];

  return {
    view,
    priceInput: inputs[0],
    gainLossInput: inputs[1],
    estimatedPnlText: view.getByText("Est. PnL").nextElementSibling?.textContent ?? "",
  };
}

describe("TPSLInputRow", () => {
  it("keeps long derived percentages unchanged and contained within the PnL row", () => {
    const view = render(
      <I18nProvider i18n={i18n}>
        <TPSLInputRow
          type="takeProfit"
          priceValue="100000000000000000000"
          onPriceChange={vi.fn()}
          positionData={positionData}
        />
      </I18nProvider>
    );

    const inputs = view.getAllByRole("textbox") as HTMLInputElement[];

    expect(inputs[0].value).toBe("100000000000000000000");
    expect(inputs[1].value).toMatch(/^\d+(?:\.\d+)?$/);
    expect(inputs[1].value.length).toBeGreaterThan(6);
    expect(inputs[1].value).not.toBe("199.99");

    const estimatedPnlValue = view.getByText("Est. PnL").nextElementSibling;
    expect(estimatedPnlValue?.classList.contains("truncate")).toBe(true);
  });

  it("keeps prices calculated from long percentage inputs in plain decimal notation", () => {
    const onPriceChange = vi.fn();
    const view = render(
      <I18nProvider i18n={i18n}>
        <TPSLInputRow type="takeProfit" priceValue="100" onPriceChange={onPriceChange} positionData={positionData} />
      </I18nProvider>
    );

    const inputs = view.getAllByRole("textbox") as HTMLInputElement[];
    // the longest whole part an amount field takes (15 digits)
    fireEvent.change(inputs[1], { target: { value: "965986141746088" } });

    const calculatedPrice = onPriceChange.mock.calls[onPriceChange.mock.calls.length - 1][0];
    expect(calculatedPrice).toMatch(/^\d+(?:\.\d+)?$/);
    expect(calculatedPrice).not.toMatch(/[eE]/);
  });
});

describe("TPSLInputRow with a blocking price direction error", () => {
  const invalidDirectionCases = [
    {
      name: "a long TP price below the mark price",
      type: "takeProfit",
      positionData,
      priceValue: "90",
      priceError: "Set TP price above mark price",
    },
    {
      name: "a short TP price above the mark price",
      type: "takeProfit",
      positionData: shortPositionData,
      priceValue: "110",
      priceError: "Set TP price below mark price",
    },
    {
      name: "a long SL price above the mark price",
      type: "stopLoss",
      positionData,
      priceValue: "110",
      priceError: "Set SL price below mark price",
    },
    {
      name: "a short SL price below the mark price",
      type: "stopLoss",
      positionData: shortPositionData,
      priceValue: "90",
      priceError: "Set SL price above mark price",
    },
  ] as const;

  it.each(invalidDirectionCases)("hides the derived gain/loss and estimated PnL for $name", (testCase) => {
    const { priceInput, gainLossInput, estimatedPnlText } = renderRow({
      type: testCase.type,
      positionData: testCase.positionData,
      priceValue: testCase.priceValue,
      priceError: testCase.priceError,
    });

    expect(priceInput.className).toContain("text-red-text");
    expect(gainLossInput.value).toBe("");
    expect(gainLossInput.placeholder).toBe("-");
    expect(estimatedPnlText).toBe("-");
  });

  it("hides the derived values in the compact variant as well", () => {
    const { gainLossInput, estimatedPnlText } = renderRow({
      variant: "compact",
      priceValue: "90",
      priceError: "Set TP price above mark price",
    });

    expect(gainLossInput.value).toBe("");
    expect(gainLossInput.placeholder).toBe("Gain");
    expect(estimatedPnlText).toBe("-");
  });

  it("still derives a trigger price from a gain entered by the user", () => {
    const onPriceChange = vi.fn();
    const { view, gainLossInput } = renderRow({
      priceValue: "90",
      priceError: "Set TP price above mark price",
      onPriceChange,
    });

    fireEvent.change(gainLossInput, { target: { value: "50" } });

    expect(onPriceChange).toHaveBeenCalledWith("105", undefined);
    expect((view.getAllByRole("textbox")[1] as HTMLInputElement).value).toBe("50");
  });

  it("keeps the derived gain and estimated PnL for a valid take profit price", () => {
    const { gainLossInput, estimatedPnlText } = renderRow({ priceValue: "110" });

    expect(gainLossInput.value).toBe("100");
    expect(gainLossInput.placeholder).toBe("0");
    expect(estimatedPnlText).toContain("+");
    expect(estimatedPnlText).toContain("100.00%");
  });

  it("keeps the capped loss and estimated PnL for a beyond-liquidation warning", () => {
    const { gainLossInput, estimatedPnlText } = renderRow({
      type: "stopLoss",
      positionData: { ...positionData, liquidationPrice: expandDecimals(92, 30) },
      priceValue: "90",
      priceWarning: "This trigger price is beyond the current liquidation price.",
    });

    expect(gainLossInput.value).toBe("100");
    expect(gainLossInput.placeholder).toBe("0");
    expect(estimatedPnlText).toContain("-100.00%");
  });
});

type TradeboxRowProps = Omit<
  ComponentProps<typeof TPSLInputRow>,
  "priceValue" | "onPriceChange" | "existingOrderKey"
> & {
  existingOrder?: { key: string; price: string };
};

function TradeboxRow({ existingOrder, ...props }: TradeboxRowProps) {
  const [entry, setEntry] = useState<{ price: string; error?: string; orderKey?: string }>({ price: "" });
  const [shownOrder, setShownOrder] = useState(existingOrder);
  const handlePriceChange = useCallback((price: string, error?: string) => setEntry({ price, error }), []);

  if (existingOrder !== shownOrder) {
    setShownOrder(existingOrder);
    if (existingOrder) {
      setEntry({ price: existingOrder.price, orderKey: existingOrder.key });
    }
  }

  return (
    <>
      <TPSLInputRow
        {...props}
        priceValue={entry.price}
        priceError={props.priceError ?? entry.error}
        onPriceChange={handlePriceChange}
        existingOrderKey={entry.orderKey}
      />
      <output>{entry.error}</output>
    </>
  );
}

function renderTradeboxRow(props: TradeboxRowProps) {
  const view = render(
    <I18nProvider i18n={i18n}>
      <TradeboxRow {...props} />
    </I18nProvider>
  );
  const getInputs = () => view.getAllByRole("textbox") as HTMLInputElement[];

  return {
    priceInput: () => getInputs()[0],
    gainLossInput: () => getInputs()[1],
    typeGainLoss: (value: string) => fireEvent.change(getInputs()[1], { target: { value } }),
    switchUnit: (from: string, to: string) => {
      fireEvent.click(view.getByRole("button", { name: from }));
      fireEvent.click(view.getByRole("button", { name: to }));
    },
    read: () => ({
      price: getInputs()[0].value,
      gainLoss: getInputs()[1].value,
      error: view.getByRole("status").textContent,
    }),
    rerender: (nextProps: TradeboxRowProps) =>
      view.rerender(
        <I18nProvider i18n={i18n}>
          <TradeboxRow {...nextProps} />
        </I18nProvider>
      ),
  };
}

describe("TPSLInputRow after a switch between Long and Short", () => {
  it.each([
    {
      name: "keeps the Gain of a long TP price",
      type: "takeProfit",
      from: positionData,
      to: shortPositionData,
      typedPrice: "110",
      gainLossBefore: "100",
      expected: { price: "90", gainLoss: "100" },
    },
    {
      name: "keeps the Loss of a long SL price",
      type: "stopLoss",
      from: positionData,
      to: shortPositionData,
      typedPrice: "95",
      gainLossBefore: "50",
      expected: { price: "105", gainLoss: "50" },
    },
    {
      name: "keeps the $ Gain of a short TP price",
      type: "takeProfit",
      from: shortPositionData,
      to: positionData,
      typedPrice: "90",
      gainLossBefore: "10",
      defaultDisplayMode: "usd",
      expected: { price: "110", gainLoss: "10" },
    },
    {
      name: "keeps a TP price with an error as typed",
      type: "takeProfit",
      from: positionData,
      to: shortPositionData,
      typedPrice: "90",
      priceErrorBefore: "Set TP price above mark price",
      gainLossBefore: "",
      expected: { price: "90", gainLoss: "100" },
    },
    {
      name: "keeps a TP price without a position size as typed",
      type: "takeProfit",
      from: { ...positionData, sizeInTokens: 0n },
      to: { ...shortPositionData, sizeInTokens: 0n },
      typedPrice: "110",
      gainLossBefore: "",
      expected: { price: "110", gainLoss: "" },
    },
    {
      name: "keeps a long TP price as typed when a short cannot reach its Gain",
      type: "takeProfit",
      from: positionData,
      to: shortPositionData,
      typedPrice: "250",
      gainLossBefore: "1500",
      expected: { price: "250", gainLoss: "100" },
    },
  ] as const)("$name PRO-4416", ({ type, from, to, typedPrice, gainLossBefore, expected, ...testCase }) => {
    const defaultDisplayMode = "defaultDisplayMode" in testCase ? testCase.defaultDisplayMode : undefined;
    const priceErrorBefore = "priceErrorBefore" in testCase ? testCase.priceErrorBefore : undefined;
    const row = renderTradeboxRow({ type, positionData: from, carryOverKey: "BTC:long", defaultDisplayMode });

    fireEvent.change(row.priceInput(), { target: { value: typedPrice } });
    row.rerender({
      type,
      positionData: from,
      carryOverKey: "BTC:long",
      defaultDisplayMode,
      priceError: priceErrorBefore,
    });
    expect(row.gainLossInput().value).toBe(gainLossBefore);

    row.rerender({ type, positionData: to, carryOverKey: "BTC:short", defaultDisplayMode });

    expect({ price: row.priceInput().value, gainLoss: row.gainLossInput().value }).toEqual(expected);
  });

  it("shows an existing order instead of a typed Gain once the row is filled from it PRO-4416", () => {
    const row = renderTradeboxRow({ type: "takeProfit", positionData, carryOverKey: "BTC:long" });

    fireEvent.change(row.gainLossInput(), { target: { value: "50" } });
    expect(row.priceInput().value).toBe("105");

    const existingOrder = { key: "0xorder", price: "120" };
    row.rerender({ type: "takeProfit", positionData, carryOverKey: "BTC:long", existingOrder });
    row.rerender({
      type: "takeProfit",
      positionData: { ...positionData, entryPrice: expandDecimals(101, 30) },
      carryOverKey: "BTC:long",
      existingOrder,
    });

    expect({ price: row.priceInput().value, gainLoss: row.gainLossInput().value }).toEqual({
      price: "120",
      gainLoss: "190",
    });
  });
});

describe("TPSLInputRow with a typed Gain or Loss that no price gives", () => {
  const long = { ...positionData, liquidationPrice: expandDecimals(92, 30) };
  const short = { ...shortPositionData, liquidationPrice: expandDecimals(108, 30) };
  const indexTokenCollateral = { collateralAmountInIndexTokens: expandDecimals(1, 17) };

  it.each([
    { name: "a long SL", type: "stopLoss", data: long },
    { name: "a short TP", type: "takeProfit", data: short },
    { name: "a short SL with index token collateral", type: "stopLoss", data: { ...short, ...indexTokenCollateral } },
    { name: "a long TP with index token collateral", type: "takeProfit", data: { ...long, ...indexTokenCollateral } },
  ] as const)("drops the price of the previous digit for $name TRD-445", ({ type, data }) => {
    const row = renderTradeboxRow({ type, positionData: data });
    const error = type === "stopLoss" ? "Max loss exceeded" : "Max gain exceeded";

    row.typeGainLoss("5");
    expect(row.read()).toEqual({ price: expect.stringMatching(/\d/), gainLoss: "5", error: "" });
    row.typeGainLoss("5000");
    expect(row.read()).toEqual({ price: "", gainLoss: "5000", error });
    row.typeGainLoss("");
    expect(row.read()).toEqual({ price: "", gainLoss: "", error: "" });

    for (const [gainLoss, nextError] of [
      ["", ""],
      ["0", "Enter an amount"],
      ["0.001", "Enter an amount"],
      ["9".repeat(70), error],
    ]) {
      row.typeGainLoss("5");
      row.typeGainLoss(gainLoss);
      expect(row.read()).toEqual({ price: "", gainLoss, error: nextError });
    }
  });

  it.each([
    { side: "long", mode: "percentage", loss: "80", price: "92.08", reachableLoss: "79", reachablePrice: "92.1" },
    { side: "long", mode: "usd", loss: "8", price: "92", reachableLoss: "7.9", reachablePrice: "92.1" },
    { side: "short", mode: "percentage", loss: "80", price: "107.92", reachableLoss: "79", reachablePrice: "107.9" },
    { side: "short", mode: "usd", loss: "8", price: "108", reachableLoss: "7.9", reachablePrice: "107.9" },
  ] as const)("reports a $mode loss beyond liquidation only for a partial $side close TRD-445", (testCase) => {
    const fullClose = {
      type: "stopLoss",
      defaultDisplayMode: testCase.mode,
      positionData: testCase.side === "long" ? long : short,
    } as const;
    const partialClose = {
      ...fullClose,
      positionData: { ...fullClose.positionData, positionSizeInTokens: expandDecimals(2, 18) },
    };
    const row = renderTradeboxRow(fullClose);

    row.typeGainLoss(testCase.loss);
    expect(row.read()).toEqual({ price: testCase.price, gainLoss: testCase.loss, error: "" });
    row.rerender(partialClose);
    expect(row.read()).toEqual({ price: "", gainLoss: testCase.loss, error: "Max loss exceeded" });
    row.typeGainLoss(testCase.reachableLoss);
    expect(row.read()).toEqual({ price: testCase.reachablePrice, gainLoss: testCase.reachableLoss, error: "" });
  });
});

describe("target-price collateral when changing gain/loss units", () => {
  it("keeps the typed Loss, or its price when the Loss rounds to 0 in the other unit TRD-445", () => {
    const row = renderTradeboxRow({ type: "stopLoss", positionData });

    row.typeGainLoss("0.04");
    row.switchUnit("%", "$");
    expect(row.read()).toEqual({ price: "99.996", gainLoss: "0.00", error: "" });
    row.switchUnit("$", "%");
    expect(row.read()).toEqual({ price: "99.996", gainLoss: "0.04", error: "" });

    row.typeGainLoss("2000");
    row.switchUnit("%", "$");
    expect(row.read()).toEqual({ price: "", gainLoss: "200", error: "Max loss exceeded" });
    row.switchUnit("$", "%");
    expect(row.read()).toEqual({ price: "", gainLoss: "2000", error: "Max loss exceeded" });

    row.typeGainLoss("0");
    row.switchUnit("%", "$");
    expect(row.read()).toEqual({ price: "", gainLoss: "", error: "" });

    row.typeGainLoss("20");
    row.switchUnit("$", "%");
    expect(row.read()).toEqual({ price: "80", gainLoss: "200", error: "" });
    row.rerender({ type: "stopLoss", positionData: { ...positionData, collateralUsd: expandDecimals(20, 30) } });
    expect(row.read()).toEqual({ price: "60", gainLoss: "200", error: "" });
  });

  it.each([
    { from: "%", to: "$", loss: "100", price: "92.08", shownLoss: "7.92", nextPrice: "96.04", collateral: {} },
    { from: "$", to: "%", loss: "9", price: "91", shownLoss: "90", nextPrice: "77.5", collateral: {} },
    {
      from: "%",
      to: "$",
      loss: "5000",
      price: "92.08",
      shownLoss: "7.92",
      nextPrice: "96.04",
      collateral: { collateralAmountInIndexTokens: expandDecimals(1, 17) },
    },
  ] as const)(
    "stops a Loss of $loss in $from at liquidation after a unit switch, then keeps the shown Loss TRD-445",
    (testCase) => {
      const data = { ...positionData, liquidationPrice: expandDecimals(92, 30), ...testCase.collateral };
      const row = renderTradeboxRow({
        type: "stopLoss",
        defaultDisplayMode: testCase.from === "%" ? "percentage" : "usd",
        positionData: data,
      });

      row.typeGainLoss(testCase.loss);
      expect(row.read()).toEqual({ price: testCase.price, gainLoss: testCase.loss, error: "" });
      row.switchUnit(testCase.from, testCase.to);
      expect(row.read()).toEqual({ price: "92.08", gainLoss: testCase.shownLoss, error: "" });

      row.rerender({
        type: "stopLoss",
        positionData: {
          ...data,
          sizeInTokens: expandDecimals(2, 18),
          positionSizeInTokens: expandDecimals(2, 18),
          collateralUsd: expandDecimals(50, 30),
          liquidationPrice: expandDecimals(77, 30),
        },
      });
      expect(row.read()).toEqual({ price: testCase.nextPrice, gainLoss: testCase.shownLoss, error: "" });
    }
  );

  const cases = (
    [
      { isLong: true, type: "takeProfit", collateral: 20, price: "125", pnl: "25" },
      { isLong: false, type: "takeProfit", collateral: 25, price: "80", pnl: "20" },
      { isLong: true, type: "stopLoss", collateral: 25, price: "80", pnl: "20" },
      { isLong: false, type: "stopLoss", collateral: 20, price: "125", pnl: "25" },
    ] as const
  ).map(({ isLong, collateral, ...testCase }) => ({
    ...testCase,
    targetPosition: {
      ...positionData,
      isLong,
      collateralUsd: expandDecimals(collateral, 30),
      collateralAmountInIndexTokens: expandDecimals(collateral, 16),
    },
  }));

  it("preserves the trigger price when switching typed gain/loss between percent and USD FESOL-19", () => {
    for (const { type, price, pnl, targetPosition } of cases) {
      const view = render(
        <I18nProvider i18n={i18n}>
          <TradeboxRow type={type} positionData={targetPosition} />
        </I18nProvider>
      );
      const inputs = () => view.getAllByRole("textbox") as HTMLInputElement[];
      fireEvent.change(inputs()[1], { target: { value: "100" } });
      expect(inputs()[0].value).toBe(price);
      fireEvent.click(view.getByRole("button", { name: "%" }));
      fireEvent.click(view.getByRole("button", { name: "$" }));
      expect(inputs()[1].value).toBe(pnl);
      expect(inputs()[0].value).toBe(price);
      fireEvent.click(view.getByRole("button", { name: "$" }));
      fireEvent.click(view.getByRole("button", { name: "%" }));
      expect(inputs()[1].value).toBe("100");
      expect(inputs()[0].value).toBe(price);
      cleanup();
    }
  });
});

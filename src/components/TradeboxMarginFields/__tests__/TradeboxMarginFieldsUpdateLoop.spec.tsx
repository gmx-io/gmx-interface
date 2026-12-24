import { ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot, Root } from "react-dom/client";
import { act } from "react-dom/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  selectTradeboxIncreasePositionAmounts,
  selectTradeboxState,
} from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import { StateCtx, useSelector } from "context/SyntheticsStateContext/utils";
import type { TypedSizeUsd } from "domain/synthetics/trade/useTradeboxState";
import { createMockMarketInfo } from "domain/testUtils/mockMarketInfo";
import {
  createMockSyntheticsState,
  type MockSyntheticsStateOverrides,
  noop,
} from "domain/testUtils/mockSyntheticsState";
import { ETH_ADDRESS, ETH_TOKEN, USDC_ADDRESS, USDC_TOKEN } from "domain/testUtils/mockTokens";
import { expandDecimals, formatAmountFree } from "lib/numbers";
import { useSafeState } from "lib/useSafeState";
import type { TokenData } from "sdk/utils/tokens/types";

import { TradeboxMarginFields } from "../TradeboxMarginFields";

vi.mock("../MarginField", () => ({ MarginField: () => null }));
vi.mock("../PriceField", () => ({ PriceField: () => null }));
vi.mock("../MarginPercentageSlider", () => ({
  MarginPercentageSlider: ({ onChange }: { onChange: typeof moveSlider }) => {
    moveSlider = onChange;
    return null;
  },
}));
vi.mock("../SizeField", () => ({
  SizeField: ({ inputValue }: { inputValue: string }) => <output data-testid="size">{inputValue}</output>,
}));

type StoreApi = {
  setEthPrice: (price: bigint) => void;
  replayOptionsUpdate: () => void;
  setToTokenInputValue: (value: string) => void;
  setIsFieldsMounted: (isMounted: boolean) => void;
  setOverrides: (overrides: MockSyntheticsStateOverrides) => void;
};

let typedSizeUsdWrites = 0;
let storeTypedSizeUsd: TypedSizeUsd | undefined;
let storeRenders = 0;
let moveSlider: (percentage: number) => void;

// Like SyntheticsStateContextProvider: the trade box state reaches the fields through use-context-selector one commit
// after the store renders, and every store render hands out new useSafeState setters.
function Store({ apiRef, children }: { apiRef: { current?: StoreApi }; children: ReactNode }) {
  // act never returns from a loop of passive effects, so the loop has to fail here
  if (++storeRenders > 50) throw new Error("The trade box keeps re-rendering");

  const [fromTokenInputValue, setFromTokenInputValue] = useSafeState("1250");
  const [toTokenInputValue, setToTokenInputValue] = useSafeState("12.5");
  const [focusedInput, setFocusedInput] = useState<"from" | "to">("to");
  const [typedSizeUsd, setTypedSizeUsd] = useState<TypedSizeUsd | undefined>({
    sizeInputValue: "25000",
    toTokenInputValue: "12.5",
  });
  const [ethPrice, setEthPrice] = useState(2000n);
  const [isFieldsMounted, setIsFieldsMounted] = useState(true);
  const [overrides, setOverrides] = useState<MockSyntheticsStateOverrides>();
  // eslint-disable-next-line react/hook-use-state
  const [, setOptions] = useState({ fallbacks: 0, clicks: 0 });

  const writeTypedSizeUsd = useCallback((value: Parameters<typeof setTypedSizeUsd>[0]) => {
    typedSizeUsdWrites += 1;
    setTypedSizeUsd(value);
  }, []);

  const tokensData = useMemo(
    () => ({
      [USDC_ADDRESS]: USDC_TOKEN,
      [ETH_ADDRESS]: {
        ...ETH_TOKEN,
        prices: { minPrice: expandDecimals(ethPrice, 30), maxPrice: expandDecimals(ethPrice, 30) },
      } as TokenData,
    }),
    [ethPrice]
  );

  storeTypedSizeUsd = typedSizeUsd;

  const state = createMockSyntheticsState({
    fromTokenInputValue,
    toTokenInputValue,
    focusedInput,
    typedSizeUsd,
    setTypedSizeUsd: writeTypedSizeUsd,
    tokensData,
    ...overrides,
  });
  Object.assign(state.tradebox, { setFromTokenInputValue, setToTokenInputValue, setFocusedInput });

  apiRef.current = {
    setEthPrice,
    // A click that changes trade options while an effect's update to them waits in the default lane: React replays the
    // click's updater from the older base state on every store render, so each render yields a new options object.
    replayOptionsUpdate: () => {
      setOptions((prev) => ({ ...prev, fallbacks: prev.fallbacks + 1 }));
      flushSync(() => setOptions((prev) => ({ ...prev, clicks: prev.clicks + 1 })));
    },
    setToTokenInputValue,
    setIsFieldsMounted,
    setOverrides,
  };

  return <StateCtx.Provider value={state}>{isFieldsMounted && children}</StateCtx.Provider>;
}

function TradeBoxFields() {
  const { fromTokenInputValue, setFromTokenInputValue, toTokenInputValue, setToTokenInputValue, setFocusedInput } =
    useSelector(selectTradeboxState);
  const increaseAmounts = useSelector(selectTradeboxIncreasePositionAmounts);

  const setFromValue = useCallback((value: string) => setFromTokenInputValue(value), [setFromTokenInputValue]);
  const setToValue = useCallback((value: string) => setToTokenInputValue(value), [setToTokenInputValue]);

  // Like updateInputAmounts in TradeBox while the margin leads
  useEffect(() => {
    if (!increaseAmounts) return;
    const { indexTokenAmount } = increaseAmounts;
    setToValue(indexTokenAmount > 0n ? formatAmountFree(indexTokenAmount, ETH_TOKEN.decimals) : "");
  }, [increaseAmounts, setToValue]);

  return (
    <>
      <output data-testid="to-value">{toTokenInputValue}</output>
      <TradeboxMarginFields
        maxAvailableAmount={expandDecimals(10000, 6)}
        onSelectFromTokenAddress={noop}
        fromTokenInputValue={fromTokenInputValue}
        setFromTokenInputValue={setFromValue}
        setFocusedInput={setFocusedInput}
        toTokenInputValue={toTokenInputValue}
        setToTokenInputValue={setToValue}
      />
    </>
  );
}

const apiRef: { current?: StoreApi } = {};
let container: HTMLDivElement;
let root: Root;

const getText = (testId: string) => container.querySelector(`[data-testid="${testId}"]`)?.textContent;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  typedSizeUsdWrites = 0;
  storeRenders = 0;
  container = document.createElement("div");
  document.body.appendChild(container);
  // Not RTL render: it mounts a legacy root, where every update is sync and none can wait in a lower lane
  root = createRoot(container);
  act(() => {
    root.render(
      <Store apiRef={apiRef}>
        <TradeBoxFields />
      </Store>
    );
  });
  typedSizeUsdWrites = 0;
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("TradeboxMarginFields typed USD size sync", () => {
  it("settles when a trade box render replays a pending update TRD-284", () => {
    let error: unknown;
    try {
      act(() => apiRef.current!.replayOptionsUpdate());
    } catch (e) {
      error = e;
    }

    expect(error).toBeUndefined();
    expect(typedSizeUsdWrites).toBe(0);
    expect(getText("size")).toBe("25000");
    expect(getText("to-value")).toBe("12.5");
  });

  it("re-prices the typed USD size with a single write on a price move TRD-284", () => {
    act(() => apiRef.current!.setEthPrice(2001n));

    expect(typedSizeUsdWrites).toBe(1);
    expect(getText("size")).toBe("25000");
    expect(getText("to-value")).toBe("12.49375312");
  });

  it("clears a kept typed USD size its token amount no longer matches after a remount TRD-284", () => {
    act(() => {
      apiRef.current!.setIsFieldsMounted(false);
      apiRef.current!.setToTokenInputValue("12.4");
    });
    act(() => apiRef.current!.setIsFieldsMounted(true));

    expect(storeTypedSizeUsd).toBeUndefined();
    expect(getText("size")).toBe("24800.00");
  });
});

describe("TradeboxMarginFields size slider sync", () => {
  it.each([
    { network: "EVM", tradeMath: undefined },
    { network: "Solana", tradeMath: "gmsol" as const },
  ])("settles at every percentage on $network TRD-296", ({ tradeMath }) => {
    act(() =>
      apiRef.current!.setOverrides({
        isLeverageSliderEnabled: false,
        marketInfo: createMockMarketInfo(undefined, { tradeMath }),
        focusedInput: "from",
        // With this margin the unrounded Solana fee flipped the size back and forth at 78%
        fromTokenInputValue: "10",
      })
    );

    act(() => moveSlider(100));
    const maxSize = Number(getText("to-value"));

    for (let percentage = 99; percentage >= 0; percentage -= 1) {
      storeRenders = 0;
      act(() => moveSlider(percentage));
      expect(Number(getText("to-value"))).toBeCloseTo((maxSize * percentage) / 100, 7);
    }

    expect(getText("size")).toBe("");
    expect(getText("to-value")).toBe("");
  });
});

import { EnhancedSelector, createSelectionContext } from "@taskworld.com/rereselect";
import { useCallback } from "react";
import { Selector, createSelector as createSelectorCommon } from "reselect";
import { createContext, useContextSelector } from "use-context-selector";

import type { OrderOption } from "domain/synthetics/trade/usePositionSellerState";
import { LRUCache } from "sdk/utils/LruCache";
import type { BatchOrderTxnParams } from "sdk/utils/orderTransactions";
import type { ExternalSwapQuote, TradeMode, TradeType } from "sdk/utils/trade/types";

import type { SyntheticsState } from "./SyntheticsStateContextProvider";

const context = createSelectionContext<SyntheticsState>();
export const createSelector = context.makeSelector;

export const PER_ORDER_SELECTOR_CACHE_SIZE = 100;

export function createSelectorFactory<SelectionResult, Args extends SupportedArg[]>(
  factory: (...args: Args) => CachedSelector<SelectionResult>,
  cacheSize = 20
): (...args: Args) => CachedSelector<SelectionResult> {
  const cache = new LRUCache<CachedSelector<SelectionResult>>(cacheSize);

  return (...args: Args) => {
    const key = getKeyForArgs(...args);

    if (cache.has(key)) {
      const selector = cache.get(key);
      if (!selector) throw new Error("Selector is undefined");
      return selector;
    }

    const selector = factory(...args);
    cache.set(key, selector);

    return selector;
  };
}

// nested objects (e.g. an external swap quote) would all stringify to "[object Object]", so they are keyed by identity
const nestedObjectKeys = new WeakMap<object, number>();
let lastNestedObjectKey = 0;

function getNestedValueKey(value: unknown) {
  if (typeof value !== "object" || value === null) return value;

  let key = nestedObjectKeys.get(value);
  if (key === undefined) {
    key = ++lastNestedObjectKey;
    nestedObjectKeys.set(value, key);
  }
  return `#${key}`;
}

function getKeyForArgs(...args: SupportedArg[]) {
  return args
    .map((arg) =>
      typeof arg === "object" && arg
        ? Object.entries(arg)
            .map(([k, v]) => `${k}=${getNestedValueKey(v)}`)
            .join(";")
        : arg
    )
    .join(",");
}

/**
 * @deprecated use createSelector instead
 */
export const createSelectorDeprecated = createSelectorCommon.withTypes<SyntheticsState>();

type Arg =
  | boolean
  | string
  | undefined
  | null
  | number
  | TradeMode
  | TradeType
  | OrderOption
  | bigint
  | ExternalSwapQuote
  | BatchOrderTxnParams;

export type SupportedArg = Arg | Record<string, Arg>;

export type CachedSelector<T> = EnhancedSelector<SyntheticsState, T> | Selector<SyntheticsState, T>;

function useSyntheticsStateSelector<Selected>(selector: (s: SyntheticsState) => Selected) {
  const nullableSelector = useCallback(
    (value: SyntheticsState | null) => {
      if (!value) {
        throw new Error("Used useSyntheticsStateSelector outside of SyntheticsStateContextProvider");
      }

      return selector(value);
    },
    [selector]
  );

  return useContextSelector(StateCtx, nullableSelector) as Selected;
}

export const useSelector = useSyntheticsStateSelector;

export function useCalcSelector() {
  return useCallback(function useCalcSelector<Selected>(selector: (state: SyntheticsState) => Selected) {
    if (!latestStateRef.current) throw new Error("Used calcSelector outside of SyntheticsStateContextProvider");
    return selector(latestStateRef.current);
  }, []);
}
export const StateCtx = createContext<SyntheticsState | null>(null);

export const latestStateRef: { current: SyntheticsState | null } = { current: null };

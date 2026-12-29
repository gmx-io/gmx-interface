import { Dispatch, SetStateAction, useCallback, useEffect, useMemo } from "react";

import { USD_DECIMALS } from "config/factors";
import {
  selectOrdersInfoData,
  selectPositionsInfoData,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import { selectSelectedMarketVisualMultiplier } from "context/SyntheticsStateContext/selectors/statsSelectors";
import { selectTradeboxSelectedPositionKey } from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import {
  makeSelectTradeboxSidecarOrdersEntriesIsUntouched,
  makeSelectTradeboxSidecarOrdersState,
  makeSelectTradeboxSidecarOrdersTotalPercentage,
  selectTradeboxSidecarEntriesSetIsUntouched,
  selectTradeboxSidecarOrdersTotalSizeUsd,
} from "context/SyntheticsStateContext/selectors/tradeboxSelectors/selectTradeboxSidecarOrders";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { usePrevious } from "lib/usePrevious";
import { bigMath } from "sdk/utils/bigmath";

import { EntryField, GroupPrefix, InitialEntry, SidecarOrderEntryBase, SidecarOrderEntryGroupBase } from "./types";
import {
  MAX_PERCENTAGE,
  PERCENTAGE_DECIMALS,
  getCarriedOverEntries,
  getDefaultEntry,
  getDefaultEntryField,
  getFullPositionOrders,
  hidePrice,
  isTypedEntry,
  isTypedStopOutdated,
  showHiddenPrice,
} from "./utils";

export function useSidecarOrdersGroup<T extends SidecarOrderEntryBase>({
  prefix,
  errorHandler,
  initialEntries,
  canAddEntry = true,
  enablePercentage = true,
}: {
  prefix: GroupPrefix;
  errorHandler: (entry: T) => T;
  initialEntries?: InitialEntry[];
  canAddEntry?: boolean;
  enablePercentage?: boolean;
}): SidecarOrderEntryGroupBase<T> {
  const isUntouched = useSelector(makeSelectTradeboxSidecarOrdersEntriesIsUntouched(prefix));
  const setIsUntouched = useSelector(selectTradeboxSidecarEntriesSetIsUntouched);
  const totalPositionSizeUsd = useSelector(selectTradeboxSidecarOrdersTotalSizeUsd);
  const positionKey = useSelector(selectTradeboxSelectedPositionKey);
  const orders = useSelector(selectOrdersInfoData);
  const previousOrders = usePrevious(orders);
  const positions = useSelector(selectPositionsInfoData);
  const fullOrders = useMemo(
    () => (orders && positions ? getFullPositionOrders(prefix, orders, positions) : undefined),
    [prefix, orders, positions]
  );

  const visualMultiplier = useSelector(selectSelectedMarketVisualMultiplier);

  const getPercentageBySizeUsd = useCallback(
    (sizeUsd: bigint | null) => {
      if (
        sizeUsd === undefined ||
        sizeUsd === null ||
        totalPositionSizeUsd === undefined ||
        totalPositionSizeUsd <= 0
      ) {
        return null;
      }

      return bigMath.mulDiv(sizeUsd, MAX_PERCENTAGE, totalPositionSizeUsd);
    },
    [totalPositionSizeUsd]
  );

  const getSizeUsdByPercentage = useCallback(
    (percentage: bigint | null) => {
      if (
        percentage === undefined ||
        percentage === null ||
        percentage === 0n ||
        totalPositionSizeUsd === undefined ||
        totalPositionSizeUsd <= 0
      ) {
        return null;
      }

      return bigMath.mulDiv(totalPositionSizeUsd, percentage, MAX_PERCENTAGE);
    },
    [totalPositionSizeUsd]
  );

  const recalculateEntryByField = useCallback(
    (entry: SidecarOrderEntryBase, field: "sizeUsd" | "percentage" | "price", nextField?: Partial<EntryField>) => {
      let { sizeUsd, percentage, price } = entry;

      if (field === "sizeUsd") {
        if (prefix !== "limit" && entry.order && totalPositionSizeUsd !== undefined) {
          sizeUsd = getDefaultEntryField(USD_DECIMALS, {
            value: bigMath.min(entry.order.sizeDeltaUsd, totalPositionSizeUsd),
          });
        }
        percentage = getDefaultEntryField(PERCENTAGE_DECIMALS, {
          value: getPercentageBySizeUsd(sizeUsd.value),
        });
      } else if (field === "percentage") {
        if (nextField) {
          percentage = getDefaultEntryField(PERCENTAGE_DECIMALS, nextField);
        }
        sizeUsd = getDefaultEntryField(USD_DECIMALS, {
          value: getSizeUsdByPercentage(percentage.value),
        });
      } else if (field === "price") {
        if (nextField) {
          price = getDefaultEntryField(USD_DECIMALS, nextField, visualMultiplier);
        }
      }

      return { ...entry, sizeUsd, percentage, price } as T;
    },
    [getPercentageBySizeUsd, getSizeUsdByPercentage, visualMultiplier, prefix, totalPositionSizeUsd]
  );

  const initialState = useMemo(() => {
    if (initialEntries?.length) {
      return initialEntries.map((entry) => {
        const mode = entry.mode ?? "keepSize";
        const initialEntry = getDefaultEntry(prefix, { ...entry, mode });
        const calculatedEntry = recalculateEntryByField(initialEntry, mode === "keepSize" ? "sizeUsd" : "percentage");
        return errorHandler(calculatedEntry);
      });
    }

    return [errorHandler(getDefaultEntry(prefix, { mode: enablePercentage ? "fitPercentage" : "keepSize" }))];
  }, [initialEntries, prefix, enablePercentage, errorHandler, recalculateEntryByField]);

  const ordersState = useSelector(makeSelectTradeboxSidecarOrdersState(prefix));

  const [entries, setEntries] = ordersState as any as [T[], Dispatch<SetStateAction<T[]>>];

  useEffect(() => {
    if (isUntouched) {
      setIsUntouched(prefix, false);
      setEntries(initialState);
    }
  }, [initialState, setEntries, isUntouched, setIsUntouched, prefix]);

  useEffect(() => {
    setEntries((prevEntries) => prevEntries.map((entry) => errorHandler(entry)));
  }, [errorHandler, setEntries]);

  const totalPercentage = useSelector(makeSelectTradeboxSidecarOrdersTotalPercentage(prefix));

  const clampEntryPercentage = useCallback(
    (entries: SidecarOrderEntryBase[], entry: T) => {
      if (entry.mode !== "fitPercentage") return entry;

      const totalPercentageExcludingCurrent = entries
        .filter((ent) => ent.txnType !== "cancel")
        .reduce((total, ent) => total + (ent.id !== entry.id && ent.percentage?.value ? ent.percentage.value : 0n), 0n);

      const remainingPercentage =
        MAX_PERCENTAGE > totalPercentageExcludingCurrent ? MAX_PERCENTAGE - totalPercentageExcludingCurrent : 0n;

      return recalculateEntryByField(entry, "percentage", { value: remainingPercentage });
    },
    [recalculateEntryByField]
  );

  const addEntry = useCallback(() => {
    const leftPercentage = MAX_PERCENTAGE - totalPercentage;

    if (leftPercentage > 0) {
      setIsUntouched(prefix, false);
      setEntries((prevEntries) => [
        ...prevEntries,
        recalculateEntryByField(
          getDefaultEntry<T>(prefix, {
            mode: enablePercentage ? "fitPercentage" : "keepSize",
          }),
          "percentage",
          { value: leftPercentage }
        ),
      ]);
    }
  }, [totalPercentage, enablePercentage, prefix, setEntries, recalculateEntryByField, setIsUntouched]);

  const updateEntry = useCallback(
    (id: string, field: "price", value: string, error?: string) => {
      setIsUntouched(prefix, false);
      setEntries((prevEntries) => {
        return prevEntries.map((prevEntry) => {
          if (prevEntry.id !== id) {
            return prevEntry;
          }

          const entry = showHiddenPrice(prevEntry);

          entry.txnType = entry.order ? "update" : "create";

          const recalculatedEntry = recalculateEntryByField(entry, field, { input: value, error });

          const clampedEntry = enablePercentage
            ? clampEntryPercentage(prevEntries, recalculatedEntry)
            : recalculatedEntry;

          return prevEntry.hiddenPrice ? hidePrice(clampedEntry as T) : errorHandler(clampedEntry as T);
        });
      });
    },
    [enablePercentage, clampEntryPercentage, setEntries, recalculateEntryByField, errorHandler, prefix, setIsUntouched]
  );

  const reset = useCallback(() => {
    setEntries(initialState);
    setIsUntouched(prefix, true);
  }, [initialState, setEntries, setIsUntouched, prefix]);

  const hasPosition = positionKey !== undefined && positions?.[positionKey] !== undefined;
  const isOutdated = useCallback(
    ({ typedWith, outdatedAt }: SidecarOrderEntryBase) =>
      isTypedStopOutdated({ prefix, typedWith, outdatedAt, positionKey, hasPosition, orders, fullOrders }),
    [hasPosition, prefix, positionKey, orders, fullOrders]
  );

  const carryOver = useCallback(
    ({ keepTypedPrice }: { keepTypedPrice: boolean }) => {
      setEntries((prevEntries) =>
        getCarriedOverEntries({
          entries: prevEntries,
          initialEntries: initialState,
          keepTypedPrice,
          isOutdated,
          positionKey,
          orders,
          previousOrders,
          isReloading: !fullOrders,
        }).map((entry) =>
          errorHandler(recalculateEntryByField(entry, entry.mode === "keepSize" ? "sizeUsd" : "percentage"))
        )
      );
      setIsUntouched(prefix, false);
    },
    [
      errorHandler,
      initialState,
      isOutdated,
      recalculateEntryByField,
      setEntries,
      setIsUntouched,
      prefix,
      positionKey,
      orders,
      previousOrders,
      fullOrders,
    ]
  );

  const shouldCarryOver = entries.some((entry) =>
    entry.hiddenPrice ? entry.typedAt === positionKey || !isOutdated(entry) : isOutdated(entry)
  );
  useEffect(() => {
    if (shouldCarryOver) carryOver({ keepTypedPrice: true });
  }, [shouldCarryOver, carryOver]);

  const markTyped = useCallback(
    (id: string) => {
      setIsUntouched(prefix, false);
      // While the positions reload, a "close all" order is still known to be full by its size
      const typedWith = orders && { orders, fullOrders: fullOrders ?? getFullPositionOrders(prefix, orders, {}) };
      setEntries((prevEntries) =>
        prevEntries.map((entry) =>
          entry.id === id
            ? { ...entry, typedWith, typedAt: positionKey, outdatedAt: undefined, hiddenPrice: undefined }
            : entry
        )
      );
    },
    [orders, fullOrders, prefix, positionKey, setEntries, setIsUntouched]
  );

  const isMissingFullOrder = useCallback(
    (entry: SidecarOrderEntryBase) => {
      if (!fullOrders) return false;
      if (!entry.typedWith) return isTypedEntry(entry);
      const seen = entry.typedWith.fullOrders;
      return Object.keys(fullOrders).some((key) => !seen[key]);
    },
    [fullOrders]
  );
  const hasEntryMissingFullOrder = entries.some(isMissingFullOrder);
  useEffect(() => {
    if (!hasEntryMissingFullOrder || !orders) return;
    setEntries((prevEntries) =>
      prevEntries.map((entry) => {
        if (!isMissingFullOrder(entry)) return entry;
        const { typedWith } = entry;
        return {
          ...entry,
          typedWith: { orders: typedWith?.orders ?? orders, fullOrders: { ...typedWith?.fullOrders, ...fullOrders } },
        };
      })
    );
  }, [hasEntryMissingFullOrder, isMissingFullOrder, orders, fullOrders, setEntries]);

  const deleteEntry = useCallback(
    (id: string) => {
      setIsUntouched(prefix, false);
      setEntries((prevEntries) => {
        const isLastEntry = prevEntries.filter((entry) => entry.txnType !== "cancel").length <= 1;

        return prevEntries.reduce<T[]>((acc, entry) => {
          if (entry.id === id) {
            if (entry.order) {
              acc.push({
                ...entry,
                txnType: "cancel",
              } as T);
            }

            if (isLastEntry && canAddEntry) {
              acc.push(getDefaultEntry(prefix, { mode: enablePercentage ? "fitPercentage" : "keepSize" }));
            }

            return acc;
          }

          acc.push(entry as T);
          return acc;
        }, []);
      });
    },
    [prefix, canAddEntry, enablePercentage, setEntries, setIsUntouched]
  );

  const prevTotalPositionSizeUsd = usePrevious(totalPositionSizeUsd);
  useEffect(() => {
    if (
      enablePercentage &&
      totalPositionSizeUsd !== undefined &&
      totalPositionSizeUsd != (prevTotalPositionSizeUsd ?? 0n)
    ) {
      setEntries((prevEntries) => {
        const recalculatedEntries = prevEntries.map((entry) => {
          if (entry.txnType === "cancel") return entry;

          if (entry.mode === "keepSize") {
            return recalculateEntryByField(entry, "sizeUsd");
          } else {
            return recalculateEntryByField(entry, "percentage");
          }
        });

        const clampedEntries = recalculatedEntries.map((entry) => {
          if (entry.txnType === "cancel" || entry.mode === "keepSize") return entry;
          return clampEntryPercentage(recalculatedEntries, entry);
        });

        return clampedEntries;
      });
    }
  }, [
    enablePercentage,
    prevTotalPositionSizeUsd,
    totalPositionSizeUsd,
    clampEntryPercentage,
    setEntries,
    recalculateEntryByField,
  ]);

  return {
    entries,
    addEntry,
    updateEntry,
    deleteEntry,
    markTyped,
    reset,
    carryOver,
    canAddEntry,
    allowAddEntry: canAddEntry && totalPercentage < MAX_PERCENTAGE,
  };
}

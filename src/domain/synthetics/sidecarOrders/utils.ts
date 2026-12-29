import { t } from "@lingui/macro";
import pickBy from "lodash/pickBy";
import union from "lodash/union";
import uniqueId from "lodash/uniqueId";

import { USD_DECIMALS } from "config/factors";
import {
  DecreasePositionSwapType,
  getOrderPositionKey,
  isLimitDecreaseOrderType,
  isStopLossOrderType,
  isTwapOrder,
  type OrderInfo,
  type OrdersInfoData,
  PositionOrderInfo,
} from "domain/synthetics/orders";
import type { PositionInfo, PositionsInfoData } from "domain/synthetics/positions";
import {
  FULL_POSITION_CLOSE_SIZE_DELTA_USD,
  getTpSlLiqPriceWarning,
  isFullPositionCloseSizeDeltaUsd,
} from "domain/tpsl/utils";
import { calculateDisplayDecimals, formatAmount, parseValue, removeTrailingZeros } from "lib/numbers";
import { getCanSplitReceive } from "sdk/utils/trade/decreaseOutputs";

import type { EntryField, GroupPrefix, InitialEntry, SidecarOrderEntry, SidecarOrderEntryBase } from "./types";

export function getInlineDecreaseSwapType(position: PositionInfo | undefined): DecreasePositionSwapType | undefined {
  return getCanSplitReceive(position) ? DecreasePositionSwapType.NoSwap : undefined;
}

export const MAX_PERCENTAGE = 100n;
export const PERCENTAGE_DECIMALS = 0;

export function getDefaultEntryField(
  decimals: number | undefined,
  { input, value, error }: Partial<EntryField> = {},
  visualMultiplier?: number
): EntryField {
  let nextInput = "";
  let nextValue: bigint | null = null;
  let nextError = error ?? null;

  if (input) {
    nextInput = input;
    nextValue = (decimals !== undefined && parseValue(input, decimals)) || null;
    if (nextValue !== null && visualMultiplier !== undefined) {
      nextValue = nextValue / BigInt(visualMultiplier);
    }
  } else if (value) {
    nextInput = "";
    if (decimals !== undefined) {
      nextInput = String(
        removeTrailingZeros(
          formatAmount(
            value,
            decimals,
            calculateDisplayDecimals(value, decimals, visualMultiplier),
            undefined,
            undefined,
            visualMultiplier
          )
        )
      );
    }
    nextValue = value;
  }

  return { input: nextInput, value: nextValue, error: nextError };
}

export function getDefaultEntry<T extends SidecarOrderEntryBase>(
  prefix: string,
  override?: Partial<SidecarOrderEntryBase>
): T {
  return {
    id: uniqueId(`${prefix}_`),
    price: getDefaultEntryField(USD_DECIMALS),
    sizeUsd: getDefaultEntryField(USD_DECIMALS),
    percentage: getDefaultEntryField(PERCENTAGE_DECIMALS, { value: MAX_PERCENTAGE }),
    mode: "keepPercentage",
    order: null,
    txnType: null,
    ...override,
  } as T;
}

function isTpSlOrder(prefix: GroupPrefix, order: OrderInfo) {
  if (isTwapOrder(order)) return false;
  return prefix === "sl" ? isStopLossOrderType(order.orderType) : isLimitDecreaseOrderType(order.orderType);
}

export function getFullPositionOrders(prefix: GroupPrefix, orders: OrdersInfoData, positions: PositionsInfoData) {
  return pickBy(
    orders,
    (order) =>
      isTpSlOrder(prefix, order) &&
      isFullPositionCloseSizeDeltaUsd(order.sizeDeltaUsd, positions[getOrderPositionKey(order)]?.sizeInUsd)
  );
}

/**
 * A stop typed before the position's full-position order became partial, or was replaced by a new partial one, would
 * close the full position again. A cancelled order leaves it as a new stop.
 */
export function isTypedStopOutdated({
  prefix,
  typedWith,
  outdatedAt,
  positionKey,
  hasPosition,
  orders,
  fullOrders,
}: {
  prefix: GroupPrefix;
  typedWith: SidecarOrderEntryBase["typedWith"];
  outdatedAt: SidecarOrderEntryBase["outdatedAt"];
  positionKey: string | undefined;
  hasPosition: boolean;
  orders: OrdersInfoData | undefined;
  fullOrders: Record<string, OrderInfo> | undefined;
}): boolean {
  if (!typedWith || !orders || !fullOrders) return false;

  const isOfPosition = (order: OrderInfo) => getOrderPositionKey(order) === positionKey;
  if (Object.values(fullOrders).some(isOfPosition)) return false;
  if (positionKey && outdatedAt?.includes(positionKey)) return true;

  const hasNewOrder = Object.values(orders).some(
    (order) => !typedWith.orders[order.key] && isTpSlOrder(prefix, order) && isOfPosition(order)
  );
  return Object.values(typedWith.fullOrders).some((order) => {
    if (!isOfPosition(order)) return false;
    const current = orders[order.key];
    // Closing the position also makes a fixed-size order stop covering it, though the order itself is unchanged
    const isMadePartial = current && (hasPosition || current.sizeDeltaUsd !== order.sizeDeltaUsd);
    return isMadePartial || hasNewOrder;
  });
}

export function isTypedEntry(entry: SidecarOrderEntryBase): boolean {
  return (entry.txnType === "create" || entry.txnType === "update") && Boolean(entry.price.input);
}

export function hidePrice<T extends SidecarOrderEntryBase>(entry: T): T {
  return { ...entry, price: getDefaultEntryField(USD_DECIMALS), txnType: null, hiddenPrice: entry.price };
}

export function showHiddenPrice<T extends SidecarOrderEntryBase>(entry: T): T {
  const { hiddenPrice } = entry;
  if (!hiddenPrice) return entry;
  return { ...entry, price: hiddenPrice, txnType: hiddenPrice.input ? "create" : null, hiddenPrice: undefined };
}

export function getCarriedOverEntries<T extends SidecarOrderEntryBase>({
  entries,
  initialEntries,
  keepTypedPrice,
  isOutdated,
  positionKey,
  orders,
  previousOrders,
  isReloading,
}: {
  entries: T[];
  initialEntries: T[];
  keepTypedPrice: boolean;
  isOutdated: (entry: T) => boolean;
  positionKey: string | undefined;
  orders: OrdersInfoData | undefined;
  previousOrders: OrdersInfoData | undefined;
  isReloading: boolean;
}): T[] {
  const shownEntries = entries.map(showHiddenPrice);
  const typed = shownEntries.find(isTypedEntry);
  const [initial] = initialEntries;
  const current = typed ?? shownEntries[0];
  if (!current || !initial) return initialEntries;

  const isCurrentOutdated = isOutdated(current);
  if (isCurrentOutdated && current.typedAt === positionKey) return [{ ...initial, droppedEntryId: current.id }];

  const { order: edited, typedWith, typedAt, droppedEntryId } = current;
  const outdatedAt = isCurrentOutdated && positionKey ? union(current.outdatedAt, [positionKey]) : current.outdatedAt;
  const next = { ...initial, typedWith, typedAt, outdatedAt, droppedEntryId };
  const samePosition = edited && getOrderPositionKey(edited) === positionKey;
  const removed = edited && orders && !orders[edited.key];
  const order = initial.order;

  if (!order) {
    // Until the orders and positions load, the edited order may still be there: keeping the stop could add a second one
    if (samePosition && isReloading) return [{ ...initial, droppedEntryId: current.id }];
    const carried: T = { ...next, ...(keepTypedPrice && typed && { price: typed.price, txnType: "create" }) };
    const wasHidden = entries.some((entry) => entry.hiddenPrice);
    return [isCurrentOutdated || (wasHidden && isReloading) ? hidePrice(carried) : carried];
  }

  if (
    !keepTypedPrice ||
    !typed ||
    !edited ||
    edited.triggerPrice !== order.triggerPrice ||
    typed.price.value === order.triggerPrice
  ) {
    return [next];
  }

  const replaced =
    samePosition && removed && edited.orderType === order.orderType && previousOrders && !previousOrders[order.key];
  if (edited.key !== order.key && !replaced) return [next];

  return [{ ...next, price: typed.price, txnType: "update" }];
}

export function prepareInitialEntries({
  positionOrders,
  sort = "desc",
  visualMultiplier,
  positionSizeUsd,
  onlyFullPositionClose = false,
}: {
  positionOrders: PositionOrderInfo[] | undefined;
  sort: "desc" | "asc";
  visualMultiplier?: number;
  positionSizeUsd?: bigint;
  onlyFullPositionClose?: boolean;
}): undefined | InitialEntry[] {
  if (!positionOrders) return;

  return [...positionOrders]
    .filter((order) => {
      return !onlyFullPositionClose || isFullPositionCloseSizeDeltaUsd(order.sizeDeltaUsd, positionSizeUsd);
    })
    .sort((a, b) => {
      const [first, second] = sort === "desc" ? [a, b] : [b, a];
      const diff = first.triggerPrice - second.triggerPrice;
      if (diff > 0) return -1;
      if (diff < 0) return 1;
      return 0;
    })
    .map((order) => {
      const isFullClose = order.sizeDeltaUsd === FULL_POSITION_CLOSE_SIZE_DELTA_USD;
      const sizeDeltaUsd = isFullClose && positionSizeUsd !== undefined ? positionSizeUsd : order.sizeDeltaUsd;
      const entry: InitialEntry = {
        sizeUsd: getDefaultEntryField(USD_DECIMALS, { value: sizeDeltaUsd }),
        price: getDefaultEntryField(USD_DECIMALS, { value: order.triggerPrice }, visualMultiplier),
        percentage: isFullClose ? getDefaultEntryField(PERCENTAGE_DECIMALS, { value: MAX_PERCENTAGE }) : undefined,
        mode: isFullClose ? "keepPercentage" : "keepSize",
        order,
      };

      return entry;
    });
}

export function handleEntryError<T extends SidecarOrderEntry>(
  entry: T,
  type: "sl" | "tp",
  {
    liqPrice,
    triggerPrice,
    markPrice,
    isLong,
    isLimit,
    isExistingPosition,
  }: {
    liqPrice?: bigint;
    entryPrice?: bigint;
    triggerPrice?: bigint;
    markPrice?: bigint;
    isLong?: boolean;
    isLimit?: boolean;
    isExistingPosition?: boolean;
  }
): T {
  const inputPrice = entry.price.value;

  let sizeError: string | null = null;
  let priceError: string | null = null;
  let percentageError: string | null = null;

  if (inputPrice === null) {
    priceError = entry.price.input ? t`Enter a price` : entry.price.error;
  }

  if (inputPrice !== undefined && inputPrice !== null && inputPrice > 0) {
    if (isExistingPosition || !isLimit) {
      if (markPrice !== undefined && markPrice !== null) {
        if (type === "tp") {
          const nextError = isLong
            ? inputPrice < markPrice && t`Set TP price above mark price`
            : inputPrice > markPrice && t`Set TP price below mark price`;

          priceError = nextError || priceError;
        }

        if (type === "sl") {
          const nextError = isLong
            ? inputPrice > markPrice && t`Set SL price below mark price`
            : inputPrice < markPrice && t`Set SL price above mark price`;

          priceError = nextError || priceError;
        }
      }
    } else {
      if (triggerPrice !== undefined && triggerPrice !== null) {
        if (type === "tp") {
          const nextError = isLong
            ? inputPrice < triggerPrice && t`Set TP price above limit price`
            : inputPrice > triggerPrice && t`Set TP price below limit price`;

          priceError = nextError || priceError;
        }

        if (type === "sl") {
          const nextError = isLong
            ? inputPrice > triggerPrice && t`Set SL price below limit price`
            : inputPrice < triggerPrice && t`Set SL price above limit price`;

          priceError = nextError || priceError;
        }
      }
    }
  }

  if (entry.percentage?.value === undefined || entry.percentage?.value === 0n) {
    percentageError = t`Size percentage required`;
  }

  let priceWarning: string | null = null;
  if (!priceError) {
    priceWarning =
      getTpSlLiqPriceWarning({
        triggerPrice: inputPrice ?? undefined,
        liquidationPrice: liqPrice,
        isLong: Boolean(isLong),
      }) ?? null;
  }

  return {
    ...entry,
    sizeUsd: { ...entry.sizeUsd, error: sizeError },
    price: { ...entry.price, error: priceError, warning: priceWarning },
    percentage: { ...entry.percentage, error: percentageError },
  };
}

export function getCommonError(displayableEntries: SidecarOrderEntry[] = []) {
  const totalPercentage = displayableEntries.reduce(
    (total, entry) => (entry.percentage?.value ? total + entry.percentage.value : total),
    0n
  );

  return totalPercentage > MAX_PERCENTAGE
    ? {
        percentage: "Max percentage exceeded",
      }
    : null;
}

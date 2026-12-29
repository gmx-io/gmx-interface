import { Plural, Trans } from "@lingui/macro";
import { Dispatch, SetStateAction, useCallback, useEffect, useMemo, useRef } from "react";

import {
  useIsOrdersLoading,
  useMarketsInfoData,
  usePositionsInfoData,
} from "context/SyntheticsStateContext/hooks/globalsHooks";
import { useCancellableOrderKeys } from "context/SyntheticsStateContext/hooks/orderChangesHooks";
import { useCancellingOrdersKeysState } from "context/SyntheticsStateContext/hooks/orderEditorHooks";
import {
  selectChainId,
  selectOrdersInfoData,
  selectOrdersInfoError,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import {
  selectLoadingOrderKeys,
  selectOrderChangeConfig,
  selectPendingOrderChanges,
} from "context/SyntheticsStateContext/selectors/orderChangesSelectors";
import { selectTradeboxAvailableTokensOptions } from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { getIsOrderCancelBlocked } from "domain/synthetics/orderChanges/orderChangeBatch";
import {
  OrderInfo,
  PositionOrderInfo,
  SwapOrderInfo,
  TwapOrderInfo,
  isLimitOrderType,
  isMarketOrderType,
  isPositionOrder,
  isSwapOrder,
  isTriggerDecreaseOrderType,
  sortPositionOrders,
  sortSwapOrders,
} from "domain/synthetics/orders";
import { OrderTypeFilterValue } from "domain/synthetics/orders/ordersFilters";
import { filterOrdersByUiFilters } from "domain/synthetics/orders/useOrders";
import { useSendCancelOrdersTxn } from "domain/synthetics/orders/useSendCancelOrdersTxn";
import { useSwitchToCancelText } from "domain/synthetics/orders/useSwitchToCancelText";
import { reportHandledRejection } from "lib/metrics/reportHandledRejection";
import { EMPTY_ARRAY } from "lib/objects";
import { useBreakpoints } from "lib/useBreakpoints";
import { useHasOutdatedUi } from "lib/useHasOutdatedUi";
import { ContractsChainId } from "sdk/configs/chains";
import { getOrderKeys } from "sdk/utils/orders";

import { AlertInfo } from "components/AlertInfo/AlertInfo";
import Button from "components/Button/Button";
import Checkbox from "components/Checkbox/Checkbox";
import { EmptyTableContent } from "components/EmptyTableContent/EmptyTableContent";
import { BulkCancelExcludedTooltip } from "components/OrderChangeStatus/OrderChangeStatus";
import { OrderEditorContainer } from "components/OrderEditorContainer/OrderEditorContainer";
import { Table, TableTh, TableTheadTr } from "components/Table/Table";
import { TableScrollFadeContainer } from "components/TableScrollFade/TableScrollFade";

import { OrderItem } from "../OrderItem/OrderItem";
import { MarketFilterLongShort, MarketFilterLongShortItemData } from "../TableMarketFilter/MarketFilterLongShort";
import { OrderTypeFilter } from "./filters/OrderTypeFilter";

type Props = {
  hideActions?: boolean;
  setSelectedOrderKeys?: Dispatch<SetStateAction<string[]>>;
  onDeselectAfterCancel?: () => void;
  selectedOrdersKeys?: string[];
  selectedPositionOrderKey?: string;
  setSelectedPositionOrderKey?: Dispatch<SetStateAction<string | undefined>>;
  marketsDirectionsFilter: MarketFilterLongShortItemData[];
  setMarketsDirectionsFilter: Dispatch<SetStateAction<MarketFilterLongShortItemData[]>>;
  orderTypesFilter: OrderTypeFilterValue[];
  setOrderTypesFilter: Dispatch<SetStateAction<OrderTypeFilterValue[]>>;
  onCancelSelectedOrders?: () => void;
  onSelectOrderClick: ((key: string) => void) | undefined;
};

export function OrderList({
  selectedOrdersKeys,
  setSelectedOrderKeys,
  onDeselectAfterCancel,
  selectedPositionOrderKey,
  setSelectedPositionOrderKey,
  marketsDirectionsFilter,
  orderTypesFilter,
  setMarketsDirectionsFilter,
  setOrderTypesFilter,
  hideActions,
  onCancelSelectedOrders,
  onSelectOrderClick,
}: Props) {
  const positionsData = usePositionsInfoData();
  const isLoading = useIsOrdersLoading();
  const ordersInfoError = useSelector(selectOrdersInfoError);
  const switchToCancelText = useSwitchToCancelText();
  const hasCachedOrders = Object.keys(useSelector(selectOrdersInfoData) ?? {}).length > 0;

  const { isTablet: isContainerSmall } = useBreakpoints();

  const chainId = useSelector(selectChainId);
  const sendCancelOrdersTxn = useSendCancelOrdersTxn();
  const [cancellingOrdersKeys, setCancellingOrdersKeys] = useCancellingOrdersKeysState();
  const hasOutdatedUi = useHasOutdatedUi();

  const orders = useFilteredOrders({
    chainId,
    marketsDirectionsFilter: marketsDirectionsFilter,
    orderTypesFilter: orderTypesFilter,
  });

  const cancellableOrderKeys = useCancellableOrderKeys(selectedOrdersKeys ?? EMPTY_ARRAY);
  const pendingOrderChanges = useSelector(selectPendingOrderChanges);
  const loadingOrderKeys = useSelector(selectLoadingOrderKeys);
  const orderChangeConfig = useSelector(selectOrderChangeConfig);

  const selectableOrders = useMemo(
    () =>
      orders.filter(
        (order) => !getIsOrderCancelBlocked({ order, pendingOrderChanges, loadingOrderKeys, config: orderChangeConfig })
      ),
    [loadingOrderKeys, orderChangeConfig, orders, pendingOrderChanges]
  );

  const [onlySomeOrdersSelected, areAllOrdersSelected] = useMemo(() => {
    const onlySomeSelected =
      selectedOrdersKeys && selectedOrdersKeys.length > 0 && selectedOrdersKeys.length < selectableOrders.length;
    const allSelected =
      selectableOrders.length > 0 && selectableOrders.every((o) => selectedOrdersKeys?.includes(o.key));
    return [onlySomeSelected, allSelected];
  }, [selectedOrdersKeys, selectableOrders]);

  const orderRefs = useRef<{ [key: string]: HTMLElement | null }>({});

  useEffect(() => {
    if (selectedPositionOrderKey) {
      const orderElement = orderRefs.current[selectedPositionOrderKey];
      if (orderElement) {
        const rect = orderElement.getBoundingClientRect();
        const isInViewPort =
          rect.top >= 0 && rect.left >= 0 && rect.bottom <= window.innerHeight && rect.right <= window.innerWidth;

        if (!isInViewPort) {
          orderElement.scrollIntoView({ behavior: "smooth", block: "center" });
        }
      }

      return () => {
        setSelectedPositionOrderKey?.(undefined);
      };
    }
  }, [selectedPositionOrderKey, setSelectedPositionOrderKey]);

  function onToggleOrder(key: string) {
    setSelectedOrderKeys?.((prev) => {
      if (prev.includes(key)) {
        return prev.filter((k) => k !== key);
      }

      return prev.concat(key);
    });
  }

  function onSelectAllOrders() {
    if (areAllOrdersSelected) {
      setSelectedOrderKeys?.(EMPTY_ARRAY);
      return;
    }

    setSelectedOrderKeys?.(selectableOrders.map((o) => o.key));
  }

  async function onCancelOrder(order: OrderInfo) {
    const orderKeys = getOrderKeys(order);
    setCancellingOrdersKeys((prev) => [...prev, ...orderKeys]);

    try {
      await sendCancelOrdersTxn({
        orders: [order],
        collateralSymbol: order.initialCollateralToken.symbol,
        blockOutdatedEvmUi: hasOutdatedUi,
        onDeselect: onDeselectAfterCancel,
      });
    } catch (error) {
      reportHandledRejection("orderList.cancel")(error);
    } finally {
      setCancellingOrdersKeys((prev) => prev.filter((k) => !orderKeys.includes(k)));
    }
  }

  const handleSetRef = useCallback((el: HTMLElement | null, orderKey: string) => {
    if (el === null) {
      delete orderRefs.current[orderKey];
    } else {
      orderRefs.current[orderKey] = el;
    }
  }, []);

  const ordersEmptyText =
    ordersInfoError && !hasCachedOrders ? <Trans>Could not load open orders</Trans> : <Trans>No open orders</Trans>;

  return (
    <div className="flex grow flex-col">
      {ordersInfoError && hasCachedOrders && (
        <AlertInfo type="warning" compact textColor="text-warning-text">
          <Trans>Could not refresh open orders. This list may be out of date.</Trans>
        </AlertInfo>
      )}
      {isContainerSmall && !isLoading && (
        <div className="flex grow flex-col gap-8">
          <div className="flex flex-wrap items-center justify-between gap-8">
            {isContainerSmall ? (
              <div className="flex gap-8">
                <Button variant="secondary" onClick={onSelectAllOrders}>
                  <Checkbox
                    isPartialChecked={onlySomeOrdersSelected}
                    isChecked={areAllOrdersSelected}
                    setIsChecked={onSelectAllOrders}
                  ></Checkbox>
                </Button>
                <MarketFilterLongShort
                  asButton
                  withPositions="withOrders"
                  value={marketsDirectionsFilter}
                  onChange={setMarketsDirectionsFilter}
                />
                <OrderTypeFilter asButton value={orderTypesFilter} onChange={setOrderTypesFilter} />
              </div>
            ) : (
              <div />
            )}
            {isContainerSmall && cancellableOrderKeys.length > 0 && (
              <BulkCancelExcludedTooltip
                excludedCount={(selectedOrdersKeys?.length ?? 0) - cancellableOrderKeys.length}
              >
                <Button variant="secondary" onClick={onCancelSelectedOrders}>
                  {switchToCancelText ?? (
                    <Plural value={cancellableOrderKeys.length} one="Cancel order" other="Cancel # orders" />
                  )}
                </Button>
              </BulkCancelExcludedTooltip>
            )}
          </div>
          {isContainerSmall && (
            <div className="grid gap-8 sm:grid-cols-auto-fill-350">
              {orders.map((order) => (
                <OrderItem
                  key={order.key}
                  order={order}
                  isLarge={false}
                  isSelected={selectedOrdersKeys?.includes(order.key)}
                  onToggleOrder={() => onToggleOrder(order.key)}
                  isCanceling={cancellingOrdersKeys.includes(order.key)}
                  onCancelOrder={() => onCancelOrder(order)}
                  positionsInfoData={positionsData}
                  hideActions={hideActions}
                  setRef={handleSetRef}
                  onSelectOrderClick={() => onSelectOrderClick?.(order.key)}
                />
              ))}
            </div>
          )}
          {!isContainerSmall && <div />}
        </div>
      )}

      {isContainerSmall && orders.length === 0 && (
        <EmptyTableContent isLoading={isLoading} isEmpty={orders.length === 0} emptyText={ordersEmptyText} />
      )}

      {!isContainerSmall && (
        <TableScrollFadeContainer disableScrollFade={orders.length === 0} className="flex grow flex-col bg-slate-900">
          <Table className="!w-[max(100%,670px)] table-fixed">
            <thead>
              <TableTheadTr>
                {!hideActions && (
                  <TableTh className="w-[48px] cursor-pointer" onClick={onSelectAllOrders}>
                    <Checkbox
                      isPartialChecked={onlySomeOrdersSelected}
                      isChecked={areAllOrdersSelected}
                      setIsChecked={onSelectAllOrders}
                    />
                  </TableTh>
                )}
                <TableTh>
                  <MarketFilterLongShort
                    withPositions="withOrders"
                    value={marketsDirectionsFilter}
                    onChange={setMarketsDirectionsFilter}
                  />
                </TableTh>
                <TableTh className="w-[12.5%]">
                  <OrderTypeFilter value={orderTypesFilter} onChange={setOrderTypesFilter} />
                </TableTh>
                <TableTh className="w-[15%]">
                  <Trans>SIZE</Trans>
                </TableTh>
                <TableTh className="w-[19.5%]">
                  <Trans>TRIGGER PRICE</Trans>
                </TableTh>
                {/* Without the actions column, MARK PRICE is the last column and its wider end padding needs more room */}
                <TableTh className={hideActions ? "w-[17%]" : "w-[14%]"}>
                  <Trans>MARK PRICE</Trans>
                </TableTh>

                {!hideActions && <TableTh className="w-[10%]"></TableTh>}
              </TableTheadTr>
            </thead>
            <tbody>
              {!isLoading &&
                orders.map((order) => (
                  <OrderItem
                    isLarge
                    isSelected={selectedOrdersKeys?.includes(order.key)}
                    key={order.key}
                    order={order}
                    onToggleOrder={() => onToggleOrder(order.key)}
                    isCanceling={cancellingOrdersKeys.includes(order.key)}
                    onCancelOrder={() => onCancelOrder(order)}
                    hideActions={hideActions}
                    positionsInfoData={positionsData}
                    setRef={(el) => (orderRefs.current[order.key] = el)}
                    onSelectOrderClick={() => onSelectOrderClick?.(order.key)}
                  />
                ))}
            </tbody>
          </Table>

          <EmptyTableContent isLoading={isLoading} isEmpty={orders.length === 0} emptyText={ordersEmptyText} />
        </TableScrollFadeContainer>
      )}

      <OrderEditorContainer />
    </div>
  );
}

function useFilteredOrders({
  chainId,
  marketsDirectionsFilter,
  orderTypesFilter,
}: {
  chainId: ContractsChainId;
  marketsDirectionsFilter: MarketFilterLongShortItemData[];
  orderTypesFilter: OrderTypeFilterValue[];
}) {
  const ordersInfoData = useSelector(selectOrdersInfoData);
  const marketsInfoData = useMarketsInfoData();
  const availableTokensOptions = useSelector(selectTradeboxAvailableTokensOptions);
  const orders = useMemo(() => {
    const { sortedIndexTokensWithPoolValue, sortedLongAndShortTokens } = availableTokensOptions;

    const { swapOrders, positionOrders } = filterOrdersByUiFilters(Object.values(ordersInfoData || {}), {
      chainId,
      marketsDirectionsFilter,
      orderTypesFilter,
      marketsInfoData,
    }).reduce(
      (acc, order) => {
        if (
          isLimitOrderType(order.orderType) ||
          isTriggerDecreaseOrderType(order.orderType) ||
          isMarketOrderType(order.orderType)
        ) {
          if (isSwapOrder(order)) {
            acc.swapOrders.push(order);
          } else if (isPositionOrder(order)) {
            acc.positionOrders.push(order);
          }
        }
        return acc;
      },
      {
        swapOrders: [] as (SwapOrderInfo | TwapOrderInfo<SwapOrderInfo>)[],
        positionOrders: [] as (PositionOrderInfo | TwapOrderInfo<PositionOrderInfo>)[],
      }
    );

    return [
      ...sortPositionOrders(positionOrders, sortedIndexTokensWithPoolValue),
      ...sortSwapOrders(swapOrders, sortedLongAndShortTokens),
    ];
  }, [availableTokensOptions, chainId, marketsDirectionsFilter, marketsInfoData, orderTypesFilter, ordersInfoData]);

  return orders;
}

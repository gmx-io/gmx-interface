import { Trans, t } from "@lingui/macro";
import cx from "classnames";
import { useCallback, useMemo } from "react";

import {
  useFeeDiscountFactor,
  useProDiscountFactor,
  usePositionsConstants,
  useUiFeeFactor,
  useUserReferralInfo,
} from "context/SyntheticsStateContext/hooks/globalsHooks";
import { useOrderChangeUiState } from "context/SyntheticsStateContext/hooks/orderChangesHooks";
import { useEditingOrderState } from "context/SyntheticsStateContext/hooks/orderEditorHooks";
import { useCancelOrder } from "context/SyntheticsStateContext/hooks/orderHooks";
import {
  makeSelectIsSizeOrderInClosedPool,
  makeSelectOrderDecreaseRemainingPositionMarginState,
} from "context/SyntheticsStateContext/selectors/orderSelectors";
import { selectIsSetAcceptablePriceImpactEnabled } from "context/SyntheticsStateContext/selectors/settingsSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import {
  isIncreaseOrderType,
  isLimitDecreaseOrderType,
  isLimitIncreaseOrderType,
  isStopLossOrderType,
  OrderType,
  PositionOrderInfo,
} from "domain/synthetics/orders";
import { isMarginDepositOrder } from "domain/synthetics/orders/marginDeposit";
import { useSwitchToCancelText } from "domain/synthetics/orders/useSwitchToCancelText";
import { PositionInfo, getIsPositionInfoLoaded } from "domain/synthetics/positions";
import type { TokenData } from "domain/synthetics/tokens";
import { getDecreasePositionAmounts, getDecreaseReceiveOutputs } from "domain/synthetics/trade";
import type { PendingTpSlOrder } from "domain/tpsl/types";
import { getPositionCloseSizeDeltaUsdForDisplay, isFullPositionCloseSizeDeltaUsd } from "domain/tpsl/utils";
import { formatBalanceAmount, formatPercentage } from "lib/numbers";
import { EMPTY_ARRAY } from "lib/objects";
import { getPositiveOrNegativeClass } from "lib/utils";
import { bigMath } from "sdk/utils/bigmath";

import Button from "components/Button/Button";
import { DecreaseReceiveOutputDisplay } from "components/DecreaseReceiveOutput/DecreaseReceiveOutput";
import { DeltaUsdValue } from "components/NumericValue/DeltaUsdValue";
import { UsdValue } from "components/NumericValue/UsdValue";
import {
  DisabledReasonTooltip,
  FinishOrderChangeButton,
  OrderChangeBadge,
  OrderChangeDescription,
} from "components/OrderChangeStatus/OrderChangeStatus";
import { Table, TableTh, TableTheadTr } from "components/Table/Table";
import { TableTd, TableTr } from "components/Table/Table";
import StandardTooltip from "components/Tooltip/StandardTooltip";

import CloseIcon from "img/ic_close.svg?react";
import EditIcon from "img/ic_edit.svg?react";

import { PendingTPSLOrder } from "./PendingTPSLOrder";

type TabType = "all" | "takeProfit" | "stopLoss";

type Props = {
  orders: PositionOrderInfo[];
  pendingOrders?: PendingTpSlOrder[];
  indexToken?: TokenData;
  isCreationPending?: boolean;
  position?: PositionInfo;
  marketDecimals: number | undefined;
  isMobile: boolean;
  activeTab?: TabType;
  onEdit?: (orderKey: string) => void;
  onAddTPSL?: () => void;
};

export function TPSLOrdersList({
  orders,
  pendingOrders = EMPTY_ARRAY,
  indexToken,
  isCreationPending = false,
  position,
  marketDecimals,
  isMobile,
  activeTab,
  onEdit,
  onAddTPSL,
}: Props) {
  const [, setEditingOrderState] = useEditingOrderState();

  const handleEditOrder = useCallback(
    (orderKey: string) => {
      if (onEdit) {
        onEdit(orderKey);
        return;
      }
      setEditingOrderState({ orderKey, source: "PositionsList" });
    },
    [onEdit, setEditingOrderState]
  );

  const emptyMessage = useMemo(() => {
    if (activeTab === "takeProfit") {
      return <Trans>No TP orders</Trans>;
    }
    if (activeTab === "stopLoss") {
      return <Trans>No SL orders</Trans>;
    }
    return <Trans>No resting orders</Trans>;
  }, [activeTab]);

  if (orders.length === 0 && pendingOrders.length === 0) {
    return (
      <div className="flex h-full grow flex-col items-center justify-center gap-8 py-32">
        <span className="text-typography-secondary">{emptyMessage}</span>
        {onAddTPSL && (
          <Button variant="primary" onClick={onAddTPSL} disabled={isCreationPending}>
            <Trans>Add TP/SL</Trans>
          </Button>
        )}
      </div>
    );
  }

  if (isMobile) {
    return (
      <div className="flex max-h-[70vh] flex-col gap-12 overflow-y-auto pb-60 pt-8">
        {pendingOrders.map((order) => (
          <PendingTPSLOrder
            key={order.id}
            order={order}
            position={position}
            indexToken={indexToken ?? position?.indexToken}
            marketDecimals={marketDecimals}
            isMobile={isMobile}
          />
        ))}
        {orders.map((order) => (
          <TPSLOrderCard
            key={order.key}
            order={order}
            position={position}
            marketDecimals={marketDecimals}
            onEdit={handleEditOrder}
          />
        ))}
      </div>
    );
  }

  return (
    <Table>
      <thead className="text-body-small">
        <TableTheadTr>
          <TableTh className="w-[15%]">
            <Trans>TYPE</Trans>
          </TableTh>
          <TableTh className="w-[20%]">
            <Trans>SIZE (% OF POSITION)</Trans>
          </TableTh>
          <TableTh className="w-[15%]">
            <Trans>TRIGGER PRICE</Trans>
          </TableTh>
          <TableTh className="w-[18%]">
            <Trans>EST. PNL</Trans>
          </TableTh>
          <TableTh className="w-[20%]">
            <Trans>RECEIVE</Trans>
          </TableTh>
          <TableTh className="w-[12%]"></TableTh>
        </TableTheadTr>
      </thead>
      <tbody>
        {pendingOrders.map((order) => (
          <PendingTPSLOrder
            key={order.id}
            order={order}
            position={position}
            indexToken={indexToken ?? position?.indexToken}
            marketDecimals={marketDecimals}
            isMobile={isMobile}
          />
        ))}
        {orders.map((order) => (
          <TPSLOrderRow
            key={order.key}
            order={order}
            position={position}
            marketDecimals={marketDecimals}
            onEdit={handleEditOrder}
          />
        ))}
      </tbody>
    </Table>
  );
}

function useTPSLOrderViewModel({
  order,
  position,
  marketDecimals,
  onEdit,
}: {
  order: PositionOrderInfo;
  position?: PositionInfo;
  marketDecimals: number | undefined;
  onEdit?: (orderKey: string) => void;
}) {
  const { minCollateralUsd, minPositionSizeUsd } = usePositionsConstants(order.marketAddress);
  const uiFeeFactor = useUiFeeFactor();
  const userReferralInfo = useUserReferralInfo();
  const feeDiscountFactor = useFeeDiscountFactor();
  const proDiscountFactor = useProDiscountFactor();
  const isSetAcceptablePriceImpactEnabled = useSelector(selectIsSetAcceptablePriceImpactEnabled);
  const [isCancelling, cancelOrder] = useCancelOrder(order);
  const switchToCancelText = useSwitchToCancelText();
  const isEditable = !useSelector(makeSelectIsSizeOrderInClosedPool(order.key));

  const isIncrease = isIncreaseOrderType(order.orderType);
  const isMarginDeposit = isMarginDepositOrder(order);

  const orderType = useMemo(() => {
    if (isLimitDecreaseOrderType(order.orderType)) return t`Take-Profit`;
    if (isStopLossOrderType(order.orderType)) return t`Stop-Loss`;
    if (isMarginDeposit) return t`Deposit margin`;
    if (isLimitIncreaseOrderType(order.orderType)) return t`Limit`;
    return t`Stop Market`;
  }, [order.orderType, isMarginDeposit]);

  const triggerPriceDisplay = useMemo(
    () => (
      <>
        {order.triggerThresholdType}{" "}
        <UsdValue
          usd={order.triggerPrice}
          displayDecimals={marketDecimals}
          visualMultiplier={order.indexToken?.visualMultiplier}
        />
      </>
    ),
    [marketDecimals, order.indexToken?.visualMultiplier, order.triggerPrice, order.triggerThresholdType]
  );

  const sizeDisplay = useMemo(() => {
    if (isMarginDeposit) {
      return (
        <span>
          {formatBalanceAmount(
            order.initialCollateralDeltaAmount,
            order.initialCollateralToken.decimals,
            order.initialCollateralToken.symbol,
            { isStable: order.initialCollateralToken.isStable }
          )}
        </span>
      );
    }

    if (isIncrease) {
      return <UsdValue usd={order.sizeDeltaUsd} displayPlus />;
    }

    if (!position) {
      return (
        <span className="whitespace-nowrap">
          -<UsdValue usd={order.sizeDeltaUsd} />
        </span>
      );
    }

    const isFullClose = isFullPositionCloseSizeDeltaUsd(order.sizeDeltaUsd, position.sizeInUsd);

    if (isFullClose) {
      return <Trans>Full position close</Trans>;
    }

    const sizePercentage =
      position.sizeInUsd === 0n ? 0n : bigMath.mulDiv(order.sizeDeltaUsd, 10000n, position.sizeInUsd);

    return (
      <span>
        <span className="whitespace-nowrap">
          -<UsdValue usd={order.sizeDeltaUsd} />
        </span>
        <span className="ml-4 text-typography-secondary">(-{formatPercentage(sizePercentage)})</span>
      </span>
    );
  }, [
    order.sizeDeltaUsd,
    order.initialCollateralDeltaAmount,
    order.initialCollateralToken,
    position,
    isIncrease,
    isMarginDeposit,
  ]);

  const estimatedPnl = useMemo(() => {
    if (isIncrease || !position) {
      return undefined;
    }

    const entryPrice = position.entryPrice ?? 0n;
    const priceDiff = order.isLong ? order.triggerPrice - entryPrice : entryPrice - order.triggerPrice;

    const sizeDeltaUsd = getPositionCloseSizeDeltaUsdForDisplay(order.sizeDeltaUsd, position.sizeInUsd);
    const pnlUsd = entryPrice > 0n ? bigMath.mulDiv(priceDiff, sizeDeltaUsd, entryPrice) : 0n;
    const pnlPercentage = position.collateralUsd > 0n ? bigMath.mulDiv(pnlUsd, 10000n, position.collateralUsd) : 0n;

    return { pnlUsd, pnlPercentage };
  }, [order.isLong, order.sizeDeltaUsd, order.triggerPrice, position, isIncrease]);

  const remainingPositionMarginState = useSelector(
    makeSelectOrderDecreaseRemainingPositionMarginState(order.key, order.triggerPrice, order.sizeDeltaUsd)
  );
  // the contract drops the stored withdrawal when the rest of the position couldn't hold it
  const storedCollateralDeltaAmount = remainingPositionMarginState?.isCollateralWithdrawalCancelled
    ? 0n
    : order.initialCollateralDeltaAmount;

  const decreaseAmounts = useMemo(() => {
    if (
      isIncrease ||
      !position ||
      minCollateralUsd === undefined ||
      minPositionSizeUsd === undefined ||
      !getIsPositionInfoLoaded(position)
    ) {
      return undefined;
    }

    return getDecreasePositionAmounts({
      marketInfo: order.marketInfo,
      collateralToken: position.collateralToken,
      receiveToken: order.targetCollateralToken,
      isLong: order.isLong,
      position,
      closeSizeUsd: order.sizeDeltaUsd,
      keepLeverage: false,
      storedCollateralDeltaAmount,
      triggerPrice: order.triggerPrice,
      userReferralInfo,
      proDiscountFactor,
      feeDiscountFactor,
      minCollateralUsd,
      minPositionSizeUsd,
      uiFeeFactor,
      triggerOrderType: order.orderType as OrderType.LimitDecrease | OrderType.StopLossDecrease,
      isSetAcceptablePriceImpactEnabled,
      forceDecreaseSwapType: order.decreasePositionSwapType,
    });
  }, [
    isIncrease,
    minCollateralUsd,
    minPositionSizeUsd,
    order.marketInfo,
    order.targetCollateralToken,
    order.isLong,
    order.orderType,
    order.sizeDeltaUsd,
    order.triggerPrice,
    position,
    storedCollateralDeltaAmount,
    userReferralInfo,
    proDiscountFactor,
    feeDiscountFactor,
    uiFeeFactor,
    isSetAcceptablePriceImpactEnabled,
    order.decreasePositionSwapType,
  ]);

  const receiveDisplay = useMemo(() => {
    if (!decreaseAmounts) return "—";

    const tokensData =
      position && order.targetCollateralToken
        ? {
            [position.pnlToken.address]: position.pnlToken,
            [position.collateralToken.address]: position.collateralToken,
            [order.targetCollateralToken.address]: order.targetCollateralToken,
          }
        : undefined;
    const outputs = getDecreaseReceiveOutputs({ decreaseAmounts, tokensData });

    return <DecreaseReceiveOutputDisplay outputs={outputs} layout="stacked" />;
  }, [decreaseAmounts, order.targetCollateralToken, position]);

  const handleEdit = useCallback(() => {
    onEdit?.(order.key);
  }, [onEdit, order.key]);

  const handleCancel = useCallback(() => {
    cancelOrder();
  }, [cancelOrder]);

  const orderChange = useOrderChangeUiState(order);

  return {
    orderType,
    triggerPriceDisplay,
    sizeDisplay,
    estimatedPnl,
    receiveDisplay,
    handleEdit,
    handleCancel,
    isCancelling,
    isEditable,
    switchToCancelText,
    orderChange,
  };
}

function TPSLOrderCard({
  order,
  position,
  marketDecimals,
  onEdit,
}: {
  order: PositionOrderInfo;
  position?: PositionInfo;
  marketDecimals: number | undefined;
  onEdit?: (orderKey: string) => void;
}) {
  const {
    orderType,
    triggerPriceDisplay,
    sizeDisplay,
    estimatedPnl,
    receiveDisplay,
    handleEdit,
    handleCancel,
    isCancelling,
    isEditable,
    switchToCancelText,
    orderChange,
  } = useTPSLOrderViewModel({ order, position, marketDecimals, onEdit });

  return (
    <div className="flex flex-col gap-10 border-b-1/2 border-slate-600 p-16 last:border-b-0">
      <div className="flex items-center justify-between">
        <span className="text-14 font-medium text-typography-secondary">
          <Trans>Type</Trans>
        </span>
        <span className="text-body-medium">{orderType}</span>
      </div>

      <div className="flex items-center justify-between">
        <span className="text-14 font-medium text-typography-secondary">
          <Trans>Size (% of position)</Trans>
        </span>
        <span className="text-body-medium numbers">{sizeDisplay}</span>
      </div>

      <div className="flex items-center justify-between">
        <span className="text-14 font-medium text-typography-secondary">
          <Trans>Trigger price</Trans>
        </span>
        <span className="text-body-medium numbers">{triggerPriceDisplay}</span>
      </div>

      {estimatedPnl && (
        <div className="flex items-center justify-between">
          <span className="text-14 font-medium text-typography-secondary">
            <Trans>Est. PnL</Trans>
          </span>
          <DeltaUsdValue
            deltaUsd={estimatedPnl.pnlUsd}
            percentage={estimatedPnl.pnlPercentage}
            className={cx("text-body-medium numbers", getPositiveOrNegativeClass(estimatedPnl.pnlUsd))}
          />
        </div>
      )}

      {estimatedPnl && (
        <div className="flex items-center justify-between">
          <span className="text-14 font-medium text-typography-secondary">
            <Trans>Receive</Trans>
          </span>
          <span className="text-body-medium numbers">{receiveDisplay}</span>
        </div>
      )}

      {orderChange.description ? (
        <OrderChangeDescription state={orderChange} />
      ) : (
        !orderChange.isLoading &&
        (orderChange.editDisabledReason || orderChange.cancelDisabledReason) && (
          <div className="text-12 text-typography-secondary">
            {orderChange.editDisabledReason ?? orderChange.cancelDisabledReason}
          </div>
        )
      )}

      <div className="mt-4 flex gap-8">
        {orderChange.finishLabel ? (
          <FinishOrderChangeButton state={orderChange} variant="secondary" withTooltip={false} />
        ) : (
          <>
            {isEditable && (
              <Button
                variant="secondary"
                className="flex-1"
                onClick={handleEdit}
                disabled={Boolean(orderChange.editDisabledReason)}
              >
                <Trans>Edit</Trans>
              </Button>
            )}
            <Button
              variant="secondary"
              className="hover:!text-red-300 flex-1 !bg-red-900 !text-red-400 hover:!bg-red-700/25"
              onClick={handleCancel}
              disabled={isCancelling || Boolean(orderChange.cancelDisabledReason)}
            >
              {switchToCancelText ?? (
                <>
                  <Trans>Cancel</Trans>
                  <CloseIcon className="ml-4 size-14" />
                </>
              )}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

export function TPSLOrderRow({
  order,
  position,
  marketDecimals,
  onEdit,
}: {
  order: PositionOrderInfo;
  position?: PositionInfo;
  marketDecimals: number | undefined;
  onEdit?: (orderKey: string) => void;
}) {
  const {
    orderType,
    triggerPriceDisplay,
    sizeDisplay,
    estimatedPnl,
    receiveDisplay,
    handleEdit,
    handleCancel,
    isCancelling,
    isEditable,
    switchToCancelText,
    orderChange,
  } = useTPSLOrderViewModel({ order, position, marketDecimals, onEdit });

  const cancelButton = (
    <Button variant="ghost" className="!p-8" onClick={handleCancel} disabled={isCancelling}>
      <CloseIcon className="size-16" />
    </Button>
  );

  return (
    <TableTr>
      <TableTd>
        <span>{orderType}</span>
        {orderChange.label && (
          <div className="mt-4 flex">
            <OrderChangeBadge state={orderChange} />
          </div>
        )}
      </TableTd>
      <TableTd>
        <span className="numbers">{sizeDisplay}</span>
      </TableTd>
      <TableTd>
        <span className="numbers">{triggerPriceDisplay}</span>
      </TableTd>
      <TableTd>
        {estimatedPnl ? (
          <DeltaUsdValue
            deltaUsd={estimatedPnl.pnlUsd}
            percentage={estimatedPnl.pnlPercentage}
            className={cx("numbers", getPositiveOrNegativeClass(estimatedPnl.pnlUsd))}
          />
        ) : (
          <span className="text-typography-secondary">—</span>
        )}
      </TableTd>
      <TableTd>
        <span className="numbers">{receiveDisplay}</span>
      </TableTd>
      <TableTd>
        <div className="flex items-center justify-end gap-4">
          {orderChange.finishLabel ? (
            <FinishOrderChangeButton state={orderChange} variant="ghost" withTooltip />
          ) : (
            <>
              {isEditable && (
                <DisabledReasonTooltip reason={orderChange.editDisabledReason}>
                  <Button
                    variant="ghost"
                    className="!p-8"
                    onClick={handleEdit}
                    disabled={Boolean(orderChange.editDisabledReason)}
                  >
                    <EditIcon className="size-16" />
                  </Button>
                </DisabledReasonTooltip>
              )}
              {!orderChange.cancelDisabledReason && switchToCancelText ? (
                <StandardTooltip handle={cancelButton} variant="none" content={switchToCancelText} />
              ) : (
                <DisabledReasonTooltip reason={orderChange.cancelDisabledReason}>
                  <Button
                    variant="ghost"
                    className="!p-8"
                    onClick={handleCancel}
                    disabled={isCancelling || Boolean(orderChange.cancelDisabledReason)}
                  >
                    <CloseIcon className="size-16" />
                  </Button>
                </DisabledReasonTooltip>
              )}
            </>
          )}
        </div>
      </TableTd>
    </TableTr>
  );
}

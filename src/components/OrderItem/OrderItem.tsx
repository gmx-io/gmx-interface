import { t, Trans } from "@lingui/macro";
import cx from "classnames";
import { Fragment, useCallback, useMemo } from "react";

import { USD_DECIMALS } from "config/factors";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import { useOrderChangeUiState } from "context/SyntheticsStateContext/hooks/orderChangesHooks";
import { useEditingOrderState } from "context/SyntheticsStateContext/hooks/orderEditorHooks";
import { useOrderErrors } from "context/SyntheticsStateContext/hooks/orderHooks";
import {
  selectChainId,
  selectClosedMarkets,
  selectMarketsInfoData,
  selectOracleSettings,
  selectPositionsInfoData,
  selectTokensData,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import { makeSelectIsSizeOrderInClosedPool } from "context/SyntheticsStateContext/selectors/orderSelectors";
import { selectTradeboxSelectedOrderKey } from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { isBoundaryAcceptablePrice } from "domain/prices";
import { getMarketIndexName, getMarketPoolName } from "domain/synthetics/markets";
import { getIsMarketClosed } from "domain/synthetics/markets/utils";
import {
  OrderInfo,
  PositionOrderInfo,
  SwapOrderInfo,
  TwapOrderInfo,
  getOrderTradeboxKey,
  isDecreaseOrderType,
  isIncreaseOrderType,
  isLimitOrderType,
  isLimitSwapOrderType,
  isMarketOrderType,
  isStopIncreaseOrderType,
  isStopLossOrderType,
  isSwapOrderType,
  isTwapOrder,
} from "domain/synthetics/orders";
import { isMarginDepositOrder } from "domain/synthetics/orders/marginDeposit";
import { useDisabledCancelMarketOrderMessage } from "domain/synthetics/orders/useDisabledCancelMarketOrderMessage";
import { useSwitchToCancelText } from "domain/synthetics/orders/useSwitchToCancelText";
import { FROZEN_ORDER_ERROR_KEY } from "domain/synthetics/orders/utils";
import { PositionsInfoData, getNameByOrderType, getPositionKey } from "domain/synthetics/positions";
import { convertToTokenAmount, convertToUsd, getTokensRatioByPrice } from "domain/synthetics/tokens";
import { getMarkPrice } from "domain/synthetics/trade";
import { TokensRatioAndSlippage } from "domain/tokens";
import { isFullClosePositionOrder, isFullClosePositionOrderForDisplay } from "domain/tpsl/utils";
import {
  calculateDisplayDecimals,
  formatAmount,
  formatBalanceAmount,
  formatUsd,
  formatUsdParts,
  numberParts,
} from "lib/numbers";
import { getByKey } from "lib/objects";
import { useIsTruncated } from "lib/useIsTruncated";
import { getWrappedToken } from "sdk/configs/tokens";
import type { TokensRatio } from "sdk/utils/tokens/types";
import { getTokensRatioByPriceInDirection } from "sdk/utils/tokens/utils";

import { AppCard, AppCardSection } from "components/AppCard/AppCard";
import Button from "components/Button/Button";
import Checkbox from "components/Checkbox/Checkbox";
import { MarketClosedBadge } from "components/MarketClosedBadge/MarketClosedBadge";
import { MarketWithDirectionLabel } from "components/MarketWithDirectionLabel/MarketWithDirectionLabel";
import { NumericValue } from "components/NumericValue/NumericValue";
import { UsdValue } from "components/NumericValue/UsdValue";
import {
  DisabledReasonTooltip,
  FinishOrderChangeButton,
  OrderChangeBadge,
  OrderChangeDescription,
} from "components/OrderChangeStatus/OrderChangeStatus";
import { SwapMarketIcons, SwapMarketLabel } from "components/SwapMarketLabel/SwapMarketLabel";
import { TableTd, TableTr } from "components/Table/Table";
import TokenIcon from "components/TokenIcon/TokenIcon";
import StandardTooltip from "components/Tooltip/StandardTooltip";
import { TooltipUnderline } from "components/Tooltip/Tooltip";
import { TooltipContent, TooltipRow, TooltipRows, TooltipText } from "components/Tooltip/TooltipBlocks";

import CloseIcon from "img/ic_close.svg?react";
import EditIcon from "img/ic_edit.svg?react";

import TwapOrdersList from "./TwapOrdersList/TwapOrdersList";
import { getSwapPathMarketFullNames, getSwapPathTokenSymbols } from "../TradeHistory/TradeHistoryRow/utils/swap";

type Props = {
  order: OrderInfo;
  onToggleOrder?: () => void;
  onCancelOrder?: () => void;
  isSelected?: boolean;
  isCanceling?: boolean;
  hideActions?: boolean;
  isLarge: boolean;
  positionsInfoData?: PositionsInfoData;
  setRef?: (el: HTMLElement | null, orderKey: string) => void;
  onSelectOrderClick: () => void | undefined;
};

export function OrderItem(p: Props) {
  const { showDebugValues, isSetAcceptablePriceImpactEnabled } = useSettings();

  const [, setEditingOrderState] = useEditingOrderState();

  const setEditingOrderKey = useCallback(() => {
    setEditingOrderState({ orderKey: p.order.key, source: "PositionsList" });
  }, [p.order.key, setEditingOrderState]);

  const isInClosedPool = useSelector(makeSelectIsSizeOrderInClosedPool(p.order.key));
  // gmsol can cancel a swap order but never update it, so the editor would only reach a refusal.
  const isGmsolSwap = p.order.solana !== undefined && isSwapOrderType(p.order.orderType);
  const isEditable = !isInClosedPool && !isGmsolSwap;

  const isCurrentMarket = useSelector(selectTradeboxSelectedOrderKey) === getOrderTradeboxKey(p.order);

  return p.isLarge ? (
    <OrderItemLarge
      order={p.order}
      hideActions={p.hideActions}
      showDebugValues={showDebugValues}
      isSetAcceptablePriceImpactEnabled={isSetAcceptablePriceImpactEnabled}
      onToggleOrder={p.onToggleOrder}
      setEditingOrderKey={isEditable ? setEditingOrderKey : undefined}
      onCancelOrder={p.onCancelOrder}
      isCanceling={p.isCanceling}
      isSelected={p.isSelected}
      setRef={p.setRef}
      isCurrentMarket={isCurrentMarket}
      onSelectOrderClick={p.onSelectOrderClick}
    />
  ) : (
    <OrderItemSmall
      order={p.order}
      isSetAcceptablePriceImpactEnabled={isSetAcceptablePriceImpactEnabled}
      showDebugValues={showDebugValues}
      hideActions={p.hideActions}
      onCancelOrder={p.onCancelOrder}
      setEditingOrderKey={isEditable ? setEditingOrderKey : undefined}
      isSelected={p.isSelected}
      onToggleOrder={p.onToggleOrder}
      setRef={p.setRef}
      isCurrentMarket={isCurrentMarket}
      onSelectOrderClick={p.onSelectOrderClick}
    />
  );
}

function OrderSize({
  order,
  showDebugValues,
  className,
}: {
  order: OrderInfo;
  showDebugValues: boolean | undefined;
  className?: string;
}) {
  const chainId = useSelector(selectChainId);
  const positionsInfoData = useSelector(selectPositionsInfoData);
  const tokensData = useSelector(selectTokensData);

  if (isSwapOrderType(order.orderType)) {
    if (showDebugValues) {
      return (
        <StandardTooltip
          handle={<SizeWithIcon order={order} className={className} />}
          content={
            <TooltipRows>
              <TooltipRow
                label={t`Key`}
                value={<div className="debug-key">{order.key}</div>}
                valueClassName="min-w-0 !shrink !whitespace-normal"
              />
              <TooltipRow
                label={t`Amount`}
                value={<div className="debug-key">{order.minOutputAmount.toString()}</div>}
                valueClassName="min-w-0 !shrink !whitespace-normal"
              />
            </TooltipRows>
          }
        />
      );
    }

    return <SizeWithIcon order={order} className={className} />;
  }

  const positionOrder = order as PositionOrderInfo;
  const isCollateralSwap =
    (positionOrder.shouldUnwrapNativeToken && Boolean(positionOrder.initialCollateralToken.isWrapped)) ||
    positionOrder.initialCollateralToken.address !== positionOrder.targetCollateralToken.address;

  const wrappedToken = Object.values(tokensData ?? {}).find((token) => token.isWrapped) ?? getWrappedToken(chainId);

  const position = getByKey(
    positionsInfoData,
    getPositionKey(
      positionOrder.account,
      positionOrder.marketAddress,
      positionOrder.targetCollateralToken.address,
      positionOrder.isLong
    )
  );
  const isFullClose = isFullClosePositionOrder(order, position?.sizeInUsd);

  function getCollateralLabel() {
    if (isDecreaseOrderType(positionOrder.orderType)) {
      return t`Margin delta`;
    }
    return t`Margin`;
  }

  function getCollateralText() {
    const useLivePositionMargin = isFullClose && position;
    const sourceAmount = useLivePositionMargin ? position.collateralAmount : positionOrder.initialCollateralDeltaAmount;
    const sourceToken = useLivePositionMargin ? position.collateralToken : positionOrder.initialCollateralToken;

    const collateralUsd = convertToUsd(sourceAmount, sourceToken.decimals, sourceToken.prices.minPrice)!;

    const targetCollateralAmount = convertToTokenAmount(
      collateralUsd,
      positionOrder.targetCollateralToken.decimals,
      positionOrder.targetCollateralToken.prices.minPrice
    )!;

    const decreaseMultiplier = isDecreaseOrderType(positionOrder.orderType) ? -1n : 1n;

    const signedTargetCollateralAmount = targetCollateralAmount * decreaseMultiplier;

    const tokenAmountText = formatBalanceAmount(
      signedTargetCollateralAmount,
      positionOrder.targetCollateralToken.decimals,
      positionOrder.targetCollateralToken.isNative ? wrappedToken.symbol : positionOrder.targetCollateralToken.symbol,
      { isStable: positionOrder.targetCollateralToken.isStable }
    );

    return `${tokenAmountText}`;
  }

  return (
    <StandardTooltip
      handle={<SizeWithIcon order={order} className={className} positionSizeUsd={position?.sizeInUsd} />}
      size={isTwapOrder(order) ? "wide" : "default"}
      content={
        isTwapOrder(order) ? (
          <TwapOrdersList order={order} />
        ) : (
          <TooltipContent>
            {isCollateralSwap && (
              <TooltipText>
                <Trans>
                  {formatBalanceAmount(
                    positionOrder.initialCollateralDeltaAmount,
                    positionOrder.initialCollateralToken.decimals,
                    positionOrder.initialCollateralToken[
                      positionOrder.shouldUnwrapNativeToken ? "baseSymbol" : "symbol"
                    ],
                    { isStable: positionOrder.initialCollateralToken.isStable }
                  )}{" "}
                  swapped to{" "}
                  {positionOrder.targetCollateralToken.isNative
                    ? wrappedToken.symbol
                    : positionOrder.targetCollateralToken.symbol}{" "}
                  when executed
                </Trans>
              </TooltipText>
            )}
            <TooltipRows>
              <TooltipRow label={getCollateralLabel()} value={getCollateralText()} />
              {showDebugValues && (
                <TooltipRow
                  label={t`Key`}
                  value={<div className="debug-key">{positionOrder.key}</div>}
                  valueClassName="min-w-0 !shrink !whitespace-normal"
                />
              )}
            </TooltipRows>
          </TooltipContent>
        )
      }
    />
  );
}

export function TwapOrderProgress({ order, className }: { order: TwapOrderInfo; className?: string }) {
  const content = ` (${order.numberOfParts - order.orders.length}/${order.numberOfParts})`;
  return <span className={className}>{content}</span>;
}

function SizeWithIcon({
  order,
  className,
  positionSizeUsd,
}: {
  order: OrderInfo;
  className?: string;
  positionSizeUsd?: bigint;
}) {
  if (isSwapOrderType(order.orderType)) {
    const { initialCollateralToken, targetCollateralToken, minOutputAmount, initialCollateralDeltaAmount } = order;

    const fromTokenText = formatBalanceAmount(
      initialCollateralDeltaAmount,
      initialCollateralToken.decimals,
      undefined,
      {
        isStable: initialCollateralToken.isStable,
      }
    );
    const fromTokenIcon = <TokenIcon symbol={initialCollateralToken.symbol} displaySize={18} />;

    const toTokenText = formatBalanceAmount(minOutputAmount, targetCollateralToken.decimals, undefined, {
      isStable: targetCollateralToken.isStable,
    });
    const toTokenIcon = <TokenIcon symbol={targetCollateralToken.symbol} displaySize={18} />;

    const handle = (
      <span className={className}>
        <Trans>
          <span>{fromTokenText} </span>
          {fromTokenIcon}
          <span> to </span>
          {isTwapOrder(order) ? null : <span>{toTokenText} </span>}
          {toTokenIcon}
          {isTwapOrder(order) ? (
            <TwapOrderProgress order={order} className="font-normal text-typography-secondary" />
          ) : null}
        </Trans>
      </span>
    );

    return (
      <div className={cx("inline-flex flex-wrap gap-y-8 whitespace-pre-wrap")}>
        {isTwapOrder(order) ? (
          <StandardTooltip handle={handle} size="wide" content={<TwapOrdersList order={order} />} />
        ) : (
          handle
        )}
      </div>
    );
  }

  const { sizeDeltaUsd } = order;
  if (isFullClosePositionOrderForDisplay(order, positionSizeUsd)) {
    return (
      <span className={cx(className, "hyphens-auto [overflow-wrap:anywhere]")}>
        <Trans>Full position close</Trans>
      </span>
    );
  }

  if (isMarginDepositOrder(order)) {
    const depositToken = order.initialCollateralToken;

    return (
      <span className={className}>
        {formatBalanceAmount(order.initialCollateralDeltaAmount, depositToken.decimals, depositToken.symbol, {
          isStable: depositToken.isStable,
        })}
      </span>
    );
  }

  const sizeText = <UsdValue usd={sizeDeltaUsd * (isIncreaseOrderType(order.orderType) ? 1n : -1n)} displayPlus />;

  return (
    <span className={className}>
      {sizeText} {isTwapOrder(order) && <TwapOrderProgress order={order} className="text-typography-secondary" />}
    </span>
  );
}

function MarkPrice({ order, className, isTruncated }: { order: OrderInfo; className?: string; isTruncated?: boolean }) {
  const markPrice = useMemo(() => {
    if (isSwapOrderType(order.orderType)) {
      return undefined;
    }

    const positionOrder = order as PositionOrderInfo;

    return getMarkPrice({
      prices: positionOrder.indexToken.prices,
      isIncrease: isIncreaseOrderType(positionOrder.orderType),
      isLong: positionOrder.isLong,
    });
  }, [order]);

  const positionOrder = order as PositionOrderInfo;
  const priceDecimals = calculateDisplayDecimals(
    positionOrder.indexToken?.prices?.minPrice,
    undefined,
    positionOrder.indexToken?.visualMultiplier
  );

  const markPriceParts = useMemo(() => {
    return formatUsdParts(markPrice, {
      displayDecimals: priceDecimals,
      visualMultiplier: positionOrder.indexToken?.visualMultiplier,
    });
  }, [markPrice, priceDecimals, positionOrder.indexToken?.visualMultiplier]);

  if (isTwapOrder(order) || isMarketOrderType(order.orderType)) {
    const { markSwapRatioText } = getSwapRatioText(order);
    const text = isSwapOrderType(order.orderType) ? markSwapRatioText : <NumericValue parts={markPriceParts} />;

    return (
      <StandardTooltip
        as="span"
        className={className}
        disabled={!isTruncated}
        handle={text}
        content={text}
        variant="none"
      />
    );
  }

  if (isSwapOrderType(order.orderType)) {
    const { markSwapRatioText } = getSwapRatioText(order);

    return (
      <StandardTooltip
        as="span"
        disabled={!isTruncated}
        handle={markSwapRatioText}
        content={markSwapRatioText}
        variant="none"
      />
    );
  } else {
    const positionOrder = order as PositionOrderInfo;

    return (
      <StandardTooltip
        as="span"
        handle={
          <>
            <NumericValue parts={markPriceParts} className="numbers" />
            <TooltipUnderline />
          </>
        }
        position="bottom-end"
        renderContent={() => {
          return (
            <TooltipContent>
              {isTruncated && (
                <TooltipText>
                  <NumericValue parts={markPriceParts} />
                </TooltipText>
              )}
              <TooltipText>
                <Trans>
                  Executes when oracle price is {positionOrder.triggerThresholdType}{" "}
                  {formatUsd(positionOrder.triggerPrice, {
                    displayDecimals: priceDecimals,
                    visualMultiplier: positionOrder.indexToken?.visualMultiplier,
                  })}
                </Trans>
              </TooltipText>
            </TooltipContent>
          );
        }}
      />
    );
  }
}

function TriggerPrice({
  order,
  hideActions,
  isSetAcceptablePriceImpactEnabled,
  isTruncated,
  className,
}: {
  order: OrderInfo;
  hideActions: boolean | undefined;
  isSetAcceptablePriceImpactEnabled: boolean;
  isTruncated?: boolean;
  className?: string;
}) {
  if (isTwapOrder(order)) {
    return (
      <span className={className}>
        <Trans>N/A</Trans>
      </span>
    );
  }

  if (isMarketOrderType(order.orderType)) {
    const positionOrder = order as PositionOrderInfo;
    const priceDecimals = calculateDisplayDecimals(
      positionOrder?.indexToken?.prices?.minPrice,
      undefined,
      positionOrder?.indexToken?.visualMultiplier
    );

    const handle = (
      <span className="font-medium">
        <Trans>N/A</Trans>
      </span>
    );

    const isBoundary = isBoundaryAcceptablePrice(positionOrder.acceptablePrice);

    return !isSetAcceptablePriceImpactEnabled || isBoundary ? (
      handle
    ) : (
      <StandardTooltip
        position="bottom-end"
        handle={handle}
        content={
          <TooltipRow
            label={t`Acceptable price`}
            value={
              <UsdValue
                usd={positionOrder.acceptablePrice}
                displayDecimals={priceDecimals}
                visualMultiplier={positionOrder.indexToken?.visualMultiplier}
              />
            }
          />
        }
      />
    );
  }

  if (isSwapOrderType(order.orderType)) {
    const swapOrder = order as SwapOrderInfo;
    const toAmount = swapOrder.minOutputAmount;
    const toToken = order.targetCollateralToken;
    const toAmountText = formatBalanceAmount(toAmount, toToken.decimals, toToken.symbol, {
      isStable: toToken.isStable,
    });
    const { swapRatioText, acceptablePriceText } = getSwapRatioText(order);

    return (
      <>
        {!hideActions ? (
          <StandardTooltip
            as="span"
            position="bottom-end"
            handle={
              <>
                <span className="numbers">{swapRatioText}</span>
                <TooltipUnderline />
              </>
            }
            renderContent={() => (
              <TooltipContent>
                {isTruncated && <TooltipText>{swapRatioText}</TooltipText>}
                <TooltipText>
                  {t`Receive at least ${toAmountText} if executed. Price updates based on fees and price impact.`}
                </TooltipText>
                {isSetAcceptablePriceImpactEnabled && (
                  <TooltipRow label={t`Acceptable price`} value={acceptablePriceText} />
                )}
              </TooltipContent>
            )}
          />
        ) : (
          <StandardTooltip
            as="span"
            disabled={!isTruncated}
            handle={swapRatioText}
            content={swapRatioText}
            variant="none"
          />
        )}
      </>
    );
  } else {
    const positionOrder = order as PositionOrderInfo;
    const priceDecimals = calculateDisplayDecimals(
      positionOrder?.indexToken?.prices?.minPrice,
      undefined,
      positionOrder?.indexToken?.visualMultiplier
    );

    const isBoundary = isBoundaryAcceptablePrice(positionOrder.acceptablePrice);

    const triggerPriceParts = numberParts(
      `${positionOrder.triggerThresholdType} `,
      formatUsdParts(positionOrder.triggerPrice, {
        displayDecimals: priceDecimals,
        visualMultiplier: positionOrder.indexToken?.visualMultiplier,
      })
    );

    return !isSetAcceptablePriceImpactEnabled || isBoundary ? (
      <StandardTooltip
        as="span"
        disabled={!isTruncated}
        handle={<NumericValue parts={triggerPriceParts} />}
        content={<NumericValue parts={triggerPriceParts} />}
        variant="none"
      />
    ) : (
      <StandardTooltip
        as="span"
        handle={
          <>
            <NumericValue parts={triggerPriceParts} />
            <TooltipUnderline />
          </>
        }
        position="bottom-end"
        renderContent={() => (
          <TooltipContent>
            {isTruncated && (
              <TooltipText>
                <NumericValue parts={triggerPriceParts} />
              </TooltipText>
            )}
            <TooltipRow
              label={t`Acceptable price`}
              value={
                isStopLossOrderType(positionOrder.orderType) ||
                isStopIncreaseOrderType(positionOrder.orderType) ||
                isMarginDepositOrder(positionOrder) ? (
                  "N/A"
                ) : (
                  <NumericValue
                    parts={numberParts(
                      `${positionOrder.triggerThresholdType} `,
                      formatUsdParts(positionOrder.acceptablePrice, {
                        displayDecimals: priceDecimals,
                        visualMultiplier: positionOrder.indexToken?.visualMultiplier,
                      })
                    )}
                  />
                )
              }
            />
          </TooltipContent>
        )}
      />
    );
  }
}

function OrderItemLarge({
  order,
  setRef,
  hideActions,
  onToggleOrder,
  showDebugValues,
  isSetAcceptablePriceImpactEnabled,
  setEditingOrderKey,
  onCancelOrder,
  isCanceling,
  isSelected,
  isCurrentMarket,
  onSelectOrderClick,
}: {
  order: OrderInfo;
  setRef?: (el: HTMLElement | null, orderKey: string) => void;
  hideActions: boolean | undefined;
  showDebugValues: boolean | undefined;
  isSetAcceptablePriceImpactEnabled: boolean;
  onToggleOrder: undefined | (() => void);
  setEditingOrderKey: undefined | (() => void);
  onCancelOrder: undefined | (() => void);
  isCanceling: boolean | undefined;
  isSelected: boolean | undefined;
  isCurrentMarket: boolean | undefined;
  onSelectOrderClick: undefined | (() => void);
}) {
  const marketInfoData = useSelector(selectMarketsInfoData);
  const isSwap = isSwapOrderType(order.orderType);
  const closedMarkets = useSelector(selectClosedMarkets);
  const isMarketClosed = !isSwap && getIsMarketClosed(closedMarkets, order.marketAddress);
  const { indexName, poolName, tokenSymbol } = useMemo(() => {
    const marketInfo = marketInfoData?.[order.marketAddress];

    if (!marketInfo || isSwap)
      return {
        indexName: "...",
        tokenSymbol: "...",
      };
    return {
      indexName: getMarketIndexName(marketInfo),
      poolName: getMarketPoolName(marketInfo),
      tokenSymbol: marketInfo.indexToken.symbol,
    };
  }, [isSwap, marketInfoData, order.marketAddress]);

  const { swapPathTokenSymbols, swapPathMarketFullNames } = useMemo(() => {
    if (!isSwap) return {};
    const swapPathTokenSymbols = getSwapPathTokenSymbols(marketInfoData, order.initialCollateralToken, order.swapPath);
    const swapPathMarketFullNames = getSwapPathMarketFullNames(marketInfoData, order.swapPath);
    return { swapPathTokenSymbols, swapPathMarketFullNames };
  }, [isSwap, marketInfoData, order.initialCollateralToken, order.swapPath]);

  const handleSetRef = useCallback(
    (el: HTMLElement | null) => {
      if (setRef) setRef(el, order.key);
    },
    [order.key, setRef]
  );

  const oracleSettings = useSelector(selectOracleSettings);
  const disabledCancelMarketOrderMessage = useDisabledCancelMarketOrderMessage(order, oracleSettings);
  const switchToCancelText = useSwitchToCancelText();
  const orderChange = useOrderChangeUiState(order);
  const cancelDisabledReason = disabledCancelMarketOrderMessage ?? orderChange.cancelDisabledReason;

  const [triggerPriceTruncRef, isTriggerPriceTruncated] = useIsTruncated();
  const [markPriceTruncRef, isMarkPriceTruncated] = useIsTruncated();

  const cancelButton = (
    <Button
      variant="ghost"
      className="max-2xl:px-4"
      disabled={isCanceling || Boolean(cancelDisabledReason)}
      onClick={onCancelOrder}
    >
      <CloseIcon className="size-14" />
    </Button>
  );

  return (
    <TableTr
      data-qa={`order-${order.key}`}
      hoverable={true}
      ref={handleSetRef}
      className={cx({
        "shadow-[inset_2px_0_0] shadow-cold-blue-500": isCurrentMarket,
      })}
    >
      {!hideActions && onToggleOrder && (
        <TableTd
          className={cx({ "cursor-pointer": !orderChange.cancelDisabledReason })}
          onClick={orderChange.cancelDisabledReason ? undefined : onToggleOrder}
        >
          <DisabledReasonTooltip reason={orderChange.cancelDisabledReason}>
            <Checkbox
              isChecked={isSelected}
              setIsChecked={onToggleOrder}
              disabled={Boolean(orderChange.cancelDisabledReason)}
            />
          </DisabledReasonTooltip>
        </TableTd>
      )}
      <TableTd onClick={onSelectOrderClick} className="cursor-pointer">
        {/* The icons sit before the tooltip handle, so the dotted line starts at the market name */}
        <div className="flex items-center gap-4">
          {isSwap ? (
            <SwapMarketIcons fromSymbol={swapPathTokenSymbols?.at(0)} toSymbol={swapPathTokenSymbols?.at(-1)} />
          ) : (
            <TokenIcon className="size-20" displaySize={20} symbol={tokenSymbol} />
          )}
          {isSwap ? (
            <StandardTooltip
              handle={
                <span className="font-medium">
                  <SwapMarketLabel
                    fromSymbol={swapPathTokenSymbols?.at(0)}
                    toSymbol={swapPathTokenSymbols?.at(-1)}
                    withIcons={false}
                  />
                </span>
              }
              content={
                <>
                  {swapPathMarketFullNames?.map((market, index) => (
                    <span key={market.indexName}>
                      {index > 0 && " → "}
                      <span>{market.indexName}</span>
                      <span className="subtext">[{market.poolName}]</span>
                    </span>
                  ))}
                </>
              }
            />
          ) : (
            <StandardTooltip
              handle={
                <MarketWithDirectionLabel
                  indexName={indexName}
                  isLong={order.isLong}
                  tokenSymbol={tokenSymbol}
                  withIcon={false}
                />
              }
              content={
                <TooltipRow
                  label={t`Market`}
                  value={
                    <div className="flex items-baseline">
                      <span>{indexName && indexName}</span>
                      <span className="subtext">{poolName && `[${poolName}]`}</span>
                    </div>
                  }
                />
              }
            />
          )}
        </div>
        {isMarketClosed && (
          <div className="mt-4 flex">
            <MarketClosedBadge label="marketClosed" />
          </div>
        )}
        {orderChange.label && (
          <div className="mt-4 flex">
            <OrderChangeBadge state={orderChange} />
          </div>
        )}
      </TableTd>
      <TableTd>
        <OrderItemTypeLabel order={order} />
      </TableTd>
      <TableTd>
        <OrderSize order={order} showDebugValues={showDebugValues} />
      </TableTd>

      <TableTd className="overflow-hidden">
        <div ref={triggerPriceTruncRef} className="truncate">
          <TriggerPrice
            order={order}
            hideActions={hideActions}
            isSetAcceptablePriceImpactEnabled={isSetAcceptablePriceImpactEnabled}
            isTruncated={isTriggerPriceTruncated}
          />
        </div>
      </TableTd>
      <TableTd className="overflow-hidden">
        <div ref={markPriceTruncRef} className="truncate">
          <MarkPrice order={order} isTruncated={isMarkPriceTruncated} />
        </div>
      </TableTd>
      {!hideActions && (
        <TableTd>
          <div className="inline-flex w-full items-center justify-end">
            {orderChange.finishLabel ? (
              <FinishOrderChangeButton state={orderChange} variant="ghost" withTooltip />
            ) : (
              <>
                {setEditingOrderKey && !isTwapOrder(order) && !isMarketOrderType(order.orderType) && (
                  <DisabledReasonTooltip reason={orderChange.editDisabledReason}>
                    <Button
                      variant="ghost"
                      onClick={setEditingOrderKey}
                      className="max-2xl:px-4"
                      disabled={Boolean(orderChange.editDisabledReason)}
                    >
                      <EditIcon title={t`Edit order`} className="size-16" />
                    </Button>
                  </DisabledReasonTooltip>
                )}
                {onCancelOrder ? (
                  !cancelDisabledReason && switchToCancelText ? (
                    <StandardTooltip handle={cancelButton} variant="none" content={switchToCancelText} />
                  ) : (
                    <DisabledReasonTooltip reason={cancelDisabledReason}>{cancelButton}</DisabledReasonTooltip>
                  )
                ) : null}
              </>
            )}
          </div>
        </TableTd>
      )}
    </TableTr>
  );
}

function OrderItemSmall({
  showDebugValues,
  order,
  isSetAcceptablePriceImpactEnabled,
  setEditingOrderKey,
  onCancelOrder,
  hideActions,
  isSelected,
  onToggleOrder,
  setRef,
  isCurrentMarket,
  onSelectOrderClick,
}: {
  showDebugValues: boolean;
  order: OrderInfo;
  isSetAcceptablePriceImpactEnabled: boolean;
  hideActions: boolean | undefined;
  setEditingOrderKey: undefined | (() => void);
  onCancelOrder: undefined | (() => void);
  isSelected: boolean | undefined;
  onToggleOrder: undefined | (() => void);
  setRef?: (el: HTMLElement | null, orderKey: string) => void;
  isCurrentMarket: boolean | undefined;
  onSelectOrderClick: undefined | (() => void);
}) {
  const marketInfoData = useSelector(selectMarketsInfoData);
  const closedMarkets = useSelector(selectClosedMarkets);
  const isMarketClosed = !isSwapOrderType(order.orderType) && getIsMarketClosed(closedMarkets, order.marketAddress);

  const title = useMemo(() => {
    if (isSwapOrderType(order.orderType)) {
      const swapPathTokenSymbols = getSwapPathTokenSymbols(
        marketInfoData,
        order.initialCollateralToken,
        order.swapPath
      );

      return <SwapMarketLabel fromSymbol={swapPathTokenSymbols?.at(0)} toSymbol={swapPathTokenSymbols?.at(-1)} />;
    }

    const marketInfo = marketInfoData?.[order.marketAddress];

    if (!marketInfo) {
      return "...";
    }

    const indexName = getMarketIndexName(marketInfo);

    const tokenSymbol = marketInfoData?.[order.marketAddress]?.indexToken.symbol;

    return <MarketWithDirectionLabel isLong={order.isLong} indexName={indexName} tokenSymbol={tokenSymbol} />;
  }, [
    marketInfoData,
    order.initialCollateralToken,
    order.isLong,
    order.marketAddress,
    order.orderType,
    order.swapPath,
  ]);

  const handleSetRef = useCallback(
    (el: HTMLElement | null) => {
      if (setRef) setRef(el, order.key);
    },
    [order.key, setRef]
  );

  const oracleSettings = useSelector(selectOracleSettings);
  const disabledCancelMarketOrderMessage = useDisabledCancelMarketOrderMessage(order, oracleSettings);
  const switchToCancelText = useSwitchToCancelText();
  const orderChange = useOrderChangeUiState(order);
  const cancelDisabledReason = disabledCancelMarketOrderMessage ?? orderChange.cancelDisabledReason;
  const cancelButton = (
    <Button variant="secondary" onClick={onCancelOrder} disabled={Boolean(cancelDisabledReason)}>
      {switchToCancelText ?? <Trans>Cancel</Trans>}
    </Button>
  );

  return (
    <AppCard ref={handleSetRef} dataQa={`order-${order.key}`}>
      <AppCardSection
        className={cx("relative", {
          "after:absolute after:left-10 after:top-[23px] after:h-16 after:w-2 after:-translate-y-[50%] after:bg-blue-300":
            isCurrentMarket,
        })}
      >
        <div className="flex cursor-pointer items-start gap-8" onClick={onSelectOrderClick}>
          {!hideActions && (
            <span className="flex h-20 items-center">
              <Checkbox
                isChecked={isSelected}
                setIsChecked={onToggleOrder}
                disabled={Boolean(orderChange.cancelDisabledReason)}
              ></Checkbox>
            </span>
          )}
          <div className="flex flex-wrap items-center gap-x-8 gap-y-4">
            {title}
            {isMarketClosed && <MarketClosedBadge label="marketClosed" />}
            <OrderChangeBadge state={orderChange} />
          </div>
        </div>
      </AppCardSection>
      <AppCardSection>
        {showDebugValues && (
          <div className="App-card-row">
            <div className="font-medium text-typography-secondary">
              <Trans>Key</Trans>
            </div>
            <div className="debug-key muted">{order.key}</div>
          </div>
        )}
        <div className="App-card-row">
          <div className="font-medium text-typography-secondary">
            <Trans>Order type</Trans>
          </div>
          <div>
            <OrderItemTypeLabel order={order} />
          </div>
        </div>
        <div className="App-card-row">
          <div className="font-medium text-typography-secondary">
            <Trans>Size</Trans>
          </div>
          <OrderSize order={order} showDebugValues={showDebugValues} />
        </div>
        <div className="App-card-row">
          <div className="font-medium text-typography-secondary">
            <Trans>Trigger price</Trans>
          </div>
          <div>
            <TriggerPrice
              order={order}
              hideActions={hideActions}
              isSetAcceptablePriceImpactEnabled={isSetAcceptablePriceImpactEnabled}
            />
          </div>
        </div>

        <div className="App-card-row">
          <div className="font-medium text-typography-secondary">
            <Trans>Mark price</Trans>
          </div>
          <div>
            <MarkPrice order={order} />
          </div>
        </div>
        <OrderChangeDescription state={orderChange} />
      </AppCardSection>
      {!hideActions && (
        <AppCardSection>
          <div className="flex items-center gap-8">
            {orderChange.finishLabel ? (
              <FinishOrderChangeButton state={orderChange} variant="secondary" withTooltip={false} />
            ) : (
              <>
                {setEditingOrderKey && !isTwapOrder(order) && !isMarketOrderType(order.orderType) && (
                  <Button
                    variant="secondary"
                    onClick={setEditingOrderKey}
                    disabled={Boolean(orderChange.editDisabledReason)}
                  >
                    <Trans>Edit</Trans>
                  </Button>
                )}

                {onCancelOrder ? (
                  disabledCancelMarketOrderMessage ? (
                    <StandardTooltip
                      handle={cancelButton}
                      variant="none"
                      isHandlerDisabled
                      content={disabledCancelMarketOrderMessage}
                    />
                  ) : (
                    cancelButton
                  )
                ) : null}
              </>
            )}
          </div>
          {/* the pending reason is the visible line above; a paused type has no line, so it shows here */}
          {!orderChange.pendingChange &&
            !orderChange.isLoading &&
            (orderChange.editDisabledReason || orderChange.cancelDisabledReason) && (
              <div className="mt-8 text-12 text-typography-secondary">
                {orderChange.editDisabledReason ?? orderChange.cancelDisabledReason}
              </div>
            )}
        </AppCardSection>
      )}
    </AppCard>
  );
}

function getSwapRatioText(order: OrderInfo) {
  if (!isLimitOrderType(order.orderType) && !isMarketOrderType(order.orderType)) return {};

  const fromToken = order.initialCollateralToken;
  const toToken = order.targetCollateralToken;

  const triggerRatio = (order as SwapOrderInfo).triggerRatio as TokensRatioAndSlippage;
  const isLimitSwap = isLimitSwapOrderType(order.orderType) && !order.isTwap && triggerRatio !== undefined;

  let markRatio: TokensRatio | undefined;

  if (fromToken && toToken) {
    markRatio = isLimitSwap
      ? getTokensRatioByPriceInDirection({
          fromToken,
          toToken,
          largestTokenAddress: triggerRatio.largestToken.address,
        })
      : getTokensRatioByPrice({
          fromToken,
          toToken,
          fromPrice: fromToken.prices.minPrice,
          toPrice: toToken.prices.minPrice,
        });
  }

  const ratioDecimals = calculateDisplayDecimals(triggerRatio?.ratio);

  const sign = triggerRatio?.smallestToken.address === fromToken.address ? "<" : ">";

  const swapRatioText = `${sign} ${formatAmount(
    triggerRatio?.ratio,
    USD_DECIMALS,
    ratioDecimals,
    true
  )} ${triggerRatio?.smallestToken.symbol} per ${triggerRatio?.largestToken.symbol}`;

  const markRatioDecimals = calculateDisplayDecimals(markRatio?.ratio);
  const markSwapRatioText = markRatio
    ? `${formatAmount(markRatio.ratio, USD_DECIMALS, markRatioDecimals, true)} ${markRatio.smallestToken.symbol} per ${markRatio.largestToken.symbol}`
    : "...";

  const acceptablePriceText = `${sign} ${formatAmount(triggerRatio?.acceptablePrice, USD_DECIMALS, 2, true)} ${triggerRatio?.smallestToken.symbol} / ${triggerRatio?.largestToken.symbol}`;

  return { swapRatioText, markSwapRatioText, acceptablePriceText };
}

function OrderItemTypeLabel({ order, className }: { order: OrderInfo; className?: string }) {
  const { errors, level } = useOrderErrors(order.key);

  const typeLabel = isMarginDepositOrder(order) ? t`Deposit margin` : getNameByOrderType(order.orderType, order.isTwap);

  const handle = <span className={className}>{typeLabel}</span>;

  if (errors.length === 0) {
    return <>{handle}</>;
  }

  const typeLabelWithErrors = (
    <StandardTooltip
      handle={
        <span
          className={cx({
            "text-red-text": level === "error",
            "text-warning-text": level === "warning",
          })}
        >
          {handle}
        </span>
      }
      content={
        errors.length ? (
          <TooltipContent>
            {errors.map((error) => (
              <Fragment key={error.key}>
                <TooltipText>
                  <span
                    className={cx({
                      "text-red-text": error.level === "error",
                      "text-warning-text": error.level === "warning",
                    })}
                  >
                    {error.msg}
                  </span>
                </TooltipText>
                {error.action}
              </Fragment>
            ))}
          </TooltipContent>
        ) : null
      }
    />
  );

  const frozenError = errors.find((error) => error.key === FROZEN_ORDER_ERROR_KEY);

  if (!frozenError) {
    return typeLabelWithErrors;
  }

  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
      {typeLabelWithErrors}
      <StandardTooltip
        as="span"
        variant="none"
        className="whitespace-nowrap rounded-4 bg-yellow-300/20 px-4 py-2 text-12 font-medium text-yellow-text"
        handle={<Trans>Frozen</Trans>}
        content={<span className={cx({ "text-red-text": frozenError.level === "error" })}>{frozenError.msg}</span>}
      />
    </div>
  );
}

import { t, Trans } from "@lingui/macro";

import { getAvailableTradeQuote } from "domain/synthetics/trade/utils/common";
import { Token } from "domain/tokens";
import { FULL_POSITION_CLOSE_SIZE_DELTA_USD } from "domain/tpsl/utils";
import { formatPercentage, getBasisPoints } from "lib/numbers";
import { getWrappedToken } from "sdk/configs/tokens";
import { bigMath } from "sdk/utils/bigmath";
import {
  getAutoCancelOrdersCount,
  isDecreaseOrderType,
  isIncreaseOrderType,
  isLimitOrderType,
  isMarketOrderType,
  isOrderForPosition,
  isPositionOrder,
  isSwapOrder,
  isSwapOrderType,
  isTriggerDecreaseOrderType,
  isTwapOrder,
  isTwapPositionOrder,
  isTwapSwapOrder,
} from "sdk/utils/orders";
import type { CreateOrderTxnParams, DecreasePositionOrderParams } from "sdk/utils/orderTransactions";
import { getIncreaseEvaluationIndexPrice, getShouldUseMaxPrice } from "sdk/utils/prices";
import type { UserReferralInfo } from "sdk/utils/referrals/types";
import { getDecreasePositionSizeDeltaInTokens } from "sdk/utils/trade/decrease";
import {
  DecreasePositionMarginState,
  getTriggerDecreaseRemainingPositionMarginState,
} from "sdk/utils/trade/decreaseMarginCheck";
import {
  getIncreaseResultingPositionMarginState,
  getIsMaxLeverageMarginReason,
  PositionMarginState,
} from "sdk/utils/trade/increaseMarginCheck";
import {
  getTwapIncreasePartsGrossCollateralUsd,
  getTwapIncreaseSequentialMarginState,
  TwapIncreaseSequentialMarginState,
} from "sdk/utils/trade/twapIncreaseMarginCheck";

import { DepositMarginAction, ReplaceMarginDepositAction } from "components/MarginRemediation/MarginRemediationActions";

import { getMarginDepositProjections, getMarginDepositRiskLevel, isMarginDepositOrder } from "./marginDeposit";
import { getFeeItem, getIsHighPriceImpact, getPriceImpactByAcceptablePrice } from "../fees";
import { JitLiquidityInfo, getJitMaxReservedUsd } from "../jit/utils";
import { MarketsInfoData, getAvailableUsdLiquidityForPosition } from "../markets";
import {
  ClosingPool,
  formatMarketClosingDate,
  getClosingPoolTargetName,
  getIsSizeIncreasePendingOrder,
} from "../markets/closingMarkets";
import { PositionInfo, PositionInfoLoaded, PositionsInfoData } from "../positions";
import { convertToTokenAmount, convertToUsd } from "../tokens";
import {
  FindSwapPath,
  IncreasePositionAmounts,
  NextPositionValues,
  getAcceptablePriceInfo,
  getDecreasePositionAmounts,
  getIncreasePositionAmounts,
  getMaxSwapPathLiquidity,
  getNextPositionValuesForIncreaseTrade,
} from "../trade";
import { OrderError, OrderInfo, OrderType, PositionOrderInfo, SwapOrderInfo, TwapOrderInfo } from "./types";
import { getIsMaxLeverageExceeded } from "../trade/utils/validation";
import {
  getIsIncreaseResultingPositionLiquidatable,
  getIsPositionLiquidatedBeforeTrigger,
} from "../trade/utils/warnings";

function getSwapOrderTitle() {
  return t`Swap`;
}

function getPositionOrderTitle(p: { orderType: OrderType; isLong: boolean; indexToken: Token; sizeDeltaUsd: bigint }) {
  const { orderType, isLong, indexToken } = p;

  const longShortText = isLong ? t`Long` : t`Short`;
  const increaseOrDecreaseText = isIncreaseOrderType(orderType) ? t`Increase` : t`Decrease`;

  return t`${increaseOrDecreaseText}: ${indexToken.symbol} ${longShortText}`;
}

export function getOrderTypeLabel(orderType: OrderType) {
  const orderTypeLabels = {
    [OrderType.MarketSwap]: t`Market Swap`,
    [OrderType.LimitSwap]: t`Limit Swap`,
    [OrderType.MarketIncrease]: t`Market Increase`,
    [OrderType.LimitIncrease]: t`Limit Increase`,
    [OrderType.MarketDecrease]: t`Market Decrease`,
    [OrderType.LimitDecrease]: t`Limit Decrease`,
    [OrderType.StopLossDecrease]: t`Stop-Loss Decrease`,
    [OrderType.Liquidation]: t`Liquidation`,
    [OrderType.StopIncrease]: undefined,
  };

  return orderTypeLabels[orderType];
}

export function setOrderInfoTitle(order: OrderInfo, indexToken?: Token) {
  let title: string | undefined = undefined;

  if (isSwapOrderType(order.orderType)) {
    title = getSwapOrderTitle();
  } else {
    title = indexToken
      ? getPositionOrderTitle({
          orderType: order.orderType,
          isLong: order.isLong,
          indexToken,
          sizeDeltaUsd: order.sizeDeltaUsd,
        })
      : undefined;
  }

  if (title) {
    order.title = title;
  }

  return order;
}

function getMarginDepositOrderErrors(p: {
  order: PositionOrderInfo;
  positionsInfoData: PositionsInfoData | undefined;
  minCollateralUsd: bigint | undefined;
  userReferralInfo: UserReferralInfo | undefined;
  proDiscountFactor: bigint | undefined;
  feeDiscountFactor?: bigint;
}): OrderError[] {
  const { order, positionsInfoData, minCollateralUsd, userReferralInfo } = p;

  if (!positionsInfoData) {
    return [];
  }

  const position = Object.values(positionsInfoData).find((pos) => isOrderForPosition(order, pos.key));

  if (!position) {
    return [
      {
        msg: t`This margin deposit's position was closed, but the deposit is still active. Cancel it to reclaim its funds.`,
        level: "error",
        key: "marginDepositNoPosition",
      },
    ];
  }

  const projections = getMarginDepositProjections({
    position,
    depositAmount: order.initialCollateralDeltaAmount,
    triggerPrice: order.triggerPrice,
    minCollateralUsd,
    userReferralInfo,
    proDiscountFactor: p.proDiscountFactor,
    feeDiscountFactor: p.feeDiscountFactor,
    pendingFeesUsd: position.pendingBorrowingFeesUsd + position.pendingFundingFeesUsd,
  });

  const riskLevel = getMarginDepositRiskLevel({
    isLong: order.isLong,
    triggerPrice: order.triggerPrice,
    currentLiqPrice: position.liquidationPrice,
    nextLiqPrice: projections?.nextLiqPrice,
  });

  if (riskLevel === "insufficient") {
    return [
      {
        msg: (
          <Trans>
            This margin deposit may not execute: it would not leave the position above the liquidation requirement at
            the trigger price. Increase the deposit amount or move the trigger farther from liquidation.
          </Trans>
        ),
        action: (
          <ReplaceMarginDepositAction positionKey={position.key} orderKey={order.key} isTooltipLine>
            <Trans>Increase the deposit amount</Trans>
          </ReplaceMarginDepositAction>
        ),
        level: "error",
        key: "marginDepositInsufficient",
      },
    ];
  }

  if (riskLevel === "beyondCurrentLiq") {
    return [
      {
        msg: t`This margin deposit may not execute before liquidation: its trigger is at or beyond the estimated liquidation price`,
        level: "warning",
        key: "marginDepositBeyondLiqPrice",
      },
    ];
  }

  return [];
}

function getIncreasePositionMarginAction(positionKey: string | undefined) {
  return (
    <DepositMarginAction positionKey={positionKey} isTooltipLine>
      <Trans>Increase the position's margin</Trans>
    </DepositMarginAction>
  );
}

function getMaxLeverageOrderError(positionKey: string | undefined): OrderError {
  return {
    msg: (
      <Trans>
        This order may fail to execute because the resulting position would exceed the maximum allowed leverage.
        Increase the position's margin or reduce the order size before it triggers.
      </Trans>
    ),
    action: getIncreasePositionMarginAction(positionKey),
    key: "maxLeverage",
    level: "error",
  };
}

function getTwapMaxLeverageOrderError(positionKey: string | undefined): OrderError {
  return {
    msg: (
      <Trans>
        Parts of this order may not execute: the resulting position would exceed the maximum allowed leverage when they
        trigger. Increase the position's margin or cancel the order.
      </Trans>
    ),
    action: getIncreasePositionMarginAction(positionKey),
    key: "maxLeverage",
    level: "error",
  };
}

function getResultingLiquidatableOrderError(positionKey: string | undefined): OrderError {
  return {
    key: "resultingLiquidatable",
    level: "error",
    msg: (
      <Trans>
        Order may not execute: the resulting position would be liquidatable at the trigger price. Deposit margin or
        reduce the order size.
      </Trans>
    ),
    action: (
      <DepositMarginAction positionKey={positionKey} isTooltipLine>
        <Trans context="Margin remediation action">Deposit margin</Trans>
      </DepositMarginAction>
    ),
  };
}

export const FROZEN_ORDER_ERROR_KEY = "frozen";

function getClosingPoolOrderError(
  order: OrderInfo,
  closingPool: ClosingPool | undefined,
  jitLiquidityMap: Record<string, JitLiquidityInfo> | undefined
): OrderError | undefined {
  if (!closingPool || !isPositionOrder(order) || !getIsSizeIncreasePendingOrder(order)) {
    return undefined;
  }

  const { poolName } = closingPool;
  const targetPoolName = getClosingPoolTargetName(closingPool);

  if (closingPool.isClosed) {
    return {
      msg: t`Can't fill: ${poolName} pool is closed to new size. Cancel and re-place it in the ${targetPoolName} pool.`,
      level: "error",
      key: "closingPoolClosed",
    };
  }

  const roomLeftUsd = getAvailableUsdLiquidityForPosition(
    order.marketInfo,
    order.isLong,
    getJitMaxReservedUsd(jitLiquidityMap, order.marketInfo.marketTokenAddress, order.isLong)
  );

  if (roomLeftUsd < order.sizeDeltaUsd) {
    return {
      msg: t`Too big for the room left in the ${poolName} pool. Cancel and re-place it in the ${targetPoolName} pool.`,
      level: "warning",
      key: "closingPoolNoRoom",
    };
  }

  const closingDate = formatMarketClosingDate(closingPool.closingDate);

  return {
    msg: t`${poolName} pool: won't fill after ${closingDate}. Cancel and re-place it in the ${targetPoolName} pool.`,
    level: "warning",
    key: "closingPoolClosing",
  };
}

export function getOrderErrors(p: {
  order: OrderInfo;
  marketsInfoData: MarketsInfoData;
  positionsInfoData: PositionsInfoData | undefined;
  isSetAcceptablePriceImpactEnabled: boolean;
  jitLiquidityMap?: Record<string, JitLiquidityInfo>;
  nextPositionValues?: NextPositionValues;
  minCollateralUsd?: bigint;
  userReferralInfo?: UserReferralInfo;
  proDiscountFactor: bigint | undefined;
  feeDiscountFactor?: bigint;
  resultingPositionMarginState?: PositionMarginState;
  closingPool?: ClosingPool;
  hasIncreaseOrderForPosition?: boolean;
}): { errors: OrderError[]; level: "error" | "warning" | undefined } {
  const { order, positionsInfoData, marketsInfoData, isSetAcceptablePriceImpactEnabled, jitLiquidityMap } = p;

  const closingPoolError = getClosingPoolOrderError(order, p.closingPool, jitLiquidityMap);

  if (closingPoolError && p.closingPool?.isClosed) {
    return {
      errors: [order.isFrozen ? { ...closingPoolError, key: FROZEN_ORDER_ERROR_KEY } : closingPoolError],
      level: "error",
    };
  }

  const errors: OrderError[] = closingPoolError ? [closingPoolError] : [];

  if (order.isFrozen) {
    errors.push({
      msg: isTwapOrder(order) ? (
        <Trans>
          Some TWAP parts failed to execute and are frozen. They stay open and may still execute later if conditions
          allow.
          <br />
          <br />
          See the Trades tab for the reason.
        </Trans>
      ) : (
        <Trans>
          Order failed to execute and is frozen. It stays open and may still execute later if conditions allow.
          <br />
          <br />
          See the Trades tab for the reason.
        </Trans>
      ),
      level: "warning",
      key: FROZEN_ORDER_ERROR_KEY,
    });
  }

  // only auto-cancel orders are removed with the position; the rest stay live and execute on the next position
  if (
    positionsInfoData !== undefined &&
    isTriggerDecreaseOrderType(order.orderType) &&
    !p.hasIncreaseOrderForPosition &&
    !Object.values(positionsInfoData).some((pos) => isOrderForPosition(order, pos.key))
  ) {
    errors.push({
      msg: t`No open position for this order. It can execute on a new position you open in this market and direction with the same collateral. Cancel it if you don't need it.`,
      level: "error",
      key: "decreaseNoPosition",
    });
  }

  if (isTwapOrder(order)) {
    if (isIncreaseOrderType(order.orderType) || isSwapOrderType(order.orderType)) {
      const positionOrder = order as TwapOrderInfo<PositionOrderInfo>;
      const currentLiquidity = isTwapSwapOrder(order)
        ? getMaxSwapPathLiquidity({
            marketsInfoData,
            swapPath: order.swapPath,
            initialCollateralAddress: order.initialCollateralTokenAddress,
          })
        : getAvailableUsdLiquidityForPosition(
            positionOrder.marketInfo,
            positionOrder.isLong,
            getJitMaxReservedUsd(jitLiquidityMap, positionOrder.marketInfo.marketTokenAddress, positionOrder.isLong)
          );

      const orderWithValidFromTimeExceeded = order.orders.find(
        (order) => order.validFromTime < BigInt(Math.floor(Date.now() / 1000))
      );

      if (!closingPoolError && currentLiquidity < order.sizeDeltaUsd) {
        if (orderWithValidFromTimeExceeded) {
          errors.push({
            msg: t`Parts of this order are waiting for liquidity: they will execute once sufficient liquidity is available`,
            level: "warning",
            key: "twap-liquidity1",
          });
        } else {
          errors.push({
            msg: t`Parts of this order may not execute: liquidity may be insufficient when they trigger`,
            level: "warning",
            key: "twap-liquidity2",
          });
        }
      }

      if (isIncreaseOrderType(order.orderType) && p.resultingPositionMarginState?.isLiquidatable) {
        const position = Object.values(positionsInfoData || {}).find((pos) => isOrderForPosition(order, pos.key));

        errors.push(
          getIsMaxLeverageMarginReason(p.resultingPositionMarginState.reason)
            ? getTwapMaxLeverageOrderError(position?.key)
            : getResultingLiquidatableOrderError(position?.key)
        );
      }
    }
  } else if (isPositionOrder(order) && isMarginDepositOrder(order)) {
    // the standard increase checks assume a positive size
    errors.push(
      ...getMarginDepositOrderErrors({
        order,
        positionsInfoData,
        minCollateralUsd: p.minCollateralUsd,
        userReferralInfo: p.userReferralInfo,
        proDiscountFactor: p.proDiscountFactor,
        feeDiscountFactor: p.feeDiscountFactor,
      })
    );
  } else {
    if (isSwapOrder(order)) {
      const swapPathLiquidity = getMaxSwapPathLiquidity({
        marketsInfoData,
        swapPath: order.swapPath,
        initialCollateralAddress: order.initialCollateralTokenAddress,
      });

      const minOutputUsd = convertToUsd(
        order.minOutputAmount,
        order.targetCollateralToken.decimals,
        order.targetCollateralToken.prices.maxPrice
      )!;

      if (swapPathLiquidity < minOutputUsd && !isTwapOrder(order)) {
        errors.push({
          msg: t`Order may not execute: insufficient liquidity to fill the swap at the min. receive amount. Edit the min. receive amount or reduce the swap size.`,
          level: "error",
          key: "liquidity0",
        });
      }

      const swapImpactFeeItem = getFeeItem(
        order.swapPathStats?.totalSwapPriceImpactDeltaUsd,
        convertToUsd(
          order.initialCollateralDeltaAmount,
          order.initialCollateralToken.decimals,
          order.initialCollateralToken.prices.maxPrice
        )
      );

      if (getIsHighPriceImpact(undefined, swapImpactFeeItem)) {
        errors.push({
          msg: t`Swap price impact is high`,
          level: "warning",
          key: "highPriceImpact",
        });
      }
    }

    const positionOrder = order as PositionOrderInfo;

    const position = Object.values(positionsInfoData || {}).find((pos) => isOrderForPosition(positionOrder, pos.key));
    const sizeDeltaInTokens =
      position && isDecreaseOrderType(positionOrder.orderType)
        ? getDecreasePositionSizeDeltaInTokens({
            sizeInUsd: position.sizeInUsd,
            sizeInTokens: position.sizeInTokens,
            sizeDeltaUsd: positionOrder.sizeDeltaUsd,
            isLong: position.isLong,
          })
        : undefined;

    if (
      isSetAcceptablePriceImpactEnabled &&
      [OrderType.LimitDecrease, OrderType.LimitIncrease].includes(positionOrder.orderType) &&
      (!isDecreaseOrderType(positionOrder.orderType) || sizeDeltaInTokens !== undefined) &&
      !isTwapOrder(order)
    ) {
      const isIncrease = isIncreaseOrderType(positionOrder.orderType);
      const isGmsol = positionOrder.marketInfo.tradeMath === "gmsol";
      // a full-close order stores MaxUint256 as its size
      const sizeDeltaUsd =
        !isIncrease &&
        position &&
        (!isGmsol || positionOrder.sizeDeltaUsd === FULL_POSITION_CLOSE_SIZE_DELTA_USD) &&
        positionOrder.sizeDeltaUsd > position.sizeInUsd
          ? position.sizeInUsd
          : positionOrder.sizeDeltaUsd;
      // an EVM order executes at its trigger price, where the contract values its impact
      const marketInfo = isGmsol
        ? positionOrder.marketInfo
        : {
            ...positionOrder.marketInfo,
            indexToken: {
              ...positionOrder.marketInfo.indexToken,
              prices: { minPrice: positionOrder.triggerPrice, maxPrice: positionOrder.triggerPrice },
            },
          };
      const currentPriceInfo = getAcceptablePriceInfo({
        marketInfo,
        isIncrease,
        isLimit: isLimitOrderType(positionOrder.orderType),
        isLong: positionOrder.isLong,
        indexPrice: positionOrder.triggerPrice,
        sizeDeltaUsd,
        sizeDeltaInTokens,
        positionSizeInUsd: isGmsol || isIncrease ? undefined : position?.sizeInUsd,
        positionSizeInTokens: isGmsol || isIncrease ? undefined : position?.sizeInTokens,
      });

      const { acceptablePriceDeltaBps: orderAcceptablePriceDeltaBps } = getPriceImpactByAcceptablePrice({
        sizeDeltaUsd,
        isIncrease,
        isLong: positionOrder.isLong,
        indexPrice: positionOrder.triggerPrice,
        acceptablePrice: positionOrder.acceptablePrice,
      });

      const shouldUseMaxPrice = getShouldUseMaxPrice(isIncrease, positionOrder.isLong);
      // negative when the execution price is worse than the trigger price
      const currentPriceMove =
        (currentPriceInfo.acceptablePrice - positionOrder.triggerPrice) * (shouldUseMaxPrice ? -1n : 1n);
      // EVM decides on the exact prices and rounds only the shown move, away from zero, so a breach under a basis point
      // still warns and never reads as the stored value
      const currentAcceptablePriceDeltaBps = isGmsol
        ? currentPriceInfo.acceptablePriceDeltaBps
        : (currentPriceMove < 0n ? -1n : 1n) *
          getBasisPoints(bigMath.abs(currentPriceMove), positionOrder.triggerPrice, true);
      const isBeyondAcceptablePrice = isGmsol
        ? currentAcceptablePriceDeltaBps < 0 && currentAcceptablePriceDeltaBps < orderAcceptablePriceDeltaBps
        : shouldUseMaxPrice
          ? currentPriceInfo.acceptablePrice > positionOrder.acceptablePrice
          : currentPriceInfo.acceptablePrice < positionOrder.acceptablePrice;

      if (isBeyondAcceptablePrice) {
        const priceText = positionOrder.orderType === OrderType.LimitIncrease ? t`limit` : t`trigger`;
        const formattedCurrentAcceptablePriceImpact = formatPercentage(currentAcceptablePriceDeltaBps, {
          signed: true,
        });
        const formattedOrderAcceptablePriceImpact = formatPercentage(orderAcceptablePriceDeltaBps, {
          signed: true,
        });

        errors.push({
          msg: t`Order may not execute at the ${priceText} price: the acceptable price impact (${formattedOrderAcceptablePriceImpact}) is below the current market impact (${formattedCurrentAcceptablePriceImpact}). Edit the acceptable price impact.`,
          level: "warning",
          key: "acceptablePrice",
        });
      }
    }

    if (positionOrder.orderType === OrderType.LimitIncrease && !isTwapOrder(order)) {
      const currentLiquidity = getAvailableUsdLiquidityForPosition(
        positionOrder.marketInfo,
        positionOrder.isLong,
        getJitMaxReservedUsd(jitLiquidityMap, positionOrder.marketInfo.marketTokenAddress, positionOrder.isLong)
      );

      if (!closingPoolError && currentLiquidity < positionOrder.sizeDeltaUsd) {
        errors.push({
          msg: t`Order may not execute: insufficient liquidity at the trigger price. Reduce the order size.`,
          level: "error",
          key: "liquidity1",
        });
      }

      if (positionOrder.swapPathStats?.swapPath.length) {
        const swapPathLiquidity = getMaxSwapPathLiquidity({
          marketsInfoData,
          swapPath: positionOrder.swapPath,
          initialCollateralAddress: positionOrder.initialCollateralTokenAddress,
        });

        const collateralSwapUsd = convertToUsd(
          order.initialCollateralDeltaAmount,
          order.initialCollateralToken.decimals,
          order.initialCollateralToken.prices.maxPrice
        )!;

        if (swapPathLiquidity < collateralSwapUsd) {
          errors.push({
            msg: t`Order may not execute: insufficient liquidity to swap the pay token into the collateral token at the trigger price. Reduce the order size.`,
            level: "error",
            key: "liquidity2",
          });
        }
      }
    }

    if (!position && !isMarketOrderType(order.orderType)) {
      const collateralSymbol = order.targetCollateralToken.symbol;
      const sameMarketPosition = Object.values(positionsInfoData || {}).find(
        (pos) => pos.marketAddress === order.marketAddress && pos.isLong === order.isLong
      );

      const symbol = sameMarketPosition?.collateralToken.symbol;
      const longText = sameMarketPosition?.isLong ? t`long` : t`short`;

      if (sameMarketPosition) {
        errors.push({
          msg: t`Order won't add to the existing ${longText} position: it uses ${collateralSymbol} as collateral while the position uses ${symbol}. Executing it opens a separate position.`,
          level: "warning",
          key: "collateralToken",
        });
      }
    }

    if (isDecreaseOrderType(order.orderType) && position) {
      const triggerPrice = (order as PositionOrderInfo).triggerPrice;

      const isInvalidTriggerPrice = position.isLong
        ? position.liquidationPrice === undefined
          ? undefined
          : position.liquidationPrice >= triggerPrice
        : position.liquidationPrice === undefined
          ? undefined
          : position.liquidationPrice <= triggerPrice;

      if (isInvalidTriggerPrice && !isMarketOrderType(order.orderType)) {
        errors.push({
          msg: t`Order won't execute: the trigger price is beyond the liquidation price. Edit the trigger price.`,
          level: "error",
          key: "triggerPrice",
        });
      } else if (p.resultingPositionMarginState?.isLiquidatable) {
        errors.push({
          msg: (
            <Trans>
              Order may not execute: at the trigger price, the remaining position would exceed max leverage. Edit the
              order or increase the position's margin.
            </Trans>
          ),
          action: getIncreasePositionMarginAction(position.key),
          level: "error",
          key: "remainingPositionMaxLeverage",
        });
      }

      if (order.swapPath.length) {
        const swapPathLiquidity = getMaxSwapPathLiquidity({
          marketsInfoData,
          swapPath: positionOrder.swapPath,
          initialCollateralAddress: positionOrder.initialCollateralTokenAddress,
        });

        const minOutputUsd = convertToUsd(
          order.minOutputAmount,
          order.targetCollateralToken.decimals,
          order.targetCollateralToken.prices.maxPrice
        )!;

        if (swapPathLiquidity < minOutputUsd) {
          errors.push({
            msg: t`The receive-token swap may be skipped: liquidity may be insufficient when the order triggers. The decrease still executes and you receive the collateral token unswapped.`,
            level: "warning",
            key: "swapPath",
          });
        }
      }
    }

    if (isIncreaseOrderType(order.orderType) && positionsInfoData !== undefined) {
      const isPositionLiquidatedBeforeTrigger =
        isLimitOrderType(order.orderType) &&
        getIsPositionLiquidatedBeforeTrigger({
          liqPrice: position?.liquidationPrice,
          triggerPrice: positionOrder.triggerPrice,
          isLong: positionOrder.isLong,
        });

      if (isPositionLiquidatedBeforeTrigger) {
        errors.push({
          key: "liquidatedBeforeTrigger",
          level: "warning",
          msg: t`This order may execute after the current position is liquidated and open a new position.`,
        });
      }

      const isMaxLeverageError =
        p.nextPositionValues?.nextLeverage !== undefined &&
        getIsMaxLeverageExceeded(
          p.nextPositionValues.nextLeverage,
          positionOrder.marketInfo,
          positionOrder.isLong,
          positionOrder.sizeDeltaUsd
        );

      const marginState = p.resultingPositionMarginState;
      const isPreciseFailure = marginState?.isLiquidatable === true;
      const isPreciseMaxLeverage = isPreciseFailure && getIsMaxLeverageMarginReason(marginState?.reason);

      if (isPreciseMaxLeverage || (!isPreciseFailure && isMaxLeverageError)) {
        errors.push(getMaxLeverageOrderError(position?.key));
      } else if (
        isPreciseFailure ||
        (isLimitOrderType(order.orderType) &&
          getIsIncreaseResultingPositionLiquidatable({
            currentLiqPrice: position?.liquidationPrice,
            nextLiqPrice: p.nextPositionValues?.nextLiqPrice,
            triggerPrice: positionOrder.triggerPrice,
            isLong: positionOrder.isLong,
          }))
      ) {
        errors.push(getResultingLiquidatableOrderError(position?.key));
      }
    }
  }

  const errorsLevelPriority = {
    error: 1,
    warning: 2,
  };

  let level: "error" | "warning" | undefined = undefined;
  if (errors.some((err) => err.level === "error")) {
    level = "error";
  } else if (errors.some((err) => err.level === "warning")) {
    level = "warning";
  }

  return {
    errors: errors.sort((a, b) => {
      return errorsLevelPriority[a.level] - errorsLevelPriority[b.level];
    }),
    level,
  };
}

function getTokenIndex(token: Token, referenceArray: string[]): number {
  return referenceArray.indexOf(
    token.wrappedAddress && referenceArray.includes(token.wrappedAddress) ? token.wrappedAddress : token.address
  );
}

// TWAP close parts left after a full close execute against the next position
export function getTwapCloseOrders(positionOrders: OrderInfo[]): OrderInfo[] {
  return positionOrders.filter((order) => isTwapPositionOrder(order) && isDecreaseOrderType(order.orderType));
}

// auto-cancel parts are cancelled on chain only if the close executes, so a failed close keeps them
export function getTwapClosePartsWithoutAutoCancel(twapCloseOrders: OrderInfo[]): OrderInfo[] {
  return twapCloseOrders
    .flatMap((order) => (isTwapOrder(order) ? order.orders : [order]))
    .filter((part) => !part.autoCancel);
}

// Free auto-cancel slots for TWAP close parts, which outlive an early close and then execute on the next position.
// A slot stays free for a TP and an SL the position has none of yet, even with the Auto-cancel TP/SL setting off:
// it can be turned on before they are created.
export function getTwapCloseAutoCancelSlots(positionOrders: OrderInfo[], maxAutoCancelOrders: bigint | undefined) {
  if (maxAutoCancelOrders === undefined) {
    return 0;
  }

  const hasAutoCancelOrder = (orderType: OrderType) =>
    positionOrders.some((order) => !isTwapOrder(order) && order.orderType === orderType && order.autoCancel);
  const tpSlSlots =
    Number(!hasAutoCancelOrder(OrderType.LimitDecrease)) + Number(!hasAutoCancelOrder(OrderType.StopLossDecrease));

  return Math.max(Number(maxAutoCancelOrders) - getAutoCancelOrdersCount(positionOrders) - tpSlSlots, 0);
}

// The contract cancels auto-cancel orders when any order closes their position, TP/SL and liquidation included.
// Parts execute in order, so the last ones outlive an early close and take the free auto-cancel slots.
export function withTwapCloseAutoCancel<T extends CreateOrderTxnParams<DecreasePositionOrderParams>>(
  parts: T[],
  autoCancelSlots: number
): T[] {
  const firstAutoCancelIndex = parts.length - Math.min(Math.max(autoCancelSlots, 0), parts.length);

  return parts.map((part, index) =>
    index < firstAutoCancelIndex
      ? part
      : {
          ...part,
          params: { ...part.params, autoCancel: true },
          orderPayload: { ...part.orderPayload, autoCancel: true },
        }
  );
}

export function sortPositionOrders(
  orders: (PositionOrderInfo | TwapOrderInfo<PositionOrderInfo>)[],
  tokenSortOrder?: string[]
): (PositionOrderInfo | TwapOrderInfo<PositionOrderInfo>)[] {
  return orders.sort((a, b) => {
    if (tokenSortOrder) {
      const indexA = getTokenIndex(a.marketInfo.indexToken, tokenSortOrder);
      const indexB = getTokenIndex(b.marketInfo.indexToken, tokenSortOrder);
      if (indexA !== indexB) return indexA - indexB;
    } else {
      const nameComparison = a.marketInfo.name.localeCompare(b.marketInfo.name);
      if (nameComparison) return nameComparison;
    }

    // Compare by trigger price
    const triggerPriceComparison = a.triggerPrice - b.triggerPrice;
    if (triggerPriceComparison !== 0n) return triggerPriceComparison < 0 ? -1 : 1;

    // Compare by order type
    const orderTypeComparison = a.orderType - b.orderType;
    if (orderTypeComparison) return orderTypeComparison;

    // Finally, sort by size delta USD
    return b.sizeDeltaUsd - a.sizeDeltaUsd < 0 ? -1 : 1;
  });
}

export function sortSwapOrders(
  orders: (SwapOrderInfo | TwapOrderInfo<SwapOrderInfo>)[],
  tokenSortOrder?: string[]
): (SwapOrderInfo | TwapOrderInfo<SwapOrderInfo>)[] {
  return orders.sort((a, b) => {
    if (tokenSortOrder) {
      const indexA = getTokenIndex(a.targetCollateralToken, tokenSortOrder);
      const indexB = getTokenIndex(b.targetCollateralToken, tokenSortOrder);
      if (indexA !== indexB) return indexA - indexB;
    } else {
      const collateralComparison = a.targetCollateralToken.symbol.localeCompare(b.targetCollateralToken.symbol);
      if (collateralComparison) return collateralComparison;
    }

    return a.minOutputAmount - b.minOutputAmount < 0 ? -1 : 1;
  });
}

export type OrderIncreaseProjection = {
  order: PositionOrderInfo;
  increaseAmounts: IncreasePositionAmounts;
  position: PositionInfo | undefined;
  triggerPrice: bigint;
};

export function getOrderIncreaseProjection({
  order,
  position,
  triggerPrice,
  sizeDeltaUsd,
  findSwapPath,
  uiFeeFactor,
  chainId,
  marketsInfoData,
  isSetAcceptablePriceImpactEnabled,
  userReferralInfo,
  proDiscountFactor,
  feeDiscountFactor,
}: {
  order: PositionOrderInfo;
  position: PositionInfo | undefined;
  triggerPrice: bigint | undefined;
  sizeDeltaUsd: bigint;
  findSwapPath: FindSwapPath;
  uiFeeFactor: bigint;
  chainId: number;
  marketsInfoData: MarketsInfoData | undefined;
  isSetAcceptablePriceImpactEnabled: boolean;
  userReferralInfo: UserReferralInfo | undefined;
  proDiscountFactor?: bigint;
  feeDiscountFactor?: bigint;
}): OrderIncreaseProjection | undefined {
  const marketInfo = order.marketInfo;

  if (!marketInfo || !isIncreaseOrderType(order.orderType) || triggerPrice === undefined || triggerPrice <= 0n) {
    return undefined;
  }

  const isPositionLiquidatedBeforeTrigger =
    isLimitOrderType(order.orderType) &&
    getIsPositionLiquidatedBeforeTrigger({
      liqPrice: position?.liquidationPrice,
      triggerPrice,
      isLong: order.isLong,
    });

  const positionForProjection = isPositionLiquidatedBeforeTrigger ? undefined : position;

  const increaseAmounts = getAvailableTradeQuote(marketInfo.tradeMath, () =>
    getIncreasePositionAmounts({
      marketInfo,
      indexToken: marketInfo.indexToken,
      initialCollateralToken: order.initialCollateralToken,
      collateralToken: order.targetCollateralToken,
      isLong: order.isLong,
      initialCollateralAmount: order.initialCollateralDeltaAmount,
      indexTokenAmount: convertToTokenAmount(sizeDeltaUsd, marketInfo.indexToken.decimals, triggerPrice),
      externalSwapQuote: undefined,
      triggerPrice,
      limitOrderType: order.orderType as OrderType.LimitIncrease | OrderType.StopIncrease,
      position: positionForProjection,
      findSwapPath,
      userReferralInfo,
      proDiscountFactor,
      feeDiscountFactor,
      uiFeeFactor: order.uiFeeFactor ?? uiFeeFactor,
      strategy: "independent",
      marketsInfoData,
      chainId,
      externalSwapQuoteParams: undefined,
      isSetAcceptablePriceImpactEnabled,
    })
  );

  if (!increaseAmounts || (order.initialCollateralDeltaAmount > 0n && increaseAmounts.swapStrategy.amountOut <= 0n)) {
    return undefined;
  }

  return { order, increaseAmounts, position: positionForProjection, triggerPrice };
}

export function getOrderIncreaseNextPositionValues({
  projection,
  minCollateralUsd,
  userReferralInfo,
  proDiscountFactor,
  feeDiscountFactor,
  isPnlInLeverage,
}: {
  projection: OrderIncreaseProjection | undefined;
  minCollateralUsd: bigint;
  userReferralInfo: UserReferralInfo | undefined;
  proDiscountFactor: bigint | undefined;
  feeDiscountFactor?: bigint;
  isPnlInLeverage: boolean;
}): NextPositionValues | undefined {
  if (!projection || (projection.increaseAmounts.initialCollateralAmount <= 0n && !projection.position)) {
    return undefined;
  }

  const { order, increaseAmounts, position } = projection;

  return getNextPositionValuesForIncreaseTrade({
    marketInfo: order.marketInfo,
    collateralToken: order.targetCollateralToken,
    existingPosition: position,
    isLong: order.isLong,
    collateralDeltaUsd: increaseAmounts.collateralDeltaUsd,
    collateralDeltaAmount: increaseAmounts.collateralDeltaAmount,
    sizeDeltaUsd: increaseAmounts.sizeDeltaUsd,
    sizeDeltaInTokens: increaseAmounts.sizeDeltaInTokens,
    positionPriceImpactDeltaUsd: increaseAmounts.positionPriceImpactDeltaUsd,
    indexPrice: increaseAmounts.indexPrice,
    collateralPrice: increaseAmounts.collateralPrice,
    showPnlInLeverage: isPnlInLeverage,
    minCollateralUsd,
    userReferralInfo,
    proDiscountFactor,
    feeDiscountFactor,
  });
}

export function getOrderIncreaseResultingPositionMarginState({
  projection,
  minCollateralUsd,
  userReferralInfo,
  proDiscountFactor,
  feeDiscountFactor,
}: {
  projection: OrderIncreaseProjection | undefined;
  minCollateralUsd: bigint;
  userReferralInfo: UserReferralInfo | undefined;
  proDiscountFactor?: bigint;
  feeDiscountFactor?: bigint;
}): PositionMarginState | undefined {
  if (!projection) {
    return undefined;
  }

  const { order, increaseAmounts, position, triggerPrice } = projection;

  return getIncreaseResultingPositionMarginState({
    marketInfo: order.marketInfo,
    collateralToken: order.targetCollateralToken,
    isLong: order.isLong,
    existingPosition: position,
    sizeDeltaUsd: increaseAmounts.sizeDeltaUsd,
    sizeDeltaInTokens: increaseAmounts.sizeDeltaInTokens,
    collateralDeltaAmount: increaseAmounts.collateralDeltaAmount,
    minCollateralUsd,
    userReferralInfo,
    proDiscountFactor,
    feeDiscountFactor,
    indexPriceForEvaluation: getIncreaseEvaluationIndexPrice({
      orderType: order.orderType,
      triggerPrice,
    }),
  });
}

export function getOrderDecreaseRemainingPositionMarginState({
  order,
  position,
  triggerPrice,
  sizeDeltaUsd,
  minCollateralUsd,
  minPositionSizeUsd,
  uiFeeFactor,
  userReferralInfo,
  proDiscountFactor,
  feeDiscountFactor,
  isSetAcceptablePriceImpactEnabled,
}: {
  order: PositionOrderInfo;
  position: PositionInfoLoaded | undefined;
  triggerPrice: bigint | undefined;
  sizeDeltaUsd: bigint;
  minCollateralUsd: bigint;
  minPositionSizeUsd: bigint;
  uiFeeFactor: bigint;
  userReferralInfo: UserReferralInfo | undefined;
  proDiscountFactor?: bigint;
  feeDiscountFactor?: bigint;
  isSetAcceptablePriceImpactEnabled: boolean;
}): (DecreasePositionMarginState & { unpaidCostUsd: bigint }) | undefined {
  if (
    !position ||
    !isTriggerDecreaseOrderType(order.orderType) ||
    triggerPrice === undefined ||
    triggerPrice <= 0n ||
    sizeDeltaUsd <= 0n ||
    sizeDeltaUsd >= position.sizeInUsd
  ) {
    return undefined;
  }

  const decreaseAmounts = getAvailableTradeQuote(position.marketInfo.tradeMath, () =>
    getDecreasePositionAmounts({
      marketInfo: position.marketInfo,
      collateralToken: position.collateralToken,
      isLong: position.isLong,
      position,
      closeSizeUsd: sizeDeltaUsd,
      keepLeverage: false,
      triggerPrice,
      triggerOrderType: order.orderType as OrderType.LimitDecrease | OrderType.StopLossDecrease,
      userReferralInfo,
      minCollateralUsd,
      minPositionSizeUsd,
      uiFeeFactor: order.uiFeeFactor ?? uiFeeFactor,
      isSetAcceptablePriceImpactEnabled,
      forceDecreaseSwapType: order.decreasePositionSwapType,
      proDiscountFactor,
      feeDiscountFactor,
    })
  );

  if (!decreaseAmounts) return undefined;

  const marginState = getTriggerDecreaseRemainingPositionMarginState({
    marketInfo: position.marketInfo,
    collateralToken: position.collateralToken,
    isLong: position.isLong,
    position,
    decreaseAmounts,
    collateralDeltaAmount: order.initialCollateralDeltaAmount,
    minCollateralUsd,
    minPositionSizeUsd,
    userReferralInfo,
    proDiscountFactor,
    feeDiscountFactor,
  });

  return marginState && { ...marginState, unpaidCostUsd: decreaseAmounts.unpaidCostUsd };
}

export function getTwapIncreaseOrderSequentialMarginState({
  order,
  position,
  uiFeeFactor,
  chainId,
  marketsInfoData,
  userReferralInfo,
  proDiscountFactor,
  feeDiscountFactor,
  minCollateralUsd,
}: {
  order: TwapOrderInfo<PositionOrderInfo>;
  position: PositionInfo | undefined;
  uiFeeFactor: bigint;
  chainId: number;
  marketsInfoData: MarketsInfoData | undefined;
  userReferralInfo: UserReferralInfo | undefined;
  proDiscountFactor: bigint | undefined;
  feeDiscountFactor?: bigint;
  minCollateralUsd: bigint;
}): TwapIncreaseSequentialMarginState | undefined {
  const { marketInfo } = order;
  const parts = [...order.orders].sort((a, b) => Number(a.validFromTime) - Number(b.validFromTime));
  const firstPart = parts[0];

  if (!marketInfo || !marketsInfoData || !isIncreaseOrderType(order.orderType) || !firstPart) {
    return undefined;
  }

  const partGrossCollateralUsds = getTwapIncreasePartsGrossCollateralUsd({
    marketsInfoData,
    swapPath: order.swapPath,
    initialCollateralToken: order.initialCollateralToken,
    collateralToken: order.targetCollateralToken,
    initialCollateralAmountPerPart: firstPart.initialCollateralDeltaAmount,
    numberOfParts: parts.length,
    uiFeeFactor: order.uiFeeFactor ?? uiFeeFactor,
    wrappedNativeTokenAddress: getWrappedToken(chainId).address,
  });

  if (!partGrossCollateralUsds) {
    return undefined;
  }

  const nowSeconds = Math.floor(Date.now() / 1000);

  return getTwapIncreaseSequentialMarginState({
    partSizeDeltaUsd: firstPart.sizeDeltaUsd,
    pendingFeesUsd: (position?.pendingBorrowingFeesUsd ?? 0n) + (position?.pendingFundingFeesUsd ?? 0n),
    numberOfParts: parts.length,
    partDelaysSeconds: parts.map((part) => Math.max(0, Number(part.validFromTime) - nowSeconds)),
    partGrossCollateralUsds,
    marketInfo,
    collateralToken: order.targetCollateralToken,
    isLong: order.isLong,
    existingPosition: position,
    uiFeeFactor: order.uiFeeFactor ?? uiFeeFactor,
    minCollateralUsd,
    userReferralInfo,
    proDiscountFactor,
    feeDiscountFactor,
  });
}

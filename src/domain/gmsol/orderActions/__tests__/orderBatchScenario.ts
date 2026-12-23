import { zeroAddress } from "viem";

import { getGmsolNativeToken, getGmsolTokenBySymbol, getGmsolWrappedToken } from "config/gmsol/tokenLookup";
import { composeGmsolMarkets } from "domain/gmsol/markets/composeGmsolMarkets";
import { composeGmsolOrdersInfo } from "domain/gmsol/orders/composeGmsolOrdersInfo";
import { buildGmsolTokensData } from "domain/gmsol/tokens/buildGmsolTokensData";
import type { OrderBatch } from "domain/synthetics/orders/orderBatch";
import { getOrderBatchUpdateInitial } from "domain/synthetics/orders/orderBatchUpdateInitial";
import { buildTriggerOrdersBatch, buildUpdateOrderBatch } from "domain/synthetics/orders/positionOrderBatches";
import { buildTradeboxGmsolBatch, buildTradeboxIncreaseParams } from "domain/synthetics/orders/tradeboxOrderBatch";
import { composeApiPositionInfo } from "domain/synthetics/positions/usePositionsInfo";
import type { SidecarOrderEntry } from "domain/synthetics/sidecarOrders/types";
import { getIsPositionLiquidatedBeforeTrigger } from "domain/synthetics/trade/utils/warnings";
import { buildTpSlPositionInfo, type TpSlPayloadEntry } from "domain/tpsl/sidecar";
import { ARBITRUM } from "sdk/configs/chains";
import { gmsolUnitPriceToAppTokenPrice } from "sdk/utils/gmsol";
import nativeCapture from "sdk/utils/gmsol/__tests__/fixtures/nativeMath.json";
import { mergeMarketsConfigValues } from "sdk/utils/markets";
import {
  DecreasePositionSwapType,
  OrderType,
  SwapPricingType,
  type ApiOrderInfo,
  type OrderInfo,
  type OrdersInfoData,
} from "sdk/utils/orders/types";
import { getPositionKey } from "sdk/utils/positions";
import type { PositionInfoLoaded } from "sdk/utils/positions/types";
import { getSwapPathStats } from "sdk/utils/swap";
import { getDecreasePositionAmounts } from "sdk/utils/trade/decrease";
import { getIncreasePositionAmounts } from "sdk/utils/trade/increase";
import type { DecreasePositionAmounts } from "sdk/utils/trade/types";

import { buildGmsolOrderSteps, type GmsolOrderStepsInput } from "../buildGmsolOrderSteps";
import { capturedMarketConfig as market, capturedMarketValues } from "./fixtures/solWsolUsdcMarket";

export const usd = 10n ** 30n;
export const owner = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const solIndex = getGmsolTokenBySymbol("SOL")!;
const view = nativeCapture.marketViews.find(
  ({ market: sample }) => sample.marketTokenMint === market.marketTokenAddress
)!;
function prices(range: { min: string; max: string }, decimals: number) {
  return {
    minPrice: gmsolUnitPriceToAppTokenPrice({ unitPrice: BigInt(range.min), decimals }),
    maxPrice: gmsolUnitPriceToAppTokenPrice({ unitPrice: BigInt(range.max), decimals }),
  };
}
const solPrices = prices(view.prices.index, solIndex.decimals);
const longPrices = prices(view.prices.long, getGmsolWrappedToken().decimals);
export const tokensData = buildGmsolTokensData({
  [solIndex.address]: solPrices,
  [market.longTokenAddress]: longPrices,
  [getGmsolNativeToken().address]: longPrices,
  [market.shortTokenAddress]: prices(view.prices.short, getGmsolTokenBySymbol("USDC")!.decimals),
});
// Match useGmsolRawMarketsInfo -> composeGmsolMarkets. These API records already use 30-decimal
// USD/factors; only the separate nativeMath oracle quote above is per raw token in 20-decimal USD.
// The two dates are deliberately independent historical inputs, not a simultaneous live snapshot.
export const { marketsInfoData } = composeGmsolMarkets(
  mergeMarketsConfigValues([market], [capturedMarketValues]),
  tokensData
);
export const marketInfo = marketsInfoData[market.marketTokenAddress];
export const wsol = tokensData[getGmsolWrappedToken().address];
export const sol = tokensData[getGmsolNativeToken().address];
export const usdc = tokensData[market.shortTokenAddress];

export const common = {
  chainId: ARBITRUM,
  receiver: owner,
  allowedSlippage: 50,
  executionFeeAmount: 0n,
  executionGasLimit: 0n,
  validFromTime: 0n,
  referralCode: undefined,
  uiFeeReceiver: undefined,
  autoCancel: false,
} as const;

export function makePosition(isLong = true) {
  const key = getPositionKey(owner, market.marketTokenAddress, wsol.address, isLong);
  const preview = buildTpSlPositionInfo({
    isIncrease: true,
    isLong,
    marketInfo,
    collateralToken: wsol,
    positionKey: key,
    sizeDeltaUsd: 200n * usd,
    sizeDeltaInTokens: 2_000_000_000n,
    collateralDeltaAmount: 1_000_000_000n,
    collateralUsd: 100n * usd,
    remainingCollateralUsd: 100n * usd,
    remainingCollateralAmount: 1_000_000_000n,
    entryPrice: solPrices.minPrice,
    markPrice: isLong ? solPrices.minPrice : solPrices.maxPrice,
    liquidationPrice: (isLong ? 50n : 150n) * usd,
    leverage: 20_000n,
  })!;
  const result = composeApiPositionInfo(
    {
      ...preview,
      isOpening: false,
      increasedAtTime: 1n,
      decreasedAtTime: 1n,
      contractKey: "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi",
    },
    marketsInfoData
  );
  if (!result?.marketInfo) throw Error("No position from the production position composer");
  return { ...result, marketInfo: result.marketInfo };
}

export function makeApiOrder(key: string, changes: Partial<ApiOrderInfo> = {}): ApiOrderInfo {
  const isSwap = changes.orderType === OrderType.LimitSwap || changes.orderType === OrderType.MarketSwap;
  return {
    key,
    orderAccount: key,
    account: owner,
    receiver: owner,
    cancellationReceiver: zeroAddress,
    callbackContract: zeroAddress,
    uiFeeReceiver: zeroAddress,
    marketAddress: market.marketTokenAddress,
    initialCollateralTokenAddress: wsol.address,
    swapPath: [],
    orderType: OrderType.LimitDecrease,
    decreasePositionSwapType: DecreasePositionSwapType.NoSwap,
    sizeDeltaUsd: isSwap ? 0n : 200n * usd,
    initialCollateralDeltaAmount: isSwap ? 100_000_000n : 0n,
    triggerPrice: isSwap ? usd : (120n * usd) / 10n ** BigInt(solIndex.decimals),
    acceptablePrice: (119n * usd) / 10n ** BigInt(solIndex.decimals),
    executionFee: 0n,
    callbackGasLimit: 0n,
    minOutputAmount: isSwap ? 99_000_000n : 0n,
    updatedAtTime: 1n,
    validFromTime: 0n,
    srcChainId: 0n,
    isLong: true,
    shouldUnwrapNativeToken: false,
    isFrozen: false,
    autoCancel: false,
    dataList: [],
    actionState: "pending",
    rentReceiver: owner,
    referrer: undefined,
    escrowTokens: {
      initialCollateralToken: undefined,
      finalOutputToken: wsol.address,
      longToken: undefined,
      shortToken: undefined,
    },
    ...changes,
  };
}

export function loadOrders(...apiOrders: ApiOrderInfo[]) {
  // Includes the actual convertApiOrderToOrder -> getOrderInfo scaling, routing and account attachment.
  return composeGmsolOrdersInfo(apiOrders, { marketsInfoData, tokensData, previousData: undefined }).data;
}

export function mapBatch(
  orderBatch: OrderBatch,
  position = makePosition(),
  ordersInfoData: OrdersInfoData = {},
  orderChanges?: GmsolOrderStepsInput["orderChanges"]
) {
  return buildGmsolOrderSteps({
    orderBatch,
    session: { owner },
    marketsInfoData,
    tokensData,
    positionsInfoData: { [position.key]: position },
    ordersInfoData,
    closedMarkets: undefined,
    orderChanges,
  });
}

export function makeUpdate(order: OrderInfo, changes: Partial<Parameters<typeof buildUpdateOrderBatch>[0]> = {}) {
  const batch = buildUpdateOrderBatch({
    chainId: ARBITRUM,
    order,
    existingPosition: makePosition(),
    isMarginDeposit: false,
    initial: order.isTwap || order.isSwap ? undefined : getOrderBatchUpdateInitial(order),
    isEvmNetwork: false,
    swapTriggerPrice: undefined,
    sizeDeltaUsd: undefined,
    triggerPrice: undefined,
    acceptablePrice: undefined,
    minOutputAmount: undefined,
    decreasePositionSwapType: undefined,
    executionFeeTopUp: 0n,
    executionGasLimit: undefined,
    ...changes,
  });
  if (!batch) throw Error("No update batch");
  return batch;
}

export function decrease(
  position: PositionInfoLoaded,
  sizeDeltaUsd: bigint,
  triggerOrderType?: DecreasePositionAmounts["triggerOrderType"]
) {
  return getDecreasePositionAmounts({
    marketInfo,
    collateralToken: position.collateralToken,
    isLong: position.isLong,
    position,
    closeSizeUsd: sizeDeltaUsd,
    keepLeverage: false,
    userReferralInfo: undefined,
    uiFeeFactor: 0n,
    minCollateralUsd: usd,
    minPositionSizeUsd: usd,
    isSetAcceptablePriceImpactEnabled: true,
    triggerOrderType,
    triggerPrice:
      triggerOrderType === undefined ? undefined : (triggerOrderType === OrderType.LimitDecrease ? 125n : 85n) * usd,
    forceDecreaseSwapType: DecreasePositionSwapType.NoSwap,
  });
}

export function makeTriggers(position: PositionInfoLoaded, entries: TpSlPayloadEntry[]) {
  return buildTriggerOrdersBatch({
    position,
    account: owner,
    chainId: ARBITRUM,
    marketAddress: position.marketAddress,
    indexTokenAddress: position.indexToken.address,
    collateralTokenAddress: position.collateralTokenAddress,
    isLong: position.isLong,
    isGmxAccount: false,
    isGmxAccountPosition: false,
    isOrdersLoading: false,
    autoCancelOrdersLimit: 5,
    userReferralCode: undefined,
    orderChangeApplyFee: undefined,
    entries,
  });
}

export function sidecar(amounts: DecreasePositionAmounts): SidecarOrderEntry {
  const field = (value: bigint) => ({ value, input: value.toString(), error: null });
  return {
    id: String(amounts.triggerOrderType),
    txnType: "create",
    order: null,
    mode: "keepSize",
    price: field(amounts.triggerPrice!),
    sizeUsd: field(amounts.sizeDeltaUsd),
    percentage: field(50n),
    increaseAmounts: undefined,
    decreaseAmounts: amounts,
  };
}

export function tradeboxForm(
  position: PositionInfoLoaded,
  isLimit: boolean,
  payToken = wsol,
  useAcceptablePrice = true,
  positionIsOpen = true
) {
  const triggerPrice = isLimit ? (position.isLong ? 95n : 110n) * usd : undefined;
  const previewPosition =
    !positionIsOpen ||
    (isLimit &&
      getIsPositionLiquidatedBeforeTrigger({
        liqPrice: position.liquidationPrice,
        triggerPrice,
        isLong: position.isLong,
      }))
      ? undefined
      : position;
  const amounts = getIncreasePositionAmounts({
    marketInfo,
    indexToken: marketInfo.indexToken,
    initialCollateralToken: payToken,
    collateralToken: wsol,
    initialCollateralAmount: 500_000_000n,
    indexTokenAmount: 1_000_000_000n,
    position: previewPosition,
    isLong: position.isLong,
    externalSwapQuote: undefined,
    externalSwapQuoteParams: undefined,
    userReferralInfo: undefined,
    strategy: "independent",
    limitOrderType: isLimit ? OrderType.LimitIncrease : undefined,
    triggerPrice,
    findSwapPath: (usdIn) =>
      getSwapPathStats({
        marketsInfoData,
        swapPath: [],
        initialCollateralAddress: payToken.address,
        wrappedNativeTokenAddress: wsol.address,
        usdIn,
        shouldUnwrapNativeToken: false,
        shouldApplyPriceImpact: true,
        swapPricingType: SwapPricingType.Swap,
      }),
    uiFeeFactor: 0n,
    marketsInfoData,
    chainId: ARBITRUM,
    isSetAcceptablePriceImpactEnabled: useAcceptablePrice,
  });
  const primary = buildTradeboxIncreaseParams({
    commonParams: { ...common, allowedSlippage: isLimit ? 0 : common.allowedSlippage },
    marketAddress: position.marketAddress,
    indexTokenAddress: position.indexToken.address,
    collateralTokenAddress: wsol.address,
    fromTokenAddress: payToken.address,
    increaseAmounts: amounts,
    isLong: position.isLong,
    isLimit,
    triggerPrice: amounts.triggerPrice,
  });
  const batch = (entries: SidecarOrderEntry[]) =>
    buildTradeboxGmsolBatch({
      primary,
      positionKey: position.key,
      marketInfo,
      account: owner,
      collateralAddress: wsol.address,
      chainId: ARBITRUM,
      isLong: position.isLong,
      isIncrease: true,
      isLimit,
      isTpSlEnabled: true,
      entries,
      hasSidecarError: false,
    });
  return { amounts, batch };
}

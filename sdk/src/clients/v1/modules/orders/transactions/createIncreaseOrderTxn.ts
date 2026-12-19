import concat from "lodash/concat";
import partition from "lodash/partition";
import { Abi, encodeFunctionData, type ReplacementReason, zeroAddress, zeroHash } from "viem";

import { abis } from "abis";
import type { GmxSdk } from "clients/v1";
import { simulateExecuteOrder } from "clients/v1/simulateExecuteOrder";
import { getContract } from "configs/contracts";
import { convertTokenAddress, NATIVE_TOKEN_ADDRESS } from "configs/tokens";
import { isMarketOrderType } from "utils/orders";
import { DecreasePositionSwapType, OrderTxnType, OrderType } from "utils/orders/types";
import { convertToContractPrice } from "utils/tokens";
import { TokenData, TokenPrices, TokensData } from "utils/tokens/types";
import { applySlippageToMinOut, applySlippageToPrice } from "utils/trade";

import { createCancelEncodedPayload } from "./cancelOrdersTxn";
import { createDecreaseEncodedPayload, DecreaseOrderParams } from "./createDecreaseOrderTxn";
import { getDelayedOrderKeys, getOrderChangeApplyFee } from "./orderChangeRouting";
import { createUpdateEncodedPayload } from "./updateOrderTxn";

export type PriceOverrides = {
  [address: string]: TokenPrices | undefined;
};

type IncreaseOrderParams = {
  account: string;
  marketAddress: string;
  initialCollateralAddress: string;
  targetCollateralAddress: string;
  initialCollateralAmount: bigint;
  collateralDeltaAmount: bigint;
  swapPath: string[];
  sizeDeltaUsd: bigint;
  sizeDeltaInTokens: bigint;
  acceptablePrice: bigint;
  triggerPrice: bigint | undefined;
  isLong: boolean;
  orderType: OrderType.MarketIncrease | OrderType.LimitIncrease;
  executionFee: bigint;
  allowedSlippage: number;
  skipSimulation?: boolean;
  referralCode: string | undefined;
  indexToken: TokenData;
  tokensData: TokensData;
  dataList?: string[];
};

type SecondaryOrderCommonParams = {
  account: string;
  marketAddress: string;
  swapPath: string[];
  allowedSlippage: number;
  initialCollateralAddress: string;
  receiveTokenAddress: string;
  isLong: boolean;
  indexToken: TokenData;
  txnType: OrderTxnType;
  orderType: OrderType;
  sizeDeltaUsd: bigint;
  initialCollateralDeltaAmount: bigint;
};

export type SecondaryDecreaseOrderParams = DecreaseOrderParams & SecondaryOrderCommonParams;

export type SecondaryCancelOrderParams = SecondaryOrderCommonParams & {
  orderKey: string | null;
};

export type SecondaryUpdateOrderParams = SecondaryOrderCommonParams & {
  orderKey: string;
  sizeDeltaUsd: bigint;
  acceptablePrice: bigint;
  triggerPrice: bigint;
  executionFee: bigint;
  indexToken: TokenData;
  minOutputAmount: bigint;
  autoCancel: boolean;
  decreasePositionSwapType: DecreasePositionSwapType;
};

export async function createIncreaseOrderTxn({
  sdk,
  createIncreaseOrderParams: p,
  createDecreaseOrderParams,
  cancelOrderParams,
  updateOrderParams,
}: {
  sdk: GmxSdk;
  createIncreaseOrderParams: IncreaseOrderParams;
  createDecreaseOrderParams?: SecondaryDecreaseOrderParams[];
  cancelOrderParams?: SecondaryCancelOrderParams[];
  updateOrderParams?: SecondaryUpdateOrderParams[];
}) {
  const isNativePayment = p.initialCollateralAddress === NATIVE_TOKEN_ADDRESS;

  const chainId = sdk.chainId;

  const exchangeRouter = getContract(chainId, "ExchangeRouter");
  const orderVaultAddress = getContract(chainId, "OrderVault");
  const wntCollateralAmount = isNativePayment ? p.initialCollateralAmount : 0n;
  const initialCollateralTokenAddress = convertTokenAddress(chainId, p.initialCollateralAddress, "wrapped");
  const shouldApplySlippage = isMarketOrderType(p.orderType);
  const acceptablePrice = shouldApplySlippage
    ? applySlippageToPrice(p.allowedSlippage, p.acceptablePrice, true, p.isLong)
    : p.acceptablePrice;

  // while the order change delay is on, ExchangeRouter rejects these changes, so OrderChangeRouter gets them next
  const delayedOrderKeys = await getDelayedOrderKeys(sdk, [
    ...(cancelOrderParams ?? []).flatMap(({ orderKey }) => (orderKey ? [orderKey] : [])),
    ...(updateOrderParams ?? []).map(({ orderKey }) => orderKey),
  ]);
  const isDelayed = ({ orderKey }: { orderKey: string | null }) => orderKey !== null && delayedOrderKeys.has(orderKey);
  const [delayedCancelParams, exchangeRouterCancelParams] = partition(cancelOrderParams ?? [], isDelayed);
  const [delayedUpdateParams, exchangeRouterUpdateParams] = partition(updateOrderParams ?? [], isDelayed);
  // read before the increase is sent: a failed read after it would leave the TP/SL edits unrequested
  const applyFee = delayedUpdateParams.length > 0 ? await getOrderChangeApplyFee(sdk, p.tokensData) : 0n;

  const wntAmountToIncrease = wntCollateralAmount + p.executionFee;
  const totalWntAmount = concat<undefined | SecondaryDecreaseOrderParams | SecondaryUpdateOrderParams>(
    createDecreaseOrderParams,
    exchangeRouterUpdateParams
  ).reduce((acc, p) => (p ? acc + p.executionFee : acc), wntAmountToIncrease);

  const encodedPayload = await createEncodedPayload({
    routerAbi: abis.ExchangeRouter as Abi,
    orderVaultAddress,
    totalWntAmount: wntAmountToIncrease,
    p,
    acceptablePrice,
    isNativePayment,
    initialCollateralTokenAddress,
    uiFeeReceiver: sdk.config.settings?.uiFeeReceiverAccount,
  });

  const simulationEncodedPayload = await createEncodedPayload({
    routerAbi: abis.ExchangeRouter as Abi,
    orderVaultAddress,
    totalWntAmount: wntAmountToIncrease,
    p,
    acceptablePrice,
    isNativePayment,
    initialCollateralTokenAddress,
    uiFeeReceiver: sdk.config.settings?.uiFeeReceiverAccount,
  });

  const decreaseEncodedPayload = createDecreaseEncodedPayload({
    sdk,
    orderVaultAddress,
    ps: createDecreaseOrderParams || [],
  });

  const cancelEncodedPayload = createCancelEncodedPayload(exchangeRouterCancelParams.map(({ orderKey }) => orderKey));
  const updateEncodedPayload = createUpdatesEncodedPayload(sdk, exchangeRouterUpdateParams);

  const primaryPriceOverrides: PriceOverrides = {};

  if (p.triggerPrice != undefined) {
    primaryPriceOverrides[p.indexToken.address] = {
      minPrice: p.triggerPrice,
      maxPrice: p.triggerPrice,
    };
  }

  if (!p.skipSimulation) {
    await simulateExecuteOrder(sdk, {
      tokensData: p.tokensData,
      primaryPriceOverrides,
      createMulticallPayload: simulationEncodedPayload,
      value: totalWntAmount,
    });
  }

  const finalPayload = [...encodedPayload, ...decreaseEncodedPayload, ...cancelEncodedPayload, ...updateEncodedPayload];

  const hash = await sdk.callContract(exchangeRouter, abis.ExchangeRouter as Abi, "multicall", [finalPayload], {
    value: totalWntAmount,
  });

  if (delayedCancelParams.length > 0 || delayedUpdateParams.length > 0) {
    // the requests follow only a confirmed order, so a failed one doesn't still change its TP/SL
    let replacement: ReplacementReason | undefined;
    const receipt = await sdk.publicClient.waitForTransactionReceipt({
      hash,
      onReplaced: ({ reason }) => {
        replacement = reason;
      },
    });

    // a replacement's receipt comes back for this hash: only a sped-up copy sent the order
    if (receipt.status !== "success" || (replacement !== undefined && replacement !== "repriced")) {
      return;
    }

    const toppedUpUpdateParams = delayedUpdateParams.map((p) => ({ ...p, executionFee: p.executionFee + applyFee }));

    // OrderChangeRouter takes cancelOrder, updateOrder and multicall with the ExchangeRouter selectors
    await sdk.callContract(
      getContract(chainId, "OrderChangeRouter"),
      abis.ExchangeRouter as Abi,
      "multicall",
      [
        [
          ...createCancelEncodedPayload(delayedCancelParams.map(({ orderKey }) => orderKey)),
          ...createUpdatesEncodedPayload(sdk, toppedUpUpdateParams),
        ],
      ],
      { value: toppedUpUpdateParams.reduce((acc, p) => acc + p.executionFee, 0n) }
    );
  }
}

function createUpdatesEncodedPayload(sdk: GmxSdk, updateOrderParams: SecondaryUpdateOrderParams[]) {
  return updateOrderParams.flatMap(
    ({
      orderKey,
      orderType,
      sizeDeltaUsd,
      executionFee,
      indexToken,
      acceptablePrice,
      triggerPrice,
      minOutputAmount,
      autoCancel,
      decreasePositionSwapType,
    }) =>
      createUpdateEncodedPayload({
        sdk,
        orderKey,
        orderType,
        sizeDeltaUsd,
        executionFee,
        indexToken,
        acceptablePrice,
        triggerPrice,
        minOutputAmount,
        autoCancel,
        decreasePositionSwapType,
      })
  );
}

async function createEncodedPayload({
  routerAbi,
  orderVaultAddress,
  totalWntAmount,
  p,
  acceptablePrice,
  isNativePayment,
  initialCollateralTokenAddress,
  uiFeeReceiver,
}: {
  routerAbi: Abi;
  orderVaultAddress: string;
  totalWntAmount: bigint;
  p: IncreaseOrderParams;
  acceptablePrice: bigint;
  isNativePayment: boolean;
  initialCollateralTokenAddress: string;
  uiFeeReceiver: string | undefined;
}) {
  const orderParams = createOrderParams({
    p,
    acceptablePrice,
    initialCollateralTokenAddress,
    isNativePayment,
    uiFeeReceiver,
  });
  const multicall = [
    { method: "sendWnt", params: [orderVaultAddress, totalWntAmount] },

    !isNativePayment
      ? { method: "sendTokens", params: [p.initialCollateralAddress, orderVaultAddress, p.initialCollateralAmount] }
      : undefined,

    {
      method: "createOrder",
      params: [orderParams],
    },
  ];
  return multicall.filter(Boolean).map((call) =>
    encodeFunctionData({
      abi: routerAbi,
      functionName: call!.method,
      args: call!.params,
    })
  );
}

function createOrderParams({
  p,
  acceptablePrice,
  initialCollateralTokenAddress,
  isNativePayment,
  uiFeeReceiver,
}: {
  p: IncreaseOrderParams;
  acceptablePrice: bigint;
  initialCollateralTokenAddress: string;
  isNativePayment: boolean;
  uiFeeReceiver: string | undefined;
}) {
  return {
    addresses: {
      cancellationReceiver: zeroAddress,
      receiver: p.account,
      initialCollateralToken: initialCollateralTokenAddress,
      callbackContract: zeroAddress,
      market: p.marketAddress,
      swapPath: p.swapPath,
      uiFeeReceiver: uiFeeReceiver || zeroAddress,
    },
    numbers: {
      sizeDeltaUsd: p.sizeDeltaUsd,
      initialCollateralDeltaAmount: 0n,
      triggerPrice: convertToContractPrice(p.triggerPrice ?? 0n, p.indexToken.decimals),
      acceptablePrice: convertToContractPrice(acceptablePrice, p.indexToken.decimals),
      executionFee: p.executionFee,
      callbackGasLimit: 0n,
      minOutputAmount: 0n,
      validFromTime: 0n,
    },
    orderType: p.orderType,
    decreasePositionSwapType: DecreasePositionSwapType.NoSwap,
    isLong: p.isLong,
    shouldUnwrapNativeToken: isNativePayment,
    autoCancel: false,
    referralCode: p.referralCode || zeroHash,
    dataList: p.dataList ?? [],
  };
}

export function getPendingOrderFromParams(
  chainId: number,
  txnType: OrderTxnType,
  p: DecreaseOrderParams | SecondaryUpdateOrderParams | SecondaryCancelOrderParams
) {
  const isNativeReceive = p.receiveTokenAddress === NATIVE_TOKEN_ADDRESS;

  const shouldApplySlippage = isMarketOrderType(p.orderType);
  let minOutputAmount = 0n;
  if ("minOutputUsd" in p) {
    // eslint-disable-next-line
    shouldApplySlippage ? applySlippageToMinOut(p.allowedSlippage, p.minOutputUsd) : p.minOutputUsd;
  }
  if ("minOutputAmount" in p) {
    minOutputAmount = p.minOutputAmount;
  }
  const initialCollateralTokenAddress = convertTokenAddress(chainId, p.initialCollateralAddress, "wrapped");

  const orderKey = "orderKey" in p && p.orderKey ? p.orderKey : undefined;

  return {
    txnType,
    account: p.account,
    marketAddress: p.marketAddress,
    initialCollateralTokenAddress,
    initialCollateralDeltaAmount: p.initialCollateralDeltaAmount,
    swapPath: p.swapPath,
    sizeDeltaUsd: p.sizeDeltaUsd,
    minOutputAmount: minOutputAmount,
    isLong: p.isLong,
    orderType: p.orderType,
    shouldUnwrapNativeToken: isNativeReceive,
    orderKey,
  };
}

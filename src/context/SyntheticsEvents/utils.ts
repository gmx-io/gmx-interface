import { type Abi, encodeErrorResult } from "viem";

import type { TokensBalancesUpdates } from "context/TokensBalancesContext/TokensBalancesContextProvider";
import { extendError } from "lib/errors";
import { abis } from "sdk/abis";
import { DecreasePositionSwapType } from "sdk/utils/orders/types";
import { TokenBalanceType } from "sdk/utils/tokens/types";
import { decodeOrderTwapParams } from "sdk/utils/twap/uiFeeReceiver";

import type {
  DepositCreatedEventData,
  EventLogData,
  GLVDepositCreatedEventData,
  OrderCreatedEventData,
  RelayTaskStatus,
  OrderStatus,
  PendingDepositData,
  PendingExpressTxnParams,
  PendingExpressTxns,
  PendingOrderData,
  PendingPositionsUpdates,
  PendingShiftData,
  PendingWithdrawalData,
  ShiftCreatedEventData,
  WithdrawalCreatedEventData,
} from "./types";

export function getPendingOrderKey(
  data: Omit<PendingOrderData, "txnType" | "triggerPrice" | "acceptablePrice" | "autoCancel" | "createdAt">
) {
  return [
    data.account,
    data.marketAddress,
    data.initialCollateralTokenAddress,
    data.swapPath.join("-"),
    data.shouldUnwrapNativeToken,
    data.isLong,
    data.orderType,
    data.decreasePositionSwapType,
  ].join(":");
}

export function findMatchedOrderStatus(orderList: OrderStatus[], orderData: PendingOrderData) {
  if (orderData.orderKey) {
    return orderList.find((status) => status.key === orderData.orderKey);
  }

  const matchingOrderKey = getPendingOrderKey(orderData);

  return orderList.find((status) => {
    return (status.data && matchingOrderKey === getPendingOrderKey(status.data)) || status.key === matchingOrderKey;
  });
}

export function findOrderStatusForAllocation(orderList: OrderStatus[], orderData: PendingOrderData) {
  const candidates = orderList.filter((status) => {
    const isOwn = orderData.transactionHash !== undefined && status.createdTxnHash === orderData.transactionHash;

    if (status.isViewed && !isOwn) return false;

    return orderData.orderKey || (!status.updatedTxnHash && !status.cancelledTxnHash);
  });

  return findMatchedOrderStatus(candidates, orderData);
}

export function getPendingDepositKey(data: PendingDepositData) {
  if (data.isGlvDeposit) {
    // For same-collateral markets, the contract's recordTransferIn lumps both
    // token transfers into initialLongTokenAmount (since it's the same token),
    // while the frontend splits them 50/50. Combine amounts to match the event.
    const isSameCollaterals = data.initialLongTokenAddress === data.initialShortTokenAddress;
    const longAmount = isSameCollaterals
      ? data.initialLongTokenAmount + data.initialShortTokenAmount
      : data.initialLongTokenAmount;
    const shortAmount = isSameCollaterals ? 0n : data.initialShortTokenAmount;

    return [
      data.account,
      data.glvAddress,
      data.initialLongTokenAddress,
      data.initialShortTokenAddress,
      data.longTokenSwapPath.join("-"),
      data.shortTokenSwapPath.join("-"),
      data.shouldUnwrapNativeToken,
      longAmount.toString(),
      shortAmount.toString(),
      (data.initialMarketTokenAmount ?? 0n).toString(),
    ].join(":");
  }

  if (data.initialShortTokenAddress === data.initialLongTokenAddress) {
    return [
      data.account,
      data.marketAddress,
      data.initialLongTokenAddress,
      data.longTokenSwapPath.join("-"),
      data.shouldUnwrapNativeToken,
      (data.initialLongTokenAmount + data.initialShortTokenAmount).toString(),
    ].join(":");
  }

  return [
    data.account,
    data.marketAddress,
    data.initialLongTokenAddress,
    data.initialShortTokenAddress,
    data.longTokenSwapPath.join("-"),
    data.shortTokenSwapPath.join("-"),
    data.shouldUnwrapNativeToken,
    data.initialLongTokenAmount.toString(),
    data.initialShortTokenAmount.toString(),
  ].join(":");
}

export function getPendingWithdrawalKey(data: PendingWithdrawalData) {
  return [
    data.account,
    data.marketAddress,
    data.minLongTokenAmount.toString(),
    data.marketTokenAmount.toString(),
    data.shouldUnwrapNativeToken,
  ].join(":");
}

export function getPendingShiftKey(data: PendingShiftData) {
  return [
    data.account,
    data.fromMarket,
    data.marketTokenAmount.toString(),
    data.toMarket,
    data.minMarketTokens.toString(),
  ].join(":");
}

const BYTECODE_REGEXP = /0x[a-fA-F0-9]+/;
const DECODED_REVERT_REASON_REGEXP = /^(\w+)\((.*)\)$/;

const CUSTOM_ERRORS_ABI = abis.CustomErrors as Abi;

function parseReasonArg(rawArg: string, type: string): unknown {
  if (/^u?int\d*$/.test(type)) {
    return BigInt(rawArg);
  }

  if (type === "bool") {
    return rawArg === "true";
  }

  return rawArg;
}

/** GMX Relay reports failures as decoded `ErrorName(arg,arg)` strings, not revert bytes; a reason that does not round-trip the ABI stays undecoded. */
function encodeRelayReasonAsRevertData(reason: string | undefined): string | undefined {
  const match = reason?.match(DECODED_REVERT_REASON_REGEXP);

  if (!match) {
    return undefined;
  }

  const [, errorName, joinedArgs] = match;

  const abiError = CUSTOM_ERRORS_ABI.find((item) => item.type === "error" && item.name === errorName);

  if (abiError?.type !== "error") {
    return undefined;
  }

  const rawArgs = joinedArgs === "" ? [] : joinedArgs.split(",");

  if (rawArgs.length !== abiError.inputs.length) {
    return undefined;
  }

  try {
    return encodeErrorResult({
      abi: CUSTOM_ERRORS_ABI,
      errorName,
      args: rawArgs.map((rawArg, index) => parseReasonArg(rawArg, abiError.inputs[index].type)),
    });
  } catch {
    return undefined;
  }
}

// the relay never answered: the op can still land, but whatever waits on its outcome is released as on a failure
export function getRelayOutcomeUnknownTaskIds(pendingExpressTxns: PendingExpressTxns) {
  return new Set(
    Object.values(pendingExpressTxns).flatMap((txn) => (txn.isRelayOutcomeUnknown && txn.taskId ? [txn.taskId] : []))
  );
}

export function extractRelayTaskError(relayTaskStatus: RelayTaskStatus) {
  const revertData = relayTaskStatus.revertData ?? encodeRelayReasonAsRevertData(relayTaskStatus.message);

  if (revertData) {
    return extendError(new Error(`data="${revertData}"`), {
      data: { taskId: relayTaskStatus.taskId, message: relayTaskStatus.message },
    });
  }

  const bytecodeMatch = relayTaskStatus.message?.match(BYTECODE_REGEXP);

  if (bytecodeMatch) {
    const bytecode = bytecodeMatch[0];
    return extendError(new Error(`data="${bytecode}"`), {
      data: { taskId: relayTaskStatus.taskId, message: relayTaskStatus.message },
    });
  }

  return extendError(new Error(`Relay task cancelled, unknown reason`), {
    data: { taskId: relayTaskStatus.taskId, message: relayTaskStatus.message },
  });
}

export function removePendingExpressTxnDebits(
  updates: TokensBalancesUpdates,
  pendingExpressTxn: Partial<PendingExpressTxnParams>
): TokensBalancesUpdates {
  const balanceType = pendingExpressTxn.isGmxAccount ? TokenBalanceType.GmxAccount : TokenBalanceType.Wallet;
  const newUpdates = { ...updates };

  Object.entries(pendingExpressTxn.payAmounts ?? {}).forEach(([tokenAddress, amount]) => {
    const update = newUpdates[tokenAddress];

    if (update?.balanceType !== balanceType) {
      return;
    }

    // pending debits of a token are summed, and a balance refresh can drop them, so give back at most what is left
    const diff = (update.diff ?? 0n) + amount;

    if (diff < 0n) {
      newUpdates[tokenAddress] = { ...update, diff };
    } else {
      delete newUpdates[tokenAddress];
    }
  });

  return newUpdates;
}

export function removePendingExpressTxnPositionsUpdates(
  updates: PendingPositionsUpdates,
  pendingExpressTxn: Partial<PendingExpressTxnParams>
): PendingPositionsUpdates {
  const newUpdates = { ...updates };

  pendingExpressTxn.pendingPositionsKeys?.forEach((positionKey) => {
    // a later order on the same position replaces the update, and then it isn't this txn's to remove
    if (newUpdates[positionKey]?.updatedAt === pendingExpressTxn.createdAt) {
      delete newUpdates[positionKey];
    }
  });

  return newUpdates;
}

export function parseOrderCreatedEventData(eventData: EventLogData): OrderCreatedEventData {
  const uiFeeReceiver = eventData.addressItems.items.uiFeeReceiver;

  return {
    account: eventData.addressItems.items.account,
    receiver: eventData.addressItems.items.receiver,
    callbackContract: eventData.addressItems.items.callbackContract,
    marketAddress: eventData.addressItems.items.market,
    initialCollateralTokenAddress: eventData.addressItems.items.initialCollateralToken,
    swapPath: eventData.addressItems.arrayItems.swapPath,
    sizeDeltaUsd: eventData.uintItems.items.sizeDeltaUsd,
    initialCollateralDeltaAmount: eventData.uintItems.items.initialCollateralDeltaAmount,
    contractTriggerPrice: eventData.uintItems.items.triggerPrice,
    contractAcceptablePrice: eventData.uintItems.items.acceptablePrice,
    executionFee: eventData.uintItems.items.executionFee,
    callbackGasLimit: eventData.uintItems.items.callbackGasLimit,
    minOutputAmount: eventData.uintItems.items.minOutputAmount,
    updatedAtBlock: eventData.uintItems.items.updatedAtBlock,
    orderType: Number(eventData.uintItems.items.orderType),
    decreasePositionSwapType: Number(
      eventData.uintItems.items.decreasePositionSwapType ?? DecreasePositionSwapType.NoSwap
    ) as DecreasePositionSwapType,
    isLong: eventData.boolItems.items.isLong,
    shouldUnwrapNativeToken: eventData.boolItems.items.shouldUnwrapNativeToken,
    isFrozen: eventData.boolItems.items.isFrozen,
    uiFeeReceiver: uiFeeReceiver,
    externalSwapQuote: undefined,
    key: eventData.bytes32Items.items.key,
    isTwap: decodeOrderTwapParams(eventData.bytes32Items.arrayItems.dataList, uiFeeReceiver) !== undefined,
  };
}

export function parseGlvDepositCreatedEventData(eventData: EventLogData): GLVDepositCreatedEventData {
  return {
    account: eventData.addressItems.items.account,
    receiver: eventData.addressItems.items.receiver,
    callbackContract: eventData.addressItems.items.callbackContract,
    glvAddress: eventData.addressItems.items.glv,
    marketAddress: eventData.addressItems.items.market,
    initialLongTokenAddress: eventData.addressItems.items.initialLongToken,
    initialShortTokenAddress: eventData.addressItems.items.initialShortToken,
    longTokenSwapPath: eventData.addressItems.arrayItems.longTokenSwapPath,
    shortTokenSwapPath: eventData.addressItems.arrayItems.shortTokenSwapPath,
    initialLongTokenAmount: eventData.uintItems.items.initialLongTokenAmount,
    initialShortTokenAmount: eventData.uintItems.items.initialShortTokenAmount,
    initialMarketTokenAmount: eventData.uintItems.items.marketTokenAmount,
    minMarketTokens: eventData.uintItems.items.minGlvTokens,
    updatedAtBlock: eventData.uintItems.items.updatedAtBlock,
    executionFee: eventData.uintItems.items.executionFee,
    callbackGasLimit: eventData.uintItems.items.callbackGasLimit,
    shouldUnwrapNativeToken: eventData.boolItems.items.shouldUnwrapNativeToken,
    key: eventData.bytes32Items.items.key,
    isGlvDeposit: true,
  };
}

export function parseDepositCreatedEventData(eventData: EventLogData): DepositCreatedEventData {
  return {
    account: eventData.addressItems.items.account,
    receiver: eventData.addressItems.items.receiver,
    callbackContract: eventData.addressItems.items.callbackContract,
    marketAddress: eventData.addressItems.items.market,
    initialLongTokenAddress: eventData.addressItems.items.initialLongToken,
    initialShortTokenAddress: eventData.addressItems.items.initialShortToken,
    longTokenSwapPath: eventData.addressItems.arrayItems.longTokenSwapPath,
    shortTokenSwapPath: eventData.addressItems.arrayItems.shortTokenSwapPath,
    initialLongTokenAmount: eventData.uintItems.items.initialLongTokenAmount,
    initialShortTokenAmount: eventData.uintItems.items.initialShortTokenAmount,
    minMarketTokens: eventData.uintItems.items.minMarketTokens,
    updatedAtBlock: eventData.uintItems.items.updatedAtBlock,
    executionFee: eventData.uintItems.items.executionFee,
    callbackGasLimit: eventData.uintItems.items.callbackGasLimit,
    shouldUnwrapNativeToken: eventData.boolItems.items.shouldUnwrapNativeToken,
    key: eventData.bytes32Items.items.key,
    isGlvDeposit: false,
  };
}

export function parseWithdrawalCreatedEventData(eventData: EventLogData): WithdrawalCreatedEventData {
  return {
    account: eventData.addressItems.items.account,
    receiver: eventData.addressItems.items.receiver,
    callbackContract: eventData.addressItems.items.callbackContract,
    marketAddress: eventData.addressItems.items.market,
    marketTokenAmount: eventData.uintItems.items.marketTokenAmount,
    minLongTokenAmount: eventData.uintItems.items.minLongTokenAmount,
    minShortTokenAmount: eventData.uintItems.items.minShortTokenAmount,
    updatedAtBlock: eventData.uintItems.items.updatedAtBlock,
    executionFee: eventData.uintItems.items.executionFee,
    callbackGasLimit: eventData.uintItems.items.callbackGasLimit,
    shouldUnwrapNativeToken: eventData.boolItems.items.shouldUnwrapNativeToken,
    key: eventData.bytes32Items.items.key,
  };
}

export function parseGlvWithdrawalCreatedEventData(eventData: EventLogData): WithdrawalCreatedEventData {
  return {
    account: eventData.addressItems.items.account,
    receiver: eventData.addressItems.items.receiver,
    callbackContract: eventData.addressItems.items.callbackContract,
    marketAddress: eventData.addressItems.items.glv,
    marketTokenAmount: eventData.uintItems.items.glvTokenAmount,
    minLongTokenAmount: eventData.uintItems.items.minLongTokenAmount,
    minShortTokenAmount: eventData.uintItems.items.minShortTokenAmount,
    updatedAtBlock: eventData.uintItems.items.updatedAtBlock,
    executionFee: eventData.uintItems.items.executionFee,
    callbackGasLimit: eventData.uintItems.items.callbackGasLimit,
    shouldUnwrapNativeToken: eventData.boolItems.items.shouldUnwrapNativeToken,
    key: eventData.bytes32Items.items.key,
  };
}

export function parseShiftCreatedEventData(eventData: EventLogData): ShiftCreatedEventData {
  return {
    key: eventData.bytes32Items.items.key,
    account: eventData.addressItems.items.account,
    receiver: eventData.addressItems.items.receiver,
    callbackContract: eventData.addressItems.items.callbackContract,
    fromMarket: eventData.addressItems.items.fromMarket,
    toMarket: eventData.addressItems.items.toMarket,
    marketTokenAmount: eventData.uintItems.items.marketTokenAmount,
    minMarketTokens: eventData.uintItems.items.minMarketTokens,
    updatedAtTime: eventData.uintItems.items.updatedAtTime,
    executionFee: eventData.uintItems.items.executionFee,
  };
}

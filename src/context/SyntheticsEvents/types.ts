import type { Dispatch, ReactNode, SetStateAction } from "react";

import type { MultichainTransferProgress } from "domain/multichain/progress/MultichainTransferProgress";
import type { MultichainFundingHistoryItem } from "domain/multichain/types";
import type { DecreasePositionSwapType, OrderTxnType, OrderType } from "domain/synthetics/orders";
import type { SignedSubaccountApproval } from "domain/synthetics/subaccount";
import type { PendingTpSlOrderBatch } from "domain/tpsl/types";
import type { OrderMetricId } from "lib/metrics/types";
import type { StatusCode } from "sdk/utils/express";
import type { ExpressTxnParams } from "sdk/utils/express";
import type { ExecutionFeeEstimate } from "sdk/utils/orderTransactions";
import type { SignedTokenPermit } from "sdk/utils/tokens/types";
import type { ExternalSwapQuote } from "sdk/utils/trade/types";

import type { MultichainEventsState } from "./useMultichainEvents";
import type { TransitRouteEventsState } from "./useTransitRouteEvents";

type MultiTransactionStatus<TEventData> = {
  key: string;
  data?: TEventData;
  createdTxnHash?: string;
  cancelledTxnHash?: string;
  updatedTxnHash?: string;
  executedTxnHash?: string;
  createdAt: number;
  isViewed?: boolean;
};

export type PositionIncreaseEvent = {
  blockNumber: number;
  positionKey: string;
  contractPositionKey: string;
  account: string;
  marketAddress: string;
  collateralTokenAddress: string;
  sizeInUsd: bigint;
  sizeInTokens: bigint;
  collateralAmount: bigint;
  borrowingFactor: bigint;
  executionPrice: bigint;
  sizeDeltaUsd: bigint;
  sizeDeltaInTokens: bigint;
  longTokenFundingAmountPerSize: bigint;
  shortTokenFundingAmountPerSize: bigint;
  collateralDeltaAmount: bigint;
  isLong: boolean;
  orderType: OrderType;
  orderKey: string;
  increasedAtTime: bigint;
};

export type PositionDecreaseEvent = {
  blockNumber: number;
  positionKey: string;
  contractPositionKey: string;
  account: string;
  marketAddress: string;
  collateralTokenAddress: string;
  sizeInUsd: bigint;
  sizeInTokens: bigint;
  sizeDeltaUsd: bigint;
  sizeDeltaInTokens: bigint;
  collateralAmount: bigint;
  collateralDeltaAmount: bigint;
  borrowingFactor: bigint;
  longTokenFundingAmountPerSize: bigint;
  shortTokenFundingAmountPerSize: bigint;
  pnlUsd: bigint;
  executionPrice?: bigint;
  isLong: boolean;
  orderType: OrderType;
  orderKey: string;
  decreasedAtTime: bigint;
};

export type PendingPositionUpdate = {
  isIncrease: boolean;
  positionKey: string;
  sizeDeltaUsd: bigint;
  sizeDeltaInTokens: bigint;
  collateralDeltaAmount: bigint;
  updatedAt: number;
  updatedAtBlock: bigint;
  orderKey?: string;
};

export type PendingExpressTxnParams = {
  key: string;
  taskId: string | undefined;
  isGmxAccount: boolean;
  gasPaymentTokenAddress?: string;
  getShouldSuggestNativeToken?: () => Promise<boolean>;
  subaccountApproval?: SignedSubaccountApproval;
  tokenPermits?: SignedTokenPermit[];
  payAmounts?: { [tokenAddress: string]: bigint };
  pendingOrdersKeys?: string[];
  pendingPositionsKeys?: string[];
  estimatedExecutionFee?: bigint;
  estimatedExecutionGasLimit?: bigint;
  estimatedOrders?: ExecutionFeeEstimate[];
  spikeBufferGasPrice?: bigint;
  spikeBufferLimit?: ExpressTxnParams["spikeBufferLimit"];
  createdAt: number;
  metricId?: OrderMetricId;
  successMessage?: ReactNode;
  errorMessage?: ReactNode;
  isViewed?: boolean;
  sendFailed?: boolean;
  isRelayOutcomeUnknown?: boolean;
};

export type RelayTaskStatus = {
  taskId: string;
  statusCode: StatusCode;
  message?: string;
  transactionHash?: string;
  revertData?: string;
};

export type PendingPositionsUpdates = {
  [key: string]: PendingPositionUpdate | undefined;
};

export type PendingOrdersUpdates = {
  [key: string]: OrderTxnType;
};

export type SubmittedMultichainDeposit = {
  amount: bigint;
  settlementChainId: number;
  sourceChainId: number;
  tokenAddress: string;
  sentTxn: string;
};

export type SubmittedMultichainWithdrawal = {
  amount: bigint;
  settlementChainId: number;
  sourceChainId: number;
  tokenAddress: string;
  sentTxn?: string;
};

export type PendingMultichainFunding = MultichainFundingHistoryItem[];

type EventLogItems<T> = {
  [key: string]: T;
};

type EventLogArrayItems<T> = {
  [key: string]: T[];
};

export type PendingExpressTxns = {
  [key: string]: Partial<PendingExpressTxnParams>;
};

export type EventLogSection<T> = {
  items: EventLogItems<T>;
  arrayItems: EventLogArrayItems<T>;
};

export type EventLogData = {
  addressItems: EventLogSection<string>;
  uintItems: EventLogSection<bigint>;
  intItems: EventLogSection<bigint>;
  boolItems: EventLogSection<boolean>;
  bytes32Items: EventLogSection<string>;
  bytesItems: EventLogSection<string>;
  stringItems: EventLogSection<string>;
};

export type EventTxnParams = {
  transactionHash: string;
  blockNumber: number;
};

export type SyntheticsEventsContextType = MultichainEventsState &
  TransitRouteEventsState & {
    orderStatuses: OrderStatuses;
    depositStatuses: DepositStatuses;
    withdrawalStatuses: WithdrawalStatuses;
    shiftStatuses: ShiftStatuses;
    approvalStatuses: ApprovalStatuses;
    pendingOrdersUpdates: PendingOrdersUpdates;
    pendingTpSlOrderBatches: PendingTpSlOrderBatch[];
    setPendingTpSlOrderBatches: Dispatch<SetStateAction<PendingTpSlOrderBatch[]>>;
    pendingPositionsUpdates: PendingPositionsUpdates;
    positionIncreaseEvents: PositionIncreaseEvent[] | undefined;
    positionDecreaseEvents: PositionDecreaseEvent[] | undefined;
    pendingExpressTxns: PendingExpressTxns;
    relayTaskStatuses: { [taskId: string]: RelayTaskStatus };
    setPendingExpressTxn: (params: PendingExpressTxnParams) => void;
    updatePendingExpressTxn: (params: Partial<PendingExpressTxnParams>) => void;
    setPendingOrder: SetPendingOrder;
    setPendingOrderUpdate: SetPendingOrderUpdate;
    setPendingFundingFeeSettlement: SetPendingFundingFeeSettlement;
    setPendingPosition: SetPendingPosition;
    setPendingDeposit: SetPendingDeposit;
    setPendingWithdrawal: SetPendingWithdrawal;
    setPendingShift: SetPendingShift;
    setOrderStatusViewed: (key: string) => void;
    setDepositStatusViewed: (key: string) => void;
    setWithdrawalStatusViewed: (key: string) => void;
    setShiftStatusViewed: (key: string) => void;
    setMultichainTransferProgress: (progress: MultichainTransferProgress<string>) => void;
  };

export type SetPendingOrder = (data: PendingOrderData | PendingOrderData[]) => void;
export type SetPendingOrderUpdate = (data: PendingOrderData, remove?: "remove") => void;
export type SetPendingPosition = (update: PendingPositionUpdate) => void;
export type SetPendingDeposit = (data: PendingDepositData, relayResult?: Promise<void>) => void;
export type SetPendingWithdrawal = (data: PendingWithdrawalData, relayResult?: Promise<void>) => void;
export type SetPendingShift = (data: PendingShiftData) => void;
export type SetPendingFundingFeeSettlement = (data: PendingFundingFeeSettlementData) => void;

export type PendingFundingFeeSettlementData = {
  orders: PendingOrderData[];
  positions: PendingPositionUpdate[];
};

export type OrderCreatedEventData = {
  key: string;
  account: string;
  receiver: string;
  callbackContract: string;
  marketAddress: string;
  initialCollateralTokenAddress: string;
  swapPath: string[];
  sizeDeltaUsd: bigint;
  initialCollateralDeltaAmount: bigint;
  contractTriggerPrice: bigint;
  contractAcceptablePrice: bigint;
  executionFee: bigint;
  callbackGasLimit: bigint;
  minOutputAmount: bigint;
  updatedAtBlock: bigint;
  orderType: OrderType;
  decreasePositionSwapType: DecreasePositionSwapType;
  isLong: boolean;
  shouldUnwrapNativeToken: boolean;
  externalSwapQuote: undefined;
  uiFeeReceiver: string;
  isFrozen: boolean;
  isTwap: boolean;
};

export type PendingOrderData = {
  orderKey?: string;
  isTwap: boolean;
  account: string;
  marketAddress: string;
  initialCollateralTokenAddress: string;
  swapPath: string[];
  externalSwapQuote: ExternalSwapQuote | undefined;
  initialCollateralDeltaAmount: bigint;
  triggerPrice: bigint;
  acceptablePrice: bigint;
  autoCancel: boolean;
  minOutputAmount: bigint;
  expectedOutputAmount?: bigint;
  sizeDeltaUsd: bigint;
  isLong: boolean;
  decreasePositionSwapType: DecreasePositionSwapType;
  shouldUnwrapNativeToken: boolean;
  orderType: OrderType;
  referralCode?: string;
  createdAt: number;
  txnType: OrderTxnType;
  // the token the trader asked for on a close, even if they then switched to receiving the collateral
  requestedReceiveTokenAddress?: string;
  twapExitCleanup?: { chainId: number; orderKeys: string[] };
  // the wallet transaction that created the order; express creations resolve theirs through the relay task
  transactionHash?: string;
};

export type DepositCreatedEventData = {
  key: string;
  account: string;
  receiver: string;
  callbackContract: string;
  marketAddress: string;
  initialLongTokenAddress: string;
  initialShortTokenAddress: string;
  longTokenSwapPath: string[];
  shortTokenSwapPath: string[];
  initialLongTokenAmount: bigint;
  initialShortTokenAmount: bigint;
  minMarketTokens: bigint;
  updatedAtBlock: bigint;
  executionFee: bigint;
  callbackGasLimit: bigint;
  shouldUnwrapNativeToken: boolean;
  isGlvDeposit: boolean;
  marketTokenAmount?: bigint;
  isMarketDeposit?: boolean;
  initialMarketTokenAmount?: bigint;
};

export type GLVDepositCreatedEventData = DepositCreatedEventData & {
  glvAddress: string;
  isGlvDeposit: true;
};

export type PendingDepositData = {
  account: string;
  marketAddress: string;
  initialLongTokenAddress: string;
  initialShortTokenAddress: string;
  longTokenSwapPath: string[];
  shortTokenSwapPath: string[];
  initialLongTokenAmount: bigint;
  initialShortTokenAmount: bigint;
  minMarketTokens: bigint;
  shouldUnwrapNativeToken: boolean;

  /** For GLV deposits */
  isGlvDeposit: boolean;
  glvAddress?: string;
  isMarketDeposit?: boolean;
  marketTokenAmount?: bigint;
  initialMarketTokenAmount?: bigint;
};

export type WithdrawalCreatedEventData = {
  key: string;
  account: string;
  receiver: string;
  callbackContract: string;
  marketAddress: string;
  marketTokenAmount: bigint;
  minLongTokenAmount: bigint;
  minShortTokenAmount: bigint;
  updatedAtBlock: bigint;
  executionFee: bigint;
  callbackGasLimit: bigint;
  shouldUnwrapNativeToken: boolean;
};

export type PendingWithdrawalData = {
  account: string;
  marketAddress: string;
  marketTokenAmount: bigint;
  minLongTokenAmount: bigint;
  minShortTokenAmount: bigint;
  shouldUnwrapNativeToken: boolean;
};

export type ShiftCreatedEventData = {
  key: string;
  account: string;
  receiver: string;
  callbackContract: string;
  fromMarket: string;
  toMarket: string;
  marketTokenAmount: bigint;
  minMarketTokens: bigint;
  updatedAtTime: bigint;
  executionFee: bigint;
};

export type PendingShiftData = {
  account: string;
  fromMarket: string;
  marketTokenAmount: bigint;
  toMarket: string;
  minMarketTokens: bigint;
};

export type OrderStatus = MultiTransactionStatus<OrderCreatedEventData> & {
  cancellationReasonBytes?: string;
  // a delayed cancel or edit was requested, see OrderChangeHandler
  changeRequestedTxnHash?: string;
};
export type DepositStatus = MultiTransactionStatus<DepositCreatedEventData | GLVDepositCreatedEventData>;
export type WithdrawalStatus = MultiTransactionStatus<WithdrawalCreatedEventData>;
export type ShiftStatus = MultiTransactionStatus<ShiftCreatedEventData>;

export type OrderStatuses = {
  [key: string]: OrderStatus;
};

export type DepositStatuses = {
  [key: string]: DepositStatus;
};

export type WithdrawalStatuses = {
  [key: string]: WithdrawalStatus;
};

export type ShiftStatuses = {
  [key: string]: ShiftStatus;
};

export type ApprovalStatus = {
  value: bigint;
  blockNumber: bigint;
};

export type ApprovalStatuses = {
  [tokenAddress: string]: {
    [spender: string]: ApprovalStatus;
  };
};

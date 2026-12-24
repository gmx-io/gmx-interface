import type { NetworkId, SourceChainId } from "config/chains";
import type { ExpressTokenPermitBlockReason } from "domain/synthetics/express/validateMultichainExpressSubmit";
import type { DecreasePositionSwapType, OrderType } from "domain/synthetics/orders";
import type { MissedCoinsPlace } from "domain/synthetics/userFeedback";
import type { TokenPermitUnavailableReason } from "domain/tokens/tokenPermitsEligibility";
import type { ErrorData } from "lib/errors";
import type { DisplayMode } from "lib/pwa/getDisplayMode";
import type { LaunchSource } from "lib/pwa/getLaunchSource";
import type { WalletChainCapabilitiesResult } from "lib/wallets/walletCapabilities";
import type { TradeMode } from "sdk/utils/trade/types";
import type { TwapDuration } from "sdk/utils/twap/types";

export type GlobalMetricData = {
  isMobileMetamask: boolean;
  isWindowVisible: boolean;
  isAuthorised: boolean;
  isLargeAccount: boolean;
  abFlags: Record<string, boolean>;
  apiSdkMarkets?: boolean;
  apiSdkPositions?: boolean;
  apiSdkOrders?: boolean;
  isMobile: boolean;
  solanaLaunchStatus?: string;
  solanaNetworkResolved?: boolean;
  displayMode: DisplayMode;
  launchSource?: LaunchSource;
  isHomeSite: boolean;
  browserName?: string;
  browserVersion?: string;
  platform?: string;
  isInited?: boolean;
  srcChainId?: SourceChainId;
  networkId?: NetworkId;
  hasNoTrades?: boolean;
};

export enum OrderStage {
  Submitted = "submitted",
  Simulated = "simulated",
  Signed = "signed",
  TxnSubmitted = "txnSubmitted",
  Sent = "sent",
  Created = "created",
  Executed = "executed",
  Rejected = "rejected",
  Failed = "failed",
}

enum LoadingStage {
  Started = "started",
  Success = "success",
  Timeout = "timeout",
  Failed = "failed",
}

export type MeasureMetricType =
  | "positionsListLoad"
  | "marketsInfoLoad"
  | "multicall"
  | "candlesLoad"
  | "candlesDisplay"
  | "tradingDataLoad"
  | "accountInfo"
  | "syntheticsPage";

export type OrderMetricType =
  | SwapMetricData["metricType"]
  | IncreaseOrderMetricData["metricType"]
  | DecreaseOrderMetricData["metricType"]
  | EditCollateralMetricData["metricType"]
  | SwapGmMetricData["metricType"]
  | SwapGLVMetricData["metricType"]
  | ShiftGmMetricData["metricType"]
  | MultichainDepositMetricData["metricType"]
  | MultichainWithdrawalMetricData["metricType"];

export type OrderMetricId = OrderMetricData["metricId"];

export type OrderMetricData =
  | SwapMetricData
  | IncreaseOrderMetricData
  | DecreaseOrderMetricData
  | EditCollateralMetricData
  | SwapGmMetricData
  | SwapGLVMetricData
  | ShiftGmMetricData
  | MultichainDepositMetricData
  | MultichainWithdrawalMetricData;

// General metrics
export type OpenAppEvent = {
  event: "openApp";
  isError: false;
  data: {
    isRefreshed: boolean;
  };
};

export type AccountInitedEvent = {
  event: "accountInited";
  isError: false;
  data: {};
};

// Websockets
export type ViemWsClientConnected = {
  event: "viemWsClient.connected";
  isError: false;
  data: {
    chainId: number;
    rpcUrl: string;
  };
};

export type ViemWsClientDisconnected = {
  event: "viemWsClient.disconnected";
  isError: false;
  data: {
    chainId: number;
    rpcUrl: string;
  };
};

export type ViemWsClientError = {
  event: "viemWsClient.error";
  isError: true;
  data: {
    chainId: number;
    rpcUrl: string;
  };
};

export type ApiDataSource = "api" | "rpc";

// Loading measurements
export type LoadingStartEvent = {
  event: `${MeasureMetricType}.${LoadingStage.Started}`;
  isError: false;
  time?: number;
  data: {
    requestId: string;
    isFirstTimeLoad?: boolean;
    dataSource?: ApiDataSource;
  };
};

export type LoadingSuccessEvent = {
  event: `${MeasureMetricType}.${LoadingStage.Success}`;
  isError: false;
  time: number | undefined;
  data: {
    requestId: string;
    isFirstTimeLoad?: boolean;
    dataSource?: ApiDataSource;
  };
};

export type LoadingTimeoutEvent = {
  event: `${MeasureMetricType}.${LoadingStage.Timeout}`;
  isError: true;
  time: number | undefined;
  data: {
    requestId: string;
    isFirstTimeLoad?: boolean;
    dataSource?: ApiDataSource;
  };
};

export type LoadDataSourceId = "apiMarketsConfig" | "apiMarketsValues" | "rpcPositions" | "oracleCandles";

export type FailedDataSource = {
  id: LoadDataSourceId;
  host: string | undefined;
};

export type FallbackWaitEnd = "loaded" | "timeout" | "pageHidden" | "pageLeft";

export type LoadFallbackOutcome = {
  fallbackLoaded: boolean;
  fallbackTime: number;
  fallbackWaitEnd: FallbackWaitEnd;
};

export type LoadingFailedEvent = {
  event: `${MeasureMetricType}.${LoadingStage.Failed}`;
  isError: true;
  time: number | undefined;
  data: {
    requestId: string;
    isFirstTimeLoad?: boolean;
    dataSource?: ApiDataSource;
    failedSource?: LoadDataSourceId;
    failedHost?: string;
  } & Partial<LoadFallbackOutcome> &
    ErrorData;
};

export type ApiDataFallbackCounter = {
  event: "apiData.fallback";
  data: {
    domain: "markets" | "positions" | "orders" | "wsPrices" | "restPrices";
    reason: "stale" | "error" | "initial" | "timeout" | "empty" | "partial";
    chainId: number;
  };
};

export enum FreshnessMetricId {
  Tickers = `tickers`,
  Candles = "candles",
  Prices24h = "24Prices",
  MarketsValues = "marketsValues",
  MarketsConfigs = "marketsConfigs",
  ApiMarketsInfo = "apiMarketsInfo",
  ApiPositionsInfo = "apiPositionsInfo",
  ApiOrders = "apiOrders",
  ApiStakingPower = "apiStakingPower",
  Positions = "positions",
  Orders = "orders",
  Balances = "balances",
}

export type FreshnessTiming = {
  event: `freshness.${FreshnessMetricId}`;
  data: {
    chainId: number;
    metricId: FreshnessMetricId;
  };
};

export type WsPriceAgeAtSendTiming = {
  event: "wsPrices.ageAtSend";
  data: { chainId: number };
};

export type WsPriceFirstFrameTiming = {
  event: "wsPrices.firstFrame";
  data: { chainId: number };
};

export type WsPriceInterArrivalTiming = {
  event: "wsPrices.interArrival";
  data: { chainId: number };
};

export type WsStreamStatusCounter = {
  event: "wsPrices.status";
  data: { chainId: number; status: string };
};

// Transactions tracking
export type SubmittedOrderEvent = {
  event: `${OrderMetricType}.${OrderStage.Submitted}`;
  isError: false;
  data: OrderMetricData;
};

export type OrderStepTimings = {
  timeFromSubmitted: number;
  timeFromSimulated: number;
  timeFromTxnSubmitted: number;
  timeFromSent: number;
  timeFromCreated: number;
};

export type OrderSimulatedEvent = {
  event: `${OrderMetricType}.${OrderStage.Simulated}`;
  isError: false;
  time: number;
  data: OrderMetricData & OrderStepTimings;
};

export type OrderTxnSubmittedEvent = {
  event: `${OrderMetricType}.${OrderStage.TxnSubmitted}`;
  isError: false;
  time: number;
  data: OrderMetricData & OrderStepTimings;
};

export type OrderSentEvent = {
  event: `${OrderMetricType}.${OrderStage.Sent}`;
  isError: false;
  time: number | undefined;
  data: OrderMetricData & OrderStepTimings;
};

export type OrderCreatedEvent = {
  event: `${OrderMetricType}.${OrderStage.Created}`;
  isError: false;
  time: number | undefined;
  data: OrderMetricData & OrderStepTimings;
};

export type OrderTxnFailedEvent = {
  event: `${OrderMetricType}.${OrderStage.Failed | OrderStage.Rejected}`;
  isError: true;
  data: Partial<OrderMetricData & ErrorData & OrderStepTimings>;
};

export type OrderExecutedEvent = {
  event: `${OrderMetricType}.${OrderStage.Executed}`;
  isError: false;
  time: number | undefined;
  data: OrderMetricData;
};

export type OrderCancelledEvent = {
  event: `${OrderMetricType}.${OrderStage.Failed}`;
  isError: true;
  time: number | undefined;
  data: OrderMetricData & ErrorData;
};

// Fallback tracking
export type EndpointsPairRepeats = {
  repeatCount: number;
  firstTs: number;
  lastTs: number;
};

export type RpcTrackerEndpointBannedEvent = {
  event: "rpcTracker.endpoint.banned";
  isError: false;
  data: {
    chainId: number;
    chainName: string;
    endpoint: string;
    reason: string;
  };
};

export type RpcTrackerUpdateEndpointsEvent = {
  event: "rpcTracker.endpoint.updated";
  isError: false;
  data: {
    isOld: boolean;
    chainName: string;
    chainId: number;
    primary: string;
    secondary: string;
    primaryBlockGap: number | "unknown";
    secondaryBlockGap: number | "unknown";
    progressUnit?: "slot";
  } & Partial<EndpointsPairRepeats>;
};

export type RpcTrackerEndpointTiming = {
  event: "rpcTracker.endpoint.timing";
  data: {
    endpoint: string;
    chainId: number;
  };
};

export type RpcTrackerEndpointHealthEvent = {
  event: "rpcTracker.endpoint.health";
  isError: boolean;
  data: {
    chainId: number;
    chainName: string;
    endpoint: string;
    isHealthy: boolean;
  };
};

export type RpcTrackerEndpointBlockGapTiming = {
  event: "rpcTracker.endpoint.blockGap";
  data: {
    endpoint: string;
    chainId: number;
    progressUnit?: "slot";
  };
};

export type OracleKeeperUpdateEndpointsEvent = {
  event: "oracleKeeper.endpoint.updated";
  isError: false;
  data: {
    chainId: number;
    chainName: string;
    primary: string;
    secondary: string;
  } & Partial<EndpointsPairRepeats>;
};

export type OracleKeeperEndpointBannedEvent = {
  event: "oracleKeeper.endpoint.banned";
  isError: false;
  data: {
    chainId: number;
    chainName: string;
    endpoint: string;
    reason: string;
  };
};

export type OracleKeeperFailureCounter = {
  // Keep it for compatibility with old events
  event: "oracleKeeper.failure";
  data: {
    chainId: number;
    method: string;
    reason?: "timeout";
  };
};

// Multicall tracking
export type MulticallTimeoutEvent = {
  event: "multicall.timeout";
  isError: true;
  data: {
    metricType: "rpcTimeout" | "multicallTimeout" | "workerTimeout";
    isInMainThread: boolean;
    requestType?: "initial" | "retry";
    rpcProvider?: string;
    isLargeAccount?: boolean;
    errorMessage: string;
  };
};

export type MulticallErrorEvent = {
  event: "multicall.error";
  isError: true;
  data: {
    isInMainThread: boolean;
    rpcProvider?: string;
    requestType?: "initial" | "retry";
    isLargeAccount?: boolean;
    errorMessage: string;
  };
};

// Error tracking
export type ErrorEvent = {
  event: "error";
  isError: true;
  data: ErrorData;
};

export type ExpressOrderMetricData = {
  relayProvider: "gmx";
  isExpressValid: boolean;
  isOutGasTokenBalance: boolean;
  needGasTokenApproval: boolean;
  isSubaccountValid: boolean | undefined;
  isSubbaccountExpired: boolean | undefined;
  isSubaccountActionsExceeded: boolean | undefined;
  isSubaccountNonceExpired: boolean | undefined;
  approximateGasLimit: number;
  approximateL1GasLimit: number;
  gasPrice: number;
  asyncGasLimit: number | undefined;
  currentGasLimit: number;
  currentEstimationMethod: string;
  gasPaymentToken: string;
};

// Entities metric data
export type SwapMetricData = {
  metricId: `swap:${string}`;
  metricType: "swap" | "limitSwap" | "twapSwap";
  requestId: string;
  isExpress: boolean;
  isExpress1CT: boolean;
  isTwap: boolean;
  executionFeeBufferBps: number | undefined;
  hasReferralCode: boolean | undefined;
  initialCollateralTokenAddress: string | undefined;
  initialCollateralSymbol: string | undefined;
  initialCollateralAllowance: string | undefined;
  initialCollateralBalance: string | undefined;
  toTokenAddress: string | undefined;
  toTokenSymbol: string | undefined;
  initialCollateralDeltaAmount: number | undefined;
  minOutputAmount: number | undefined;
  swapPath: string[] | undefined;
  executionFee: number | undefined;
  allowedSlippage: number | undefined;
  orderType: OrderType | undefined;
  isFirstOrder: boolean | undefined;
  amountUsd: number | undefined;
  duration: TwapDuration | undefined;
  partsCount: number | undefined;
  tradeMode: TradeMode | undefined;
  expressData: ExpressOrderMetricData | undefined;
  chainId: number;
  isCollateralFromMultichain: boolean;
};

export type IncreaseOrderMetricData = PositionOrderMetricParams & {
  metricId: `position:${string}`;
  metricType: "increasePosition" | "limitOrder";
  leverage: string | undefined;
  isFirstOrder: boolean | undefined;
  isLeverageEnabled: boolean | undefined;
  initialCollateralAllowance: string | undefined;
  initialCollateralBalance: string | undefined;
  isTPSLCreated: boolean | undefined;
  slCount: number | undefined;
  tpCount: number | undefined;
  internalSwapTotalFeesBps: number | undefined;
  internalSwapTotalFeesDeltaUsd: number | undefined;
  externalSwapInTokenAddress: string | undefined;
  externalSwapOutTokenAddress: string | undefined;
  externalSwapUsdIn: number | undefined;
  externalSwapUsdOut: number | undefined;
  externalSwapFeesUsd: number | undefined;
};

export type DecreaseOrderMetricData = PositionOrderMetricParams & {
  metricId: `position:${string}`;
  metricType: "decreasePosition" | "takeProfitOrder" | "stopLossOrder";
  place: "tradeBox" | "positionSeller";
  isFullClose: boolean | undefined;
  decreaseSwapType: DecreasePositionSwapType | undefined;
  isStandalone: boolean | undefined;
};

export type PositionOrderMetricParams = {
  hasExistingPosition: boolean | undefined;
  hasReferralCode: boolean | undefined;
  marketAddress: string | undefined;
  marketName: string | undefined;
  marketIndexName: string | undefined;
  marketPoolName: string | undefined;
  initialCollateralTokenAddress: string | undefined;
  initialCollateralSymbol: string | undefined;
  initialCollateralDeltaAmount: number | undefined;
  executionFeeBufferBps: number | undefined;
  swapPath: string[] | undefined;
  sizeDeltaUsd: number | undefined;
  sizeDeltaInTokens: number | undefined;
  isTwap: boolean;
  triggerPrice: number | undefined;
  acceptablePrice: number | undefined;
  isLong: boolean | undefined;
  orderType: OrderType | undefined;
  executionFee: number | undefined;
  isExpress: boolean;
  isExpress1CT: boolean;
  requestId: string;
  priceImpactDeltaUsd: number | undefined;
  priceImpactPercentage: number | undefined;
  netRate1h: number | undefined;
  interactionId: string | undefined;
  duration: TwapDuration | undefined;
  partsCount: number | undefined;
  tradeMode: TradeMode | undefined;
  expressData: ExpressOrderMetricData | undefined;
  chainId: number;
  isCollateralFromMultichain: boolean;
};

export type EditCollateralMetricData = {
  metricId: `position:${string}`;
  metricType: "depositCollateral" | "withdrawCollateral";
  isExpress: boolean;
  isExpress1CT: boolean;
  requestId: string;
  marketAddress: string | undefined;
  isStandalone: boolean | undefined;
  marketName: string | undefined;
  initialCollateralTokenAddress: string | undefined;
  initialCollateralSymbol: string | undefined;
  initialCollateralDeltaAmount: number | undefined;
  swapPath: string[];
  isLong: boolean | undefined;
  orderType: OrderType | undefined;
  executionFee: number | undefined;
  expressData: ExpressOrderMetricData | undefined;
  chainId: number;
  isCollateralFromMultichain: boolean;
};

export type SwapGmMetricData = {
  metricId: `gm:${string}`;
  metricType: "buyGM" | "sellGM";
  chainId: number;
  isExpress: boolean;
  isExpress1CT: boolean;
  isCollateralFromMultichain: boolean;
  requestId: string;
  initialLongTokenAddress: string | undefined;
  initialShortTokenAddress: string | undefined;
  marketAddress: string | undefined;
  marketName: string | undefined;
  executionFee: number | undefined;
  longTokenAmount: number | undefined;
  shortTokenAmount: number | undefined;
  marketTokenAmount: number | undefined;
  marketTokenUsd: number | undefined;
  isFirstBuy: boolean | undefined;
};

export type ShiftGmMetricData = {
  metricId: `shift:${string}`;
  metricType: "shiftGM";
  chainId: number;
  isExpress: boolean;
  isExpress1CT: boolean;
  isCollateralFromMultichain: boolean;
  requestId: string;
  fromMarketAddress: string | undefined;
  toMarketAddress: string | undefined;
  minToMarketTokenAmount: number | undefined;
  executionFee: number | undefined;
};

export type SwapGLVMetricData = {
  metricId: `glv:${string}`;
  metricType: "buyGLV" | "sellGLV";
  chainId: number;
  isExpress: boolean;
  isExpress1CT: boolean;
  isCollateralFromMultichain: boolean;
  requestId: string;
  initialLongTokenAddress: string | undefined;
  initialShortTokenAddress: string | undefined;
  glvAddress: string | undefined;
  selectedMarketForGlv: string | undefined;
  marketName: string | undefined;
  executionFee: number | undefined;
  longTokenAmount: number | undefined;
  shortTokenAmount: number | undefined;
  glvTokenAmount: number | undefined;
  glvTokenUsd: number | undefined;
  isFirstBuy: boolean | undefined;
};

// Token permits
export type TokenPermitOutcome = "signed" | "rejected" | "failedCheck" | "fallback" | "executed";

/** Unset for permits signed in place of an approval transaction */
export type TokenPermitFlow = "oneClickActivation";

export type TokenPermitEvent = {
  event: "tokenPermit";
  isError: boolean;
  data: {
    outcome: TokenPermitOutcome;
    chainId: number;
    token: string;
    accountType: string | undefined;
    reason?: string;
    flow?: TokenPermitFlow;
    /** Links the signed, failedCheck and executed events of one permit */
    permitId?: string;
  };
};

// Missed coins
export type MissedCoinEvent = {
  event: "missedCoin.search" | "missedCoin.popup";
  isError: false;
  data: {
    coin: string;
    totalVolume: number | undefined;
    monthVolume: number | undefined;
    place: MissedCoinsPlace;
    account?: string;
    mode?: "perp" | "swap";
  };
};

// Timings
export type LongTaskTiming = { event: "longtasks.self.timing"; data: { isInitialLoad: boolean } };

export type MulticallBatchedTiming = {
  event: "multicall.batched.timing";
  data: {
    chainId: number;
    priority: string;
    callsCountBucket: string;
  };
};

export type MulticallRequestTiming = {
  event: "multicall.request.timing";
  data: {
    chainId: number;
    requestType: string;
    rpcProvider: string;
    isLargeAccount: boolean;
  };
};

export type GmxRelayPollingTiming = {
  event: "express.pollRelayTask.finalStatus";
  data: {
    status: string;
  };
};

// Counters
export type MissedMarketPricesCounter = {
  event: "missedMarketPrices";
  data: {
    marketName: string;
    source: string;
  };
};

export type AppUpdateCounter = {
  event: `pwa.update.${"offered" | "accepted" | "declined" | "reloaded"}`;
  data: {
    fromBuildId: string;
    toBuildId: string;
  };
};

export type TickersErrorsCounter = {
  event: "tickersErrors";
  data: {};
};

export type TickersPartialDataCounter = {
  event: "tickersPartialData";
  data: {};
};

export type MulticallBatchedCallCounter = {
  event: "multicall.batched.call";
  data: {
    chainId: number;
    priority: string;
    callsCountBucket: string;
  };
};

export type MulticallBatchedErrorCounter = {
  event: "multicall.batched.error";
  data: {
    chainId: number;
    priority: string;
    callsCountBucket: string;
  };
};

export type KyberSwapQuoteTiming = {
  event: "kyberSwap.quote.timing";
};

export type WorkerMulticallErrorCounter = {
  event: "worker.multicall.error";
  data: {
    errorName: string;
    errorMessage: string;
  };
};

export type MulticallRequestCounter = {
  event: `multicall.request.${"call" | "timeout" | "error"}`;
  data: {
    chainId: number;
    isInMainThread: boolean;
    requestType: string;
    rpcProvider: string;
    isLargeAccount: boolean;
  };
};

export type GetFeeDataBlockError = {
  event: "error.getFeeData.value.hash";
};

export type ImageExportError = {
  event: "error.imageExport";
  isError: true;
  data: { errorMessage: string };
};

export type SetAutoCloseOrdersAction = {
  event: "announcement.autoCloseOrders.updateExistingOrders";
};

export type SignatureProducedEvent = {
  event: "signature.produced";
  isError: false;
  data: {
    /** EIP-712 primary type ("BridgeOut", "Batch", …) or "message". */
    signaturePurpose: string;
    /** `local` is the One-Click session key or a fee-simulation key: no wallet prompt */
    signerSource: "wallet" | "local";
    signatureKind: "eoa" | "erc6492" | "erc1271" | "malformed";
    signatureBytes: number | undefined;
    ecdsaV: number | undefined;
    isOnChainRecoverableShape: boolean | undefined;
    isHighS: boolean | undefined;
    signingChainId: number;
    verificationChainId: number;
    didSwitchChain: boolean;
    isRetryAfterInvalidSignature: boolean;
    accountTypeOnSigningChain: string | undefined;
    accountTypeOnVerificationChain: string | undefined;
  };
};

export type TokenApprovalFlow =
  | "trade"
  | "editCollateral"
  | "closePosition"
  | "settleFundingFees"
  | "gmBuy"
  | "gmSell"
  | "glvBuy"
  | "glvSell"
  | "gmShift"
  | "gmxAccountDeposit"
  | "gmxAccountSend"
  | "referral"
  | "stake"
  | "claimRewards"
  | "accountTransfer"
  | "paxosTransit";

// why a token a permit could cover was approved with a transaction
export type TokenPermitSkipReason =
  | "notInFlow"
  | ExpressTokenPermitBlockReason
  | Exclude<TokenPermitUnavailableReason, "tokenNotAllowed">
  | "permitFailed";

export type TokenApprovalMetricParams = {
  flow: TokenApprovalFlow;
  isGasPaymentToken?: boolean;
  isExpress?: boolean;
  isExpress1CT?: boolean;
  // the spender is a user account rather than a contract, so it stays out of analytics
  hideSpender?: boolean;
  permitSkipReason?: TokenPermitSkipReason;
};

export type TokenApprovalEvent = {
  event: "tokenApproval";
  isError: false;
  data: Omit<TokenApprovalMetricParams, "hideSpender"> & {
    /** `batch`: approved in one wallet confirmation together with the action (EIP-5792) */
    method: "transaction" | "permit" | "batch";
    outcome: "accepted" | "rejected" | "failed";
    chainId: number;
    tokenAddress: string;
    tokenSymbol: string | undefined;
    spenderAddress: string | undefined;
    isUnlimited: boolean | undefined;
    errorContext: string | undefined;
    txErrorType: string | undefined;
  };
};

export type StakingActionEvent = {
  event: "staking.action";
  isError: false;
  data: {
    action:
      | "stake"
      | "unstakeRequest"
      | "unstakeCancel"
      | "unstakeWithdraw"
      | "claim"
      | "compound"
      | "vestDeposit"
      | "vestWithdraw"
      | "vestClaim";
    tokenSymbol: string | undefined;
    vault?: "orphan" | "gmx" | "glp" | "affiliate";
    outcome: "sent" | "rejected" | "failed";
    chainId: number;
  };
};

export type SubaccountActivationEvent = {
  event: "subaccount.activation";
  isError: false;
  data: {
    outcome: "activated" | "rejected" | "failed";
    failedStep: "keyGeneration" | "approval" | undefined;
    isNewKey: boolean;
    isGmxAccount: boolean;
    chainId: number;
  };
};

export type SubaccountSettingsUpdateEvent = {
  event: "subaccount.settingsUpdate";
  isError: false;
  data: {
    outcome: "updated" | "rejected" | "failed";
    wasExpired: boolean;
    wasActionsExceeded: boolean;
    isGmxAccount: boolean;
    chainId: number;
  };
};

export type SubaccountRemovalEvent = {
  event: "subaccount.removal";
  isError: false;
  data: {
    /** `none` when nothing was left to remove on chain; unset when it failed before a method was chosen */
    method: "none" | "signature" | "walletTxn" | undefined;
    /** `unknown`: the relay didn't confirm, the next attempt finds out on chain */
    outcome: "removed" | "rejected" | "failed" | "unknown";
    chainId: number;
  };
};

export type WalletBatchOutcome =
  | "sent"
  | "confirmed"
  | "rejected"
  | "upgradeRejected"
  | "unsupported"
  | "failed"
  | "statusUnknown"
  // the result of a `statusUnknown` batch, learned when the next send of its flow asks the wallet
  | "confirmedLate"
  | "failedLate";

export type WalletBatchEvent = {
  event: "walletBatch";
  isError: false;
  data: {
    outcome: WalletBatchOutcome;
    flow: string;
    chainId: number;
    callsCount: number;
    /** `ready` means the wallet asked to upgrade the account to a smart account first */
    atomicStatus: string | undefined;
    errorCode: number | undefined;
  };
};

export type WalletEmptyErrorCrashEvent = {
  event: "wallet.emptyErrorCrash";
  isError: false;
  data: {
    method: string;
  };
};

export type WalletCapabilitiesEvent = {
  event: "wallet.capabilities";
  isError: false;
  data: {
    chainId: number;
    walletName: string | undefined;
    connectorId: string;
    connectorType: string;
    accountType: string | undefined;
    delegateAddress: string | undefined;
    capabilitiesStatus: WalletChainCapabilitiesResult["status"];
    capabilitiesDurationMs: number | undefined;
    capabilitiesTimeoutMs: number | undefined;
    capabilitiesErrorCode: number | undefined;
    capabilitiesErrorName: string | undefined;
    capabilitiesErrorMessage: string | undefined;
    capabilitiesErrorReason: WalletChainCapabilitiesResult["errorReason"];
    atomicStatus: string | undefined;
    hasAlternateGasFees: boolean | undefined;
    hasPaymasterService: boolean | undefined;
  };
};

type MultichainFundingParams = {
  sourceChain: number;
  settlementChain: number;
  assetSymbol: string;
  sizeInUsd: number;
};

export type MultichainDepositMetricData = MultichainFundingParams & {
  metricId: `multichainDeposit:${string}`;
  metricType: "multichainDeposit";
  isFirstDeposit: boolean;
};

export type MultichainWithdrawalMetricData = MultichainFundingParams & {
  metricId: `multichainWithdrawal:${string}`;
  metricType: "multichainWithdrawal";
  isFirstWithdrawal: boolean;
};

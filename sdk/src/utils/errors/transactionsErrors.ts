export enum TxErrorType {
  NotEnoughFunds = "NOT_ENOUGH_FUNDS",
  UserDenied = "USER_DENIED",
  Slippage = "SLIPPAGE",
  RpcError = "RPC_ERROR",
  NetworkChanged = "NETWORK_CHANGED",
  Expired = "EXPIRED",
}

export type ErrorPattern = { msg?: string; code?: number };

const TX_ERROR_PATTERNS: { [key in TxErrorType]: ErrorPattern[] } = {
  [TxErrorType.NotEnoughFunds]: [
    { msg: "insufficient funds for gas" },
    { msg: "not enough funds for gas" },
    { msg: "failed to execute call with revert code InsufficientGasFunds" },
    { msg: "insufficient funds for transfer" },
  ],
  [TxErrorType.UserDenied]: [
    { msg: "User denied transaction signature" },
    { msg: "User rejected" },
    { msg: "User cancelled" },
    { msg: "Cancelled" },
    { msg: "Cancelled by user" },
    { msg: "user rejected action" },
    { msg: "ethers-user-denied" },
    { msg: "Action cancelled by user" },
    { msg: "Signing aborted by user" },
  ],
  [TxErrorType.Slippage]: [
    { msg: "Router: mark price lower than limit" },
    { msg: "Router: mark price higher than limit" },
  ],
  [TxErrorType.NetworkChanged]: [
    { msg: "network changed" },
    { msg: "Invalid network" },
    { msg: "chainId should be same" },
  ],
  [TxErrorType.Expired]: [{ msg: "Request expired" }],
  [TxErrorType.RpcError]: [
    // @see https://eips.ethereum.org/EIPS/eip-1474#error-codes
    { code: -32700 }, // Parse error: Invalid JSON
    { code: -32600 }, // Invalid request: JSON is not a valid request object
    { code: -32601 }, // Method not found: Method does not exist
    { code: -32602 }, // Invalid params: Invalid method parameters
    { code: -32603 }, // Internal error: Internal JSON-RPC error
    { code: -32000 }, // Invalid input: Missing or invalid parameters	non-standard
    { code: -32001 }, // Resource not found: Requested resource not found
    { code: -32002 }, // Resource unavailable: Requested resource not available
    { code: -32003 }, // Transaction rejected: Transaction creation failed
    { code: -32004 }, // Method not supported: Method is not implemented
    { code: -32005 }, // Limit exceeded: Request exceeds defined limit
    { code: -32006 }, // JSON-RPC version not supported: Version of JSON-RPC protocol is not supported
    { msg: "Non-200 status code" },
    { msg: "Request limit exceeded" },
    { msg: "Internal JSON-RPC error" },
    { msg: "Response has no error or result" },
    { msg: "we can't execute this request" },
    { msg: "couldn't connect to the network" },
  ],
};

// EIP-1193 and WalletConnect (CAIP-25) user rejection codes, as viem maps them; ethers' BrowserProvider maps only 4001.
// Checked after the patterns so they only classify otherwise unknown errors
const USER_REJECTED_REQUEST_CODES = [4001, 5000];

export enum CustomErrorName {
  DisabledMarket = "DisabledMarket",
  EmptyDesignatedVesters = "EmptyDesignatedVesters",
  EmptyStakeAmount = "EmptyStakeAmount",
  EmptyVesterWithdrawal = "EmptyVesterWithdrawal",
  EndOfOracleSimulation = "EndOfOracleSimulation",
  ExternalCallFailed = "ExternalCallFailed",
  InsufficientBridgeOutputAmount = "InsufficientBridgeOutputAmount",
  InsufficientCollateralAmount = "InsufficientCollateralAmount",
  InsufficientCollateralUsd = "InsufficientCollateralUsd",
  InsufficientExecutionGas = "InsufficientExecutionGas",
  InsufficientExecutionFee = "InsufficientExecutionFee",
  InsufficientFundsToPayForCosts = "InsufficientFundsToPayForCosts",
  InsufficientOutputAmount = "InsufficientOutputAmount",
  InsufficientPoolAmount = "InsufficientPoolAmount",
  InsufficientReserve = "InsufficientReserve",
  InsufficientReserveForOpenInterest = "InsufficientReserveForOpenInterest",
  OrderNotFulfillableAtAcceptablePrice = "OrderNotFulfillableAtAcceptablePrice",
  InsufficientSwapOutputAmount = "InsufficientSwapOutputAmount",
  InsufficientStrictTransferAllowance = "InsufficientStrictTransferAllowance",
  InsufficientVesterBacking = "InsufficientVesterBacking",
  InvalidCollateralTokenForMarket = "InvalidCollateralTokenForMarket",
  InvalidDecreaseOrderSize = "InvalidDecreaseOrderSize",
  InvalidDesignatedVester = "InvalidDesignatedVester",
  InvalidOraclePrice = "InvalidOraclePrice",
  LiquidatablePosition = "LiquidatablePosition",
  MarketNotFound = "MarketNotFound",
  MaxOpenInterestExceeded = "MaxOpenInterestExceeded",
  MaxCollateralSumExceeded = "MaxCollateralSumExceeded",
  MaxPoolAmountExceeded = "MaxPoolAmountExceeded",
  MaxPoolUsdForDepositExceeded = "MaxPoolUsdForDepositExceeded",
  MaxPriceAgeExceeded = "MaxPriceAgeExceeded",
  MaxRelayFeeSwapExceeded = "MaxRelayFeeSwapExceeded",
  MaxUnstakeRequestsExceeded = "MaxUnstakeRequestsExceeded",
  MaxUnstakeRequestsOnTransfer = "MaxUnstakeRequestsOnTransfer",
  MinPositionSize = "MinPositionSize",
  NegativeExecutionPrice = "NegativeExecutionPrice",
  OrderNotFound = "OrderNotFound",
  OrderNotUpdatable = "OrderNotUpdatable",
  OrderTypeCannotBeCreated = "OrderTypeCannotBeCreated",
  // 2.2.2 OrderChangeHandler
  OrderChangePending = "OrderChangePending",
  OrderChangeNotInEffect = "OrderChangeNotInEffect",
  OrderChangeCompletableByKeeperOnly = "OrderChangeCompletableByKeeperOnly",
  AutoCancelNotUpdatableWithOrderChange = "AutoCancelNotUpdatableWithOrderChange",
  UnsupportedOrderTypeForOrderChange = "UnsupportedOrderTypeForOrderChange",
  EmptyOrderChangeDelay = "EmptyOrderChangeDelay",
  PnlFactorExceededForLongs = "PnlFactorExceededForLongs",
  PnlFactorExceededForShorts = "PnlFactorExceededForShorts",
  PriceImpactLargerThanOrderSize = "PriceImpactLargerThanOrderSize",
  SelfVestingTransfer = "SelfVestingTransfer",
  StakingReceiverNotFresh = "StakingReceiverNotFresh",
  StakingSenderHasPairAmounts = "StakingSenderHasPairAmounts",
  StakingSenderHasVestedTokens = "StakingSenderHasVestedTokens",
  SwapPriceImpactExceedsAmountIn = "SwapPriceImpactExceedsAmountIn",
  TransferNotSignalled = "TransferNotSignalled",
  TransferVesterConfigChanged = "TransferVesterConfigChanged",
  UnableToWithdrawCollateral = "UnableToWithdrawCollateral",
  UnbackedPairAmountLocked = "UnbackedPairAmountLocked",
  UnstakeAmountExceedsStake = "UnstakeAmountExceedsStake",
  UnstakeNotSignalled = "UnstakeNotSignalled",
  UsdDeltaExceedsLongOpenInterest = "UsdDeltaExceedsLongOpenInterest",
  UsdDeltaExceedsPoolValue = "UsdDeltaExceedsPoolValue",
  UsdDeltaExceedsShortOpenInterest = "UsdDeltaExceedsShortOpenInterest",
  VesterAccountFrozen = "VesterAccountFrozen",
  VesterDeactivated = "VesterDeactivated",
  VesterProvisioningNotComplete = "VesterProvisioningNotComplete",
  VestingCapExceeded = "VestingCapExceeded",
  VestingReceiverNotFresh = "VestingReceiverNotFresh",
  VestingSenderHasOpenSession = "VestingSenderHasOpenSession",
}

export function getIsUserRejectedError(errorType: TxErrorType) {
  return errorType === TxErrorType.UserDenied;
}

export function getIsUserError(errorType: TxErrorType) {
  return [TxErrorType.UserDenied, TxErrorType.NetworkChanged, TxErrorType.Expired, TxErrorType.NotEnoughFunds].includes(
    errorType
  );
}

export type TxError = {
  message?: string;
  code?: number | string;
  data?: any;
  error?: any;
};

/**
 * @deprecated Use `parseError` instead.
 */
export function extractTxnError(ex: TxError): [string, TxErrorType | null, any] | [] {
  if (!ex) {
    return [];
  }

  // ethers v6 moved error to `.info` field 🤷‍♂️,
  // we also fallback to `ex` cos we might catch errors from ethers v5
  // from some outdated dependency like @davatar/react
  ex = (ex as any)?.info ?? ex;
  let message = ex.error?.message || ex.data?.message || ex.message;
  let code = ex.error?.code || ex.code;

  if (ex.error?.body) {
    try {
      const parsed = JSON.parse(ex.error?.body);
      if (parsed?.error?.message) {
        message = parsed.error.message;
      }
      if (parsed?.error?.code) {
        code = parsed.error.code;
      }
    } catch (e) {
      // do nothing
    }
  }

  if (!message && !code) {
    return [];
  }

  for (const [type, patterns] of Object.entries(TX_ERROR_PATTERNS)) {
    for (const pattern of patterns) {
      const matchCode = pattern.code && code === pattern.code;
      const matchMessage = pattern.msg && message && message.includes(pattern.msg);

      if (matchCode || matchMessage) {
        return [message, type as TxErrorType, ex.data];
      }
    }
  }

  if (typeof code === "number" && USER_REJECTED_REQUEST_CODES.includes(code)) {
    return [message, TxErrorType.UserDenied, ex.data];
  }

  return [message, null, ex.data];
}

/**
 * @deprecated Use `parseError` instead.
 */
export function extractDataFromError(errorMessage: unknown) {
  if (typeof errorMessage !== "string") return null;

  const pattern = /data="([^"]+)"/;
  const match = errorMessage.match(pattern);

  if (match && match[1]) {
    return match[1];
  }
  return null;
}

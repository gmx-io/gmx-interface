import type { WalletTxnCostEstimate } from "domain/synthetics/orders/sendBatchOrderTxn";
import type { TokensAllowanceData } from "domain/tokens";
import type {
  BuiltGlobalExpressParams,
  ExpressTransactionEstimatorParams as SdkExpressTransactionEstimatorParams,
  ExpressTxnParams as SdkExpressTxnParams,
} from "sdk/utils/express";

export type {
  BuiltGlobalExpressParams,
  ExpressParamsEstimationMethod,
  ExpressTransactionBuilder,
  ExpressTxnData,
  GasPaymentParams,
  GasPaymentValidations,
  OracleParamsPayload,
  RawRelayParamsPayload,
  RelayFeePayload,
  RelayParamsPayload,
  RelayParamsPayloadWithSignature,
  Subaccount,
  SubaccountValidations,
} from "sdk/utils/express";

export type ExpressTransactionEstimatorParams = SdkExpressTransactionEstimatorParams & {
  classicExecutionFeeAmount: bigint;
};

export type ExpressTxnParams = SdkExpressTxnParams & {
  classicExecutionFeeAmount: bigint;
  classicTxnCost?: WalletTxnCostEstimate;
};

export type GlobalExpressParams = BuiltGlobalExpressParams & {
  gasPaymentAllowanceData: TokensAllowanceData;
};

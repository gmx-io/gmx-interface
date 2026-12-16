import type { TokensAllowanceData } from "domain/tokens";
import type { BuiltGlobalExpressParams, ExpressTxnParams as SdkExpressTxnParams } from "sdk/utils/express";

export type {
  BuiltGlobalExpressParams,
  ExpressParamsEstimationMethod,
  ExpressTransactionBuilder,
  ExpressTransactionEstimatorParams,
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

export type ExpressTxnParams = SdkExpressTxnParams & {
  classicTxnGasCost?: bigint;
};

export type GlobalExpressParams = BuiltGlobalExpressParams & {
  gasPaymentAllowanceData: TokensAllowanceData;
};

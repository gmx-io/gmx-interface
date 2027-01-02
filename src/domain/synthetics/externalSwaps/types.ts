import type { Dispatch, SetStateAction } from "react";

import { ExternalSwapCalculationStrategy, ExternalSwapQuote } from "sdk/utils/trade/types";

export type ExternalSwapRequestKey = {
  structuralKey: string;
  slippage?: number;
  inputsKey?: string;
  amount: bigint;
  strategy: ExternalSwapCalculationStrategy;
};

export type ReceiveRecoveryBudget = { key: string; amount: bigint };

export type ExternalSwapRequestResult =
  | { status: "success"; key: ExternalSwapRequestKey; quote: ExternalSwapQuote; recoveryBudgetKey?: string }
  | { status: "failed"; key: ExternalSwapRequestKey };

export type ExternalSwapBlockReason =
  | "orderTypeNotSupported"
  | "oneClickTrading"
  | "gasTokenConflict"
  | "temporarilyDisabledByFailure"
  | "noRouteFound";

export type ExternalSwapState = {
  receiveRecoveryBudget: ReceiveRecoveryBudget | undefined;
  setReceiveRecoveryBudget: Dispatch<SetStateAction<ReceiveRecoveryBudget | undefined>>;
  isExpressOrderSignerEligible?: boolean;
  isExpressOrderSignerTypeLoading?: boolean;
  requestResult: ExternalSwapRequestResult | undefined;
  shouldFallbackToInternalSwap: boolean;
  shouldForceExternalSwap: boolean;
  setRequestResult: (result: ExternalSwapRequestResult | undefined) => void;
  setShouldFallbackToInternalSwap: (shouldFallback: boolean) => void;
  setShouldForceExternalSwap: (shouldForce: boolean) => void;
};

import type { ReactNode } from "react";

import type { TokenData } from "domain/synthetics/tokens";

import type { Mode, Operation } from "./types";

export type PoolLiquidityField = {
  key: string;
  token: TokenData;
  value: string;
  options?: TokenData[];
  onChange?: (value: string) => void;
  onTokenChange?: (address: string) => void;
  onMax?: () => void;
};

export type PoolLiquidityFormState = {
  operation: Operation;
  mode: Mode;
  onModeChange: (mode: Mode) => void;
  isGlv: boolean;
  fields: PoolLiquidityField[];
  outputs: { token: TokenData; amount: bigint | undefined; minimum: bigint | undefined }[];
  fees: { token: TokenData; amount: bigint }[];
  slippageBps: number;
  onSlippageChange: (value: number) => void;
  markets: { address: string; label: string }[];
  selectedMarket: string;
  sourceMarketName?: string;
  onMarketChange: (address: string) => void;
  receiveNativeSol?: boolean;
  onReceiveNativeSolChange: (value: boolean) => void;
  connected: boolean;
  restoring: boolean;
  busy: boolean;
  error?: string;
  canReview: boolean;
  stage:
    | "idle"
    | "preparing"
    | "review"
    | "simulating"
    | "signing"
    | "confirming"
    | "executionPending"
    | "completed"
    | "cancelled"
    | "prepared"
    | "failed";
  signature?: string;
  recoveryWrappedLamports?: bigint;
  funding?: {
    networkFee: bigint;
    rentLamports: bigint;
    executionLamports: bigint;
    wrapLamports: bigint;
    requiredLamports: bigint;
  };
  onReview: () => void;
  onConfirm: () => void;
  onCloseReview: () => void;
  onCheckStatus?: () => void;
  onAcknowledgePreparation?: () => void;
};
export type PoolLiquidityControllerProps = { children: (state: PoolLiquidityFormState) => ReactNode };

import type { ReactNode } from "react";

import type { GlvOrMarketInfo } from "domain/synthetics/markets";
import type { Mode, Operation } from "domain/synthetics/markets/types";
import type { TokenData, TokensData } from "domain/synthetics/tokens";
import type { GmSwapFees } from "domain/synthetics/trade";

import type { LiquidityOperation } from "./liquidityOperations";

type PoolLiquidityDisplayToken = Pick<TokenData, "address" | "name" | "symbol" | "decimals" | "walletBalance"> &
  Partial<Pick<TokenData, "prices" | "isStable">>;

export type PoolLiquidityField = {
  key: string;
  token: PoolLiquidityDisplayToken;
  value: string;
  usd?: bigint;
  options?: TokenData[];
  onChange?: (value: string) => void;
  onTokenChange?: (address: string) => void;
  onMax?: () => void;
};

export type PoolLiquidityFormState = {
  operation: Operation;
  mode: Mode;
  supportsPair: boolean;
  onModeChange: (mode: Mode) => void;
  isGlv: boolean;
  fields: PoolLiquidityField[];
  receiveTokens: PoolLiquidityDisplayToken[];
  isPoolAccountsSyncing?: boolean;
  poolInfo?: GlvOrMarketInfo;
  receivePoolInfo?: GlvOrMarketInfo;
  poolMarkets: GlvOrMarketInfo[];
  marketTokensData?: TokensData;
  logicalFees?: GmSwapFees;
  isQuoteLoading?: boolean;
  isBalanceSyncing?: boolean;
  hasAmount: boolean;
  highPriceImpact: boolean;
  highNetworkFee: boolean;
  nativeToken?: TokenData;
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
  stage: LiquidityOperation["stage"] | "preparing" | "review";
  recoveryWrappedLamports?: bigint;
  estimatedNetworkFee?: bigint;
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
  unknownSignature?: string;
  onDismissUnknown?: () => void;
  onCheckStatus?: () => void;
  onAcknowledgePreparation?: () => void;
};
export type PoolLiquidityControllerProps = { children: (state: PoolLiquidityFormState) => ReactNode };

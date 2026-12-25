import { ProgressiveTokenData, TokenData } from "domain/synthetics/tokens";
import type { ERC20Address } from "domain/tokens";
import { Market, MarketInfo, MarketPoolTokens } from "sdk/utils/markets/types";

export * from "sdk/utils/markets/types";

export type FastMarketInfo = Omit<MarketInfo, keyof MarketPoolTokens | keyof Market>;

export type FastMarketInfoData = {
  [address: string]: FastMarketInfo;
};

export type GlvAndGmMarketsInfoData = {
  [marketAddress: string]: MarketInfo | GlvInfo;
};

export type GlvOrMarketInfo = MarketInfo | GlvInfo;

export type ClosedMarkets = Partial<Record<string, true>>;

export type GlvInfoData = {
  [key in string]: GlvInfo;
};

export type GlvInfo = {
  // prices and pool values are undefined while a market of the GLV has no price and there is no GLV ticker price
  glvToken: ProgressiveTokenData & {
    contractSymbol: string;
  };
  glvTokenAddress: string;
  longTokenAddress: string;
  shortTokenAddress: string;
  isSameCollaterals: boolean;
  isSpotOnly: boolean;
  name: string;
  longToken: TokenData;
  shortToken: TokenData;
  marketAddresses: string[];
  markets: GlvMarket[];
  shiftLastExecutedAt: bigint;
  shiftMinInterval: bigint;
  isDisabled: boolean;
  poolValueMax: bigint | undefined;
  poolValueMin: bigint | undefined;
  data: string;
  isGlv: true;
};

export interface GlvMarket {
  address: string;
  isDisabled: boolean;
  maxMarketTokenBalanceUsd: bigint;
  glvMaxMarketTokenBalanceAmount: bigint;
  gmBalance: bigint;
}

export type ClaimableFunding = {
  claimableFundingAmountLong: bigint;
  claimableFundingAmountShort: bigint;
};

export type ClaimableFundingData = {
  [marketAddress: string]: ClaimableFunding;
};

/** Undivided token amounts, also for markets with the same long and short token */
export type FundingClaimTokenBalance = {
  claimableAmount: bigint;
  marketBalance: bigint;
  expectedMinBalance: bigint;
  collateralSum: bigint;
  totalClaimableFunding: bigint;
};

export type FundingClaimBalancesData = {
  [marketAddress: string]: { [tokenAddress: string]: FundingClaimTokenBalance };
};

export type UserMarketEarnings = {
  total: bigint;
  recent: bigint;
  expected365d: bigint;
};

export type UserEarningsData = {
  byMarketAddress: Record<string, UserMarketEarnings>;
  allMarkets: UserMarketEarnings;
};

export type CreateDepositParamsAddresses = {
  receiver: string;
  callbackContract: string;
  uiFeeReceiver: string;
  market: string;
  initialLongToken: ERC20Address;
  initialShortToken: ERC20Address;
  longTokenSwapPath: string[];
  shortTokenSwapPath: string[];
};

export type CreateDepositParams = {
  addresses: CreateDepositParamsAddresses;
  minMarketTokens: bigint;
  shouldUnwrapNativeToken: boolean;
  executionFee: bigint;
  callbackGasLimit: bigint;
  dataList: string[];
};

export type RawCreateDepositParams = Omit<CreateDepositParams, "executionFee">;

export type CreateGlvDepositAddresses = {
  glv: string;
  market: string;
  receiver: string;
  callbackContract: string;
  uiFeeReceiver: string;
  initialLongToken: string;
  initialShortToken: string;
  longTokenSwapPath: string[];
  shortTokenSwapPath: string[];
};

export type CreateGlvDepositParams = {
  addresses: CreateGlvDepositAddresses;
  minGlvTokens: bigint;
  executionFee: bigint;
  callbackGasLimit: bigint;
  shouldUnwrapNativeToken: boolean;
  isMarketTokenDeposit: boolean;
  dataList: string[];
};

export type RawCreateGlvDepositParams = Omit<CreateGlvDepositParams, "executionFee">;

export type CreateWithdrawalAddresses = {
  receiver: string;
  callbackContract: string;
  uiFeeReceiver: string;
  market: string;
  longTokenSwapPath: string[];
  shortTokenSwapPath: string[];
};

export type CreateWithdrawalParams = {
  addresses: CreateWithdrawalAddresses;
  minLongTokenAmount: bigint;
  minShortTokenAmount: bigint;
  shouldUnwrapNativeToken: boolean;
  executionFee: bigint;
  callbackGasLimit: bigint;
  dataList: string[];
};

export type RawCreateWithdrawalParams = Omit<CreateWithdrawalParams, "executionFee">;

export type CreateGlvWithdrawalAddresses = {
  receiver: string;
  callbackContract: string;
  uiFeeReceiver: string;
  market: string;
  glv: string;
  longTokenSwapPath: string[];
  shortTokenSwapPath: string[];
};

export type CreateGlvWithdrawalParams = {
  addresses: CreateGlvWithdrawalAddresses;
  minLongTokenAmount: bigint;
  minShortTokenAmount: bigint;
  shouldUnwrapNativeToken: boolean;
  executionFee: bigint;
  callbackGasLimit: bigint;
  dataList: string[];
};

export type RawCreateGlvWithdrawalParams = Omit<CreateGlvWithdrawalParams, "executionFee">;

/**
 * GM or GLV pay source
 */

export type GmPaySource = "settlementChain" | "gmxAccount" | "sourceChain";

export enum Operation {
  Deposit = "Deposit",
  Withdrawal = "Withdrawal",
  Shift = "Shift",
}

export enum Mode {
  Single = "Single",
  Pair = "Pair",
}

export function isOperation(operation: string): operation is Operation {
  return Object.values(Operation).includes(operation as Operation);
}

export function isMode(mode: string): mode is Mode {
  return Object.values(Mode).includes(mode as Mode);
}

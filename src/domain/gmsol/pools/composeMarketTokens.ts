import type { Market, MarketModel } from "@gmsol-labs/gmsol-sdk";

import { SOLANA_TOKEN_PROGRAM_ID } from "config/gmsol/program";
import type { SolanaBalanceToken } from "lib/solana/balances";
import type { RawMarketsInfoData } from "sdk/utils/markets/types";
import { TokenBalanceType, type ProgressiveTokensData, type TokensData } from "sdk/utils/tokens/types";

import type { GmsolPoolHoldings } from "./fetchPoolHoldings";
import { getGmsolMarketTokenPrices, getGmsolPoolPrices, GMSOL_POOL_TOKEN_DECIMALS } from "./marketTokenPricing";
import { getGmsolListedMarketAddresses } from "../markets/composeGmsolMarkets";

export function composeGmsolMarketTokens({
  rawMarketsInfoData,
  tokensData,
  mints,
  balances,
  decodeMarket,
  marketAccounts,
}: {
  rawMarketsInfoData: RawMarketsInfoData;
  tokensData: TokensData;
  mints: Record<string, { supply: bigint; decimals: number }>;
  balances: GmsolPoolHoldings["tokens"] | undefined;
  marketAccounts: Record<string, string>;
  decodeMarket: (
    data: string
  ) => Pick<
    Market,
    "market_token_address" | "index_token_address" | "long_token_address" | "short_token_address" | "to_model" | "free"
  >;
}) {
  const deposit: TokensData = {};
  const withdrawal: TokensData = {};
  const progressive: ProgressiveTokensData = {};
  const errors: Record<string, Error> = {};
  for (const address of getGmsolListedMarketAddresses(rawMarketsInfoData)) {
    const raw = rawMarketsInfoData[address];
    const mint = mints[address];
    const token = {
      name: raw.name || "GM",
      symbol: "GM",
      address,
      decimals: GMSOL_POOL_TOKEN_DECIMALS,
      totalSupply: mint?.supply,
      balance: balances?.[address]?.walletBalance,
      walletBalance: balances?.[address]?.walletBalance,
      stakedBalance: balances?.[address]?.stakedBalance,
      balanceType: TokenBalanceType.Wallet,
      explorerUrl: `https://solscan.io/token/${address}`,
    };
    progressive[address] = token;
    let market: ReturnType<typeof decodeMarket> | undefined;
    let model: MarketModel | undefined;
    try {
      if (!mint || mint.decimals !== GMSOL_POOL_TOKEN_DECIMALS) {
        throw new Error(`Invalid Solana GM mint: ${address}`);
      }
      market = decodeMarket(marketAccounts[address]);
      if (
        market.market_token_address() !== address ||
        market.index_token_address() !== raw.indexTokenAddress ||
        market.long_token_address() !== raw.longTokenAddress ||
        market.short_token_address() !== raw.shortTokenAddress
      ) {
        throw new Error("Solana pool account does not match its mint");
      }
      model = market.to_model(mint.supply);
      const prices = getGmsolPoolPrices(raw, tokensData);
      const depositPrices = getGmsolMarketTokenPrices(model, prices, true);
      const withdrawalPrices = getGmsolMarketTokenPrices(model, prices, false);
      deposit[address] = { ...token, prices: depositPrices };
      withdrawal[address] = { ...token, prices: withdrawalPrices };
      progressive[address] = deposit[address];
    } catch (error) {
      errors[address] = error instanceof Error ? error : new Error(String(error));
    } finally {
      model?.free();
      market?.free();
    }
  }
  return { deposit, withdrawal, progressive, errors };
}

export function getGmsolPoolBalanceTokens(addresses: readonly string[]): SolanaBalanceToken[] {
  return addresses.map((address) => ({
    address,
    tokenProgram: SOLANA_TOKEN_PROGRAM_ID,
  }));
}

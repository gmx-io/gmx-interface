import type { Market, MarketModel } from "@gmsol-labs/gmsol-sdk";

import { SOLANA_TOKEN_PROGRAM_ID } from "config/gmsol/program";
import type { SolanaBalanceToken } from "lib/solana/balances";
import type { RawMarketsInfoData } from "sdk/utils/markets/types";
import { TokenBalanceType, type TokensData } from "sdk/utils/tokens/types";

import { getGmsolMarketTokenPrices, getGmsolPoolPrices, GMSOL_POOL_TOKEN_DECIMALS } from "./marketTokenPricing";
import type { GmsolPoolHoldings } from "./fetchPoolHoldings";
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
  for (const address of getGmsolListedMarketAddresses(rawMarketsInfoData)) {
    const raw = rawMarketsInfoData[address];
    const mint = mints[address];
    if (!mint || mint.decimals !== GMSOL_POOL_TOKEN_DECIMALS) {
      throw new Error(`Invalid Solana GM mint: ${address}`);
    }
    const market = decodeMarket(marketAccounts[address]);
    let model: MarketModel | undefined;
    try {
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
      const token = {
        name: "GM",
        symbol: "GM",
        address,
        decimals: mint.decimals,
        totalSupply: mint.supply,
        balance: balances?.[address]?.walletBalance,
        walletBalance: balances?.[address]?.walletBalance,
        stakedBalance: balances?.[address]?.stakedBalance,
        balanceType: TokenBalanceType.Wallet,
        explorerUrl: `https://solscan.io/token/${address}`,
      };
      deposit[address] = { ...token, prices: getGmsolMarketTokenPrices(model, prices, true) };
      withdrawal[address] = { ...token, prices: getGmsolMarketTokenPrices(model, prices, false) };
    } finally {
      model?.free();
      market.free();
    }
  }
  return { deposit, withdrawal };
}

export function getGmsolPoolBalanceTokens(addresses: readonly string[]): SolanaBalanceToken[] {
  return addresses.map((address) => ({
    address,
    tokenProgram: SOLANA_TOKEN_PROGRAM_ID,
  }));
}

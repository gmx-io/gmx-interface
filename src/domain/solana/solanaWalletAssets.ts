import type { SolanaBalances } from "lib/solana/balances";
import { convertToUsd, getMidPrice } from "sdk/utils/tokens";
import type { TokenPricesData } from "sdk/utils/tokens/types";

export type SolanaWalletToken = {
  address: string;
  symbol: string;
  iconSymbol: string;
  name: string;
  decimals: number;
  isNative?: boolean;
  isStable: boolean | undefined;
  // The mint's token program; native SOL has none.
  tokenProgram?: string;
};

export type SolanaWalletAsset = SolanaWalletToken & {
  balance: bigint;
  balanceUsd: bigint | undefined;
  // Mid price (USD, 30 decimals) for converting amounts typed in the send form; undefined without a fresh price.
  price: bigint | undefined;
};

export type SolanaWalletAssets = {
  assets: SolanaWalletAsset[];
  totalUsd: bigint | undefined;
};

export function getSolanaWalletAssets({
  tokens,
  balances,
  prices,
}: {
  tokens: readonly SolanaWalletToken[] | undefined;
  balances: SolanaBalances | undefined;
  prices: TokenPricesData | undefined;
}): SolanaWalletAssets | undefined {
  if (!tokens || !balances) {
    return undefined;
  }

  const assets: SolanaWalletAsset[] = [];
  let totalUsd: bigint | undefined = 0n;

  for (const token of tokens) {
    const balance = balances[token.address];

    if (balance === undefined || balance === 0n) {
      continue;
    }

    const tokenPrices = prices?.[token.address];
    const price = tokenPrices ? getMidPrice(tokenPrices) : undefined;
    const balanceUsd = price !== undefined ? convertToUsd(balance, token.decimals, price) : undefined;

    assets.push({ ...token, balance, balanceUsd, price });
    totalUsd = totalUsd === undefined || balanceUsd === undefined ? undefined : totalUsd + balanceUsd;
  }

  return { assets: assets.sort(compareByUsd), totalUsd };
}

function compareByUsd(a: SolanaWalletAsset, b: SolanaWalletAsset): number {
  if (a.balanceUsd === undefined || b.balanceUsd === undefined) {
    return Number(a.balanceUsd === undefined) - Number(b.balanceUsd === undefined);
  }

  return a.balanceUsd === b.balanceUsd ? 0 : a.balanceUsd > b.balanceUsd ? -1 : 1;
}

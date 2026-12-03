import type * as GmsolSdk from "@gmsol-labs/gmsol-sdk";

import type { GlvInfoData } from "domain/synthetics/markets/types";
import { gmsolUsdToAppUsd } from "sdk/utils/gmsol/units";
import { TokenBalanceType, type TokensData } from "sdk/utils/tokens/types";

import { createGmsolPoolSimulator } from "./createPoolSimulator";
import type { fetchGmsolGlvAccounts } from "./fetchGlvAccounts";
import type { fetchGmsolPoolAccounts } from "./fetchPoolAccounts";
import type { GmsolPoolHoldings } from "./fetchPoolHoldings";

export function composeGmsolGlvs({
  sdk,
  glvs,
  pools,
  tokensData,
  balances,
}: {
  sdk: typeof GmsolSdk;
  glvs: Awaited<ReturnType<typeof fetchGmsolGlvAccounts>>;
  pools: Awaited<ReturnType<typeof fetchGmsolPoolAccounts>>;
  tokensData: TokensData;
  balances: GmsolPoolHoldings["tokens"] | undefined;
}): GlvInfoData {
  const simulator = createGmsolPoolSimulator({ sdk, pools, tokensData, glvs });
  const result: GlvInfoData = {};
  try {
    for (const glv of glvs) {
      const longToken = tokensData[glv.longTokenAddress];
      const shortToken = tokensData[glv.shortTokenAddress];
      if (!longToken || !shortToken) throw new Error("Solana GLV collateral prices are unavailable");
      const status = simulator.get_glv_status({ glv_token: glv.address });
      const minPrice = gmsolUsdToAppUsd(
        simulator.get_glv_token_value({ glv_token: glv.address, amount: 10n ** 9n, maximize: false })
      );
      const maxPrice = gmsolUsdToAppUsd(
        simulator.get_glv_token_value({ glv_token: glv.address, amount: 10n ** 9n, maximize: true })
      );
      if (minPrice <= 0n || maxPrice < minPrice) throw new Error("Invalid Solana GLV token price");
      result[glv.address] = {
        glvTokenAddress: glv.address,
        glvToken: {
          name: glv.name,
          symbol: "GLV",
          contractSymbol: "GLV",
          address: glv.address,
          decimals: glv.decimals,
          totalSupply: glv.supply,
          prices: { minPrice, maxPrice },
          balance: balances?.[glv.address]?.walletBalance,
          walletBalance: balances?.[glv.address]?.walletBalance,
          stakedBalance: balances?.[glv.address]?.stakedBalance,
          balanceType: TokenBalanceType.Wallet,
          explorerUrl: `https://solscan.io/token/${glv.address}`,
        },
        longTokenAddress: glv.longTokenAddress,
        shortTokenAddress: glv.shortTokenAddress,
        longToken,
        shortToken,
        isSameCollaterals: glv.longTokenAddress === glv.shortTokenAddress,
        isSpotOnly: false,
        name: glv.name,
        data: glv.data,
        isGlv: true,
        isBackingByGmSupply: true,
        isDisabled: false,
        markets: glv.markets.map((market) => ({
          address: market.address,
          areZeroCapsUnlimited: true,
          isDisabled: !market.isDepositAllowed,
          maxMarketTokenBalanceUsd: gmsolUsdToAppUsd(market.maxValue),
          glvMaxMarketTokenBalanceAmount: market.maxAmount,
          gmBalance: market.balance,
        })),
        shiftLastExecutedAt: glv.shiftLastExecutedAt,
        shiftMinInterval: glv.shiftMinInterval,
        poolValueMin: gmsolUsdToAppUsd(status.total_value.min),
        poolValueMax: gmsolUsdToAppUsd(status.total_value.max),
      };
    }
    return result;
  } finally {
    simulator.free();
  }
}

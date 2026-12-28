import { getContract } from "config/contracts";
import {
  AFFILIATE_REWARD_KEY,
  CLAIMABLE_COLLATERAL_AMOUNT_KEY,
  CLAIMABLE_FEE_AMOUNT_KEY,
  CLAIMABLE_FUNDING_AMOUNT,
  CLAIMABLE_UI_FEE_AMOUNT_KEY,
  COLLATERAL_SUM_KEY,
  claimableFundingAmountKey,
  poolAmountKey,
  swapImpactPoolAmountKey,
} from "config/dataStore";
import { useMulticall } from "lib/multicall";
import type { MulticallRequestConfig } from "lib/multicall";
import { FREQUENT_UPDATE_INTERVAL } from "lib/timeConstants";
import useWallet from "lib/wallets/useWallet";
import type { ContractsChainId } from "sdk/configs/chains";
import { hashData } from "sdk/utils/hash";
import type { MarketsInfoData } from "sdk/utils/markets/types";

import type { FundingClaimBalancesData } from "./types";

const EXPECTED_MIN_BALANCE_CALLS = [
  "poolAmount",
  "swapImpactPoolAmount",
  "claimableCollateralAmount",
  "claimableFeeAmount",
  "claimableUiFeeAmount",
  "affiliateRewardAmount",
] as const;

/**
 * Loads what the contract validates after a funding fee claim, for the markets the account can claim from.
 * The claimable amount is read in the same request, so that it always matches the market balance.
 */
export function useFundingClaimBalancesRequest(
  chainId: ContractsChainId,
  marketsInfoData: MarketsInfoData | undefined
): FundingClaimBalancesData | undefined {
  const { account } = useWallet();

  const claimableMarkets = Object.values(marketsInfoData ?? {}).filter(
    (market) => market.claimableFundingAmountLong || market.claimableFundingAmountShort
  );

  const { data, error } = useMulticall(chainId, "useFundingClaimBalancesRequest", {
    key:
      account && claimableMarkets.length
        ? [account, ...claimableMarkets.map((market) => market.marketTokenAddress)]
        : null,

    refreshInterval: FREQUENT_UPDATE_INTERVAL,
    clearUnusedKeys: true,

    request: () => {
      const request: MulticallRequestConfig = {};

      for (const { marketTokenAddress: market, longTokenAddress, shortTokenAddress } of claimableMarkets) {
        for (const token of new Set([longTokenAddress, shortTokenAddress])) {
          const getUint = (key: string) => ({ methodName: "getUint", params: [key] });
          const getMarketTokenUint = (key: string) =>
            getUint(hashData(["bytes32", "address", "address"], [key, market, token]));
          const getCollateralSum = (isLong: boolean) =>
            getUint(hashData(["bytes32", "address", "address", "bool"], [COLLATERAL_SUM_KEY, market, token, isLong]));

          request[`${market}:${token}:token`] = {
            contractAddress: token,
            abiId: "Token",
            calls: { marketBalance: { methodName: "balanceOf", params: [market] } },
          };

          request[`${market}:${token}:dataStore`] = {
            contractAddress: getContract(chainId, "DataStore"),
            abiId: "DataStore",
            calls: {
              claimableAmount: getUint(claimableFundingAmountKey(market, token, account!)),
              totalClaimableFunding: getMarketTokenUint(CLAIMABLE_FUNDING_AMOUNT),
              collateralSumLong: getCollateralSum(true),
              collateralSumShort: getCollateralSum(false),
              poolAmount: getUint(poolAmountKey(market, token)),
              swapImpactPoolAmount: getUint(swapImpactPoolAmountKey(market, token)),
              claimableCollateralAmount: getMarketTokenUint(CLAIMABLE_COLLATERAL_AMOUNT_KEY),
              claimableFeeAmount: getMarketTokenUint(CLAIMABLE_FEE_AMOUNT_KEY),
              claimableUiFeeAmount: getMarketTokenUint(CLAIMABLE_UI_FEE_AMOUNT_KEY),
              affiliateRewardAmount: getMarketTokenUint(AFFILIATE_REWARD_KEY),
            },
          };
        }
      }

      return request;
    },

    parseResponse: (result) => {
      const balancesData: FundingClaimBalancesData = {};

      for (const { marketTokenAddress: market, longTokenAddress, shortTokenAddress } of claimableMarkets) {
        balancesData[market] = {};

        for (const token of new Set([longTokenAddress, shortTokenAddress])) {
          const dataStoreResult = result.data[`${market}:${token}:dataStore`];
          const getAmount = (call: string): bigint => dataStoreResult[call].returnValues[0];

          balancesData[market][token] = {
            claimableAmount: getAmount("claimableAmount"),
            marketBalance: result.data[`${market}:${token}:token`].marketBalance.returnValues[0],
            expectedMinBalance: EXPECTED_MIN_BALANCE_CALLS.reduce((sum, call) => sum + getAmount(call), 0n),
            collateralSum: getAmount("collateralSumLong") + getAmount("collateralSumShort"),
            totalClaimableFunding: getAmount("totalClaimableFunding"),
          };
        }
      }

      return balancesData;
    },
  });

  // A failed refresh keeps the previous data: ignore it, only a balance known to be too low may block a claim
  return error ? undefined : data;
}

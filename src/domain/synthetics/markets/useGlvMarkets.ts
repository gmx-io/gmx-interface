import entries from "lodash/entries";
import isEqual from "lodash/isEqual";
import { useMemo } from "react";

import { getContract } from "config/contracts";
import {
  glvMaxMarketTokenBalanceAmountKey,
  glvMaxMarketTokenBalanceUsdKey,
  glvShiftLastExecutedAtKey,
  glvShiftMinIntervalKey,
  isGlvDisabledKey,
  multichainBalanceKey,
} from "config/dataStore";
import { USD_DECIMALS } from "config/factors";
import { GLV_MARKETS } from "config/markets";
import {
  updateTokenBalance,
  useTokensBalancesUpdates,
} from "context/TokensBalancesContext/TokensBalancesContextProvider";
import { TokenBalanceType } from "domain/tokens";
import { GM_DECIMALS } from "lib/legacy";
import {
  ContractCallConfig,
  ContractCallsConfig,
  MulticallRequestConfig,
  MulticallResult,
  useMulticall,
} from "lib/multicall";
import { expandDecimals } from "lib/numbers";
import type { ContractsChainId, SourceChainId } from "sdk/configs/chains";
import { getTokenBySymbol } from "sdk/configs/tokens";

import { GlvInfoData, MarketsInfoData, getContractMarketPrices, getGlvMarketName } from ".";
import { convertToContractTokenPrices, getBalanceTypeFromSrcChainId } from "../tokens";
import { TokenData, TokensData } from "../tokens/types";
import { useTokenRecentPricesRequest } from "../tokens/useTokenRecentPricesData";

export type GlvList = {
  glv: {
    glvToken: string;
    longToken: string;
    shortToken: string;
  };
  markets: string[];
}[];

type GlvsInfoResponse = {
  chainId: ContractsChainId;
  account: string | undefined;
  glvs: { glv: GlvList[number]["glv"]; marketAddresses: string[]; markets: string[] }[];
  data: MulticallResult<any>["data"];
};

type GlvsRequestConfig = MulticallRequestConfig<{
  glvs: {
    calls: {
      list: {
        methodName: string;
        params: [string, number, number];
      };
    };
  };
}>;

export function useGlvMarketsInfo(
  enabled: boolean,
  params: {
    marketsInfoData: MarketsInfoData | undefined;
    tokensData: TokensData | undefined;
    chainId: ContractsChainId;
    srcChainId: SourceChainId | undefined;
    account: string | undefined;
    multichainMarketTokensBalances?: Partial<Record<number, Partial<Record<string, bigint>>>>;
  }
) {
  const {
    marketsInfoData,
    tokensData,
    chainId,
    account,
    srcChainId,
    multichainMarketTokensBalances = undefined,
  } = params;

  const { websocketTokenBalancesUpdates, resetTokensBalancesUpdates } = useTokensBalancesUpdates();
  const { pricesData } = useTokenRecentPricesRequest(chainId, { enabled });

  const dataStoreAddress = enabled ? getContract(chainId, "DataStore") : "";
  const glvReaderAddress = enabled ? getContract(chainId, "GlvReader") : "";

  const { data: glvList, isLoading: isLoadingGlvs } = useMulticall<GlvsRequestConfig, GlvList>(
    chainId,
    "useGlvTokenMarkets",
    {
      key: enabled ? ["glvMarkets", chainId] : undefined,
      request: () => {
        return {
          glvs: {
            contractAddress: glvReaderAddress,
            abiId: "GlvReader",
            calls: {
              list: {
                methodName: "getGlvInfoList",
                params: [dataStoreAddress, 0, 100],
              },
            },
          },
        };
      },
      parseResponse(result) {
        const glvs = result.data.glvs.list.returnValues as GlvList;

        return glvs.filter(({ glv }) => GLV_MARKETS[chainId][glv.glvToken]);
      },
    }
  );

  const glvs = useMemo(() => {
    return glvList?.map(({ glv, markets }) => ({
      glv,
      marketAddresses: markets,
      markets: markets.filter((market) => marketsInfoData?.[market]),
    }));
  }, [glvList, marketsInfoData]);

  const pricedGlvs = useMemo(() => {
    if (!glvs || !marketsInfoData || !tokensData) {
      return undefined;
    }

    return glvs.filter(
      ({ glv, markets }) =>
        tokensData[glv.longToken] &&
        tokensData[glv.shortToken] &&
        markets.every((market) => getContractMarketPrices(tokensData, marketsInfoData[market]))
    );
  }, [glvs, marketsInfoData, tokensData]);

  const shouldRequest = enabled && marketsInfoData && tokensData && pricedGlvs && pricedGlvs.length > 0;

  const { data: glvsInfoResponse } = useMulticall<any, GlvsInfoResponse>(chainId, "useGlvMarketsInfos", {
    key: shouldRequest ? ["glvMarketsInfos", chainId, pricedGlvs, account] : shouldRequest,
    disableBatching: true,
    keepPreviousData: true,
    request: () => {
      if (!shouldRequest) {
        throw new Error("Not all required data is loaded");
      }

      const request = pricedGlvs.reduce<MulticallRequestConfig>((acc, { glv, markets }) => {
        const glvLongToken = tokensData[glv.longToken];
        const glvShortToken = tokensData[glv.shortToken];

        const contractGlvPricesLong = convertToContractTokenPrices(glvLongToken.prices, glvLongToken.decimals);
        const contractGlvPricesShort = convertToContractTokenPrices(glvShortToken.prices, glvShortToken.decimals);

        const glvPricesQuery = [
          dataStoreAddress,
          markets,
          markets.map((market) => {
            const contractPrices = getContractMarketPrices(tokensData, marketsInfoData[market]);

            return [contractPrices?.indexTokenPrice!.min, contractPrices?.indexTokenPrice!.max];
          }),
          [contractGlvPricesLong.min, contractGlvPricesLong.max],
          [contractGlvPricesShort.min, contractGlvPricesShort.max],
          glv.glvToken,
        ];

        acc[glv.glvToken + "-prices"] = {
          contractAddress: glvReaderAddress,
          abiId: "GlvReader",
          calls: {
            glvTokenPriceMin: {
              methodName: "getGlvTokenPrice",
              params: [...glvPricesQuery, false],
            },
            glvTokenPriceMax: {
              methodName: "getGlvTokenPrice",
              params: [...glvPricesQuery, true],
            },
          },
        } satisfies ContractCallsConfig<any>;

        acc[glv.glvToken + "-tokenData"] = {
          contractAddress: glv.glvToken,
          abiId: "Token",
          calls: {
            symbol: {
              methodName: "symbol",
              params: [],
            },
          },
        } satisfies ContractCallsConfig<any>;

        if (account) {
          acc[glv.glvToken + "-tokenData"].calls.balance = {
            methodName: "balanceOf",
            params: [account],
          } satisfies ContractCallConfig;

          acc[glv.glvToken + "-gmxAccountData"] = {
            contractAddress: getContract(chainId, "DataStore"),
            abiId: "DataStore",
            calls: {
              balance: {
                methodName: "getUint",
                params: [multichainBalanceKey(account, glv.glvToken)],
              },
            },
          } satisfies ContractCallsConfig<any>;
        }

        acc[glv.glvToken + "-info"] = {
          contractAddress: dataStoreAddress,
          abiId: "DataStore",
          calls: {
            glvShiftLastExecutedAt: {
              methodName: "getUint",
              params: [glvShiftLastExecutedAtKey(glv.glvToken)],
            },
            glvShiftMinInterval: {
              methodName: "getUint",
              params: [glvShiftMinIntervalKey(glv.glvToken)],
            },
          },
        } satisfies ContractCallsConfig<any>;

        markets.forEach((market) => {
          acc[glv.glvToken + "-" + market + "-info"] = {
            contractAddress: dataStoreAddress,
            abiId: "DataStore",
            calls: {
              maxMarketTokenBalanceUsd: {
                methodName: "getUint",
                params: [glvMaxMarketTokenBalanceUsdKey(glv.glvToken, market)],
              },
              glvMaxMarketTokenBalanceAmount: {
                methodName: "getUint",
                params: [glvMaxMarketTokenBalanceAmountKey(glv.glvToken, market)],
              },
              isGlvDisabled: {
                methodName: "getBool",
                params: [isGlvDisabledKey(glv.glvToken, market)],
              },
            },
          } satisfies ContractCallsConfig<any>;
        });

        markets.forEach((market) => {
          acc[glv.glvToken + "-" + market + "-gm-balance"] = {
            contractAddress: market,
            abiId: "Token",
            calls: {
              balance: {
                methodName: "balanceOf",
                params: [glv.glvToken],
              },
            },
          } satisfies ContractCallsConfig<any>;
        });

        return acc;
      }, {});

      return request;
    },
    parseResponse({ data }) {
      // todo move hard cals outside parseResponse

      if (glvs?.length) {
        const glvTokens = glvs.map(({ glv }) => glv.glvToken);
        resetTokensBalancesUpdates(glvTokens, TokenBalanceType.Wallet);
        resetTokensBalancesUpdates(glvTokens, TokenBalanceType.GmxAccount);
      }

      return { chainId, account, glvs: pricedGlvs ?? [], data };
    },
  });

  // previous data keeps loaded vaults while a request for a changed set of priced vaults is pending,
  // but must not show another chain's or account's vaults, or a vault requested with other markets
  const glvsInfo =
    shouldRequest && glvsInfoResponse?.chainId === chainId && glvsInfoResponse.account === account
      ? glvsInfoResponse
      : undefined;

  const glvData = useMemo((): GlvInfoData | undefined => {
    if (!pricedGlvs || !marketsInfoData || !tokensData || !glvsInfo) {
      return undefined;
    }

    const glvRawData = glvsInfo.data;
    const result: GlvInfoData = {};
    glvsInfo.glvs.forEach((requestedGlv) => {
      const { glv, marketAddresses, markets } = requestedGlv;
      const glvPrices = glvRawData[glv.glvToken + "-prices"];
      const pricedGlv = pricedGlvs.find((candidate) => candidate.glv.glvToken === glv.glvToken);

      if (!glvPrices || !isEqual(pricedGlv, requestedGlv)) {
        return;
      }

      const pricesMax = glvPrices.glvTokenPriceMax.returnValues as [bigint, bigint, bigint];
      const pricesMin = glvPrices.glvTokenPriceMin.returnValues as [bigint, bigint, bigint];
      const [priceMin, valueMin, totalSupply] = pricesMin;
      const [priceMax, valueMax] = pricesMax;
      const glvTokenPrices = pricesData?.[glv.glvToken] ?? {
        minPrice: priceMin,
        maxPrice: priceMax,
      };

      const glvName = getGlvMarketName(chainId, glv.glvToken)!;

      const tokenConfig = getTokenBySymbol(chainId, "GLV");

      const walletBalance: bigint | undefined = glvRawData[glv.glvToken + "-tokenData"].balance?.returnValues[0];
      const gmxAccountBalance: bigint | undefined =
        glvRawData[glv.glvToken + "-gmxAccountData"]?.balance?.returnValues[0];
      const sourceChainBalance =
        multichainMarketTokensBalances && srcChainId !== undefined
          ? multichainMarketTokensBalances[srcChainId]?.[glv.glvToken]
          : undefined;

      const balance = srcChainId !== undefined ? gmxAccountBalance : walletBalance;

      const contractSymbol = glvRawData[glv.glvToken + "-tokenData"].symbol.returnValues[0];

      const glvToken: TokenData & {
        contractSymbol: string;
      } = {
        ...tokenConfig,
        address: glv.glvToken,
        prices: glvTokenPrices,
        totalSupply,
        balanceType: getBalanceTypeFromSrcChainId(srcChainId),
        balance,
        gmxAccountBalance,
        sourceChainBalance,
        walletBalance,
        contractSymbol,
      };

      result[glv.glvToken] = {
        ...glv,
        ...glvRawData[glv.glvToken + "-info"].returnValues,
        shiftLastExecutedAt: glvRawData[glv.glvToken + "-info"].glvShiftLastExecutedAt.returnValues[0],
        shiftMinInterval: glvRawData[glv.glvToken + "-info"].glvShiftMinInterval.returnValues[0],
        isGlv: true,
        glvToken: glvToken,
        glvTokenAddress: glv.glvToken,
        longToken: tokensData[glv.longToken],
        shortToken: tokensData[glv.shortToken],
        isSpotOnly: false,
        longTokenAddress: glv.longToken,
        shortTokenAddress: glv.shortToken,
        isSameCollaterals: glv.longToken === glv.shortToken,
        data: "",
        poolValueMax: valueMax,
        poolValueMin: valueMin,
        name: glvName,
        isDisabled: markets.every(
          (market) => glvRawData[glv.glvToken + "-" + market + "-info"].isGlvDisabled.returnValues[0]
        ),
        marketAddresses,
        markets: markets
          .map((market) => {
            const marketData = glvRawData[glv.glvToken + "-" + market + "-info"];
            const marketBalance = glvRawData[glv.glvToken + "-" + market + "-gm-balance"].balance.returnValues[0];

            let maxMarketTokenBalanceUsd = marketData.maxMarketTokenBalanceUsd.returnValues[0];
            let glvMaxMarketTokenBalanceAmount = marketData.glvMaxMarketTokenBalanceAmount.returnValues[0];

            if (maxMarketTokenBalanceUsd === 0n) {
              maxMarketTokenBalanceUsd = expandDecimals(1_000_000_000, USD_DECIMALS);
            }

            if (glvMaxMarketTokenBalanceAmount === 0n) {
              glvMaxMarketTokenBalanceAmount = expandDecimals(1_000_000_000, GM_DECIMALS);
            }

            return {
              address: market,
              isDisabled: marketData.isGlvDisabled.returnValues[0],
              maxMarketTokenBalanceUsd,
              glvMaxMarketTokenBalanceAmount,
              gmBalance: marketBalance,
            };
          })
          .sort((a, b) => {
            return a.gmBalance > b.gmBalance ? -1 : 1;
          }),
      };
    });

    return result;
  }, [
    chainId,
    glvsInfo,
    marketsInfoData,
    multichainMarketTokensBalances,
    pricedGlvs,
    pricesData,
    srcChainId,
    tokensData,
  ]);

  // TODO MLTCH: use updated tokens balances hook
  // useUpdatedTokensBalances()

  const updatedGlvData = useMemo(() => {
    if (!glvData) {
      return glvData;
    }

    const result = structuredClone(glvData);
    const updateEntries = entries(websocketTokenBalancesUpdates);

    for (const [tokenAddress, balanceUpdate] of updateEntries) {
      if (!result[tokenAddress] || !balanceUpdate) {
        continue;
      }

      const glvToken = result[tokenAddress].glvToken;

      if (glvToken.balance !== undefined) {
        glvToken.balance = updateTokenBalance(balanceUpdate, glvToken.balance, TokenBalanceType.Wallet);
      }
    }

    return result;
  }, [glvData, websocketTokenBalancesUpdates]);

  return {
    glvs,
    glvData: updatedGlvData,
    isLoading: isLoadingGlvs || (Boolean(shouldRequest) && !glvsInfo),
  };
}

import { useEffect, useMemo, useState } from "react";
import { ContractFunctionParameters, zeroAddress } from "viem";

import { ContractsChainId } from "config/chains";
import { getContract } from "config/contracts";
import { hashedPositionKey } from "config/dataStore";
import { FreshnessMetricId } from "lib/metrics";
import { freshnessMetrics } from "lib/metrics/reportFreshnessMetric";
import { executeMulticall, useMulticall } from "lib/multicall";
import type { ContractCallConfig, MulticallRequestConfig } from "lib/multicall";
import { serializeMulticallErrors } from "lib/multicall/utils";
import { getByKey } from "lib/objects";
import { sleep } from "lib/sleep";
import { FREQUENT_MULTICALL_REFRESH_INTERVAL } from "lib/timeConstants";
import { abis } from "sdk/abis";
import { getContractMarketPrices } from "sdk/utils/markets";
import type { ContractMarketPrices, MarketsData } from "sdk/utils/markets/types";
import { getPositionKey } from "sdk/utils/positions";
import type { PositionsData } from "sdk/utils/positions/types";
import type { TokensData } from "sdk/utils/tokens/types";

import { useSamplePositions } from "components/TokenBalanceRow/tester/tokenListTester"; // rewards-tester

import { trackMissedMarketPrices } from "./missedMarketPrices";
import { useOptimisticPositions } from "./useOptimisticPositions";

export { getPendingMockPosition } from "./useOptimisticPositions";

const MAX_POSITIONS_COUNT = 1000n;
const RAW_POSITIONS_TIMEOUT = 60_000;
const POSITIONS_INFO_CHUNK_SIZE = 40;

type PositionsResult = {
  positionsData?: PositionsData;
  allPossiblePositionsKeys?: string[];
  error?: Error;
};

type RawPositionResult = {
  addresses: { account: string; market: string; collateralToken: string };
  flags: { isLong: boolean };
};

type PositionInfoResult = {
  position: {
    addresses: { account: string; market: string; collateralToken: string };
    numbers: {
      sizeInUsd: bigint;
      sizeInTokens: bigint;
      collateralAmount: bigint;
      increasedAtTime: bigint;
      decreasedAtTime: bigint;
      pendingImpactAmount: bigint;
      // the pre-2.2.1 Reader does not return these
      realizedUncappedPnlUsd?: bigint;
      realizedPnlUsd?: bigint;
      cappedPnlPoolTokenAmount?: bigint;
      cappedPnlAllowancePerPrice?: bigint;
    };
    flags: { isLong: boolean };
  };
  fees: {
    borrowing: { borrowingFeeUsd: bigint };
    funding: {
      fundingFeeAmount: bigint;
      claimableLongTokenAmount: bigint;
      claimableShortTokenAmount: bigint;
    };
    referral: { traderDiscountAmount: bigint };
    ui: { uiFeeAmount: bigint };
    positionFeeAmount: bigint;
  };
  basePnlUsd: bigint;
  positionValueInUsd: bigint;
};

type PositionsInfoRequestConfig = MulticallRequestConfig<{
  reader: {
    calls: Record<string, ContractCallConfig>;
  };
}>;

export function usePositions(
  chainId: ContractsChainId,
  p: {
    marketsData?: MarketsData;
    tokensData?: TokensData;
    account: string | null | undefined;
    enabled?: boolean;
  }
): PositionsResult {
  const { marketsData, tokensData, account, enabled = true } = p;
  const [disableBatching, setDisableBatching] = useState(true);

  const keysAndPrices = useKeysAndPricesParams({
    chainId,
    marketsData,
    tokensData,
    account,
  });

  const positionsKey = useMemo(
    () => (enabled && account && keysAndPrices.marketsKeys.length ? [account, keysAndPrices.marketsKeys] : null),
    [account, enabled, keysAndPrices.marketsKeys]
  );

  const { data, error: positionsError } = useMulticall(chainId, "usePositionsData", {
    key: positionsKey,

    refreshInterval: FREQUENT_MULTICALL_REFRESH_INTERVAL,
    clearUnusedKeys: true,
    keepPreviousData: true,
    disableBatching,

    request: async (requestChainId): Promise<PositionsInfoRequestConfig> => {
      const rawPositionsResult = await Promise.race([
        sleep(RAW_POSITIONS_TIMEOUT).then(() => Promise.reject(new Error("getAccountPositions timeout"))),
        executeMulticall(
          requestChainId,
          {
            reader: {
              contractAddress: getContract(requestChainId, "SyntheticsReader"),
              abiId: "SyntheticsReader",
              calls: {
                positions: {
                  methodName: "getAccountPositions",
                  params: [
                    getContract(requestChainId, "DataStore"),
                    account!,
                    0n,
                    MAX_POSITIONS_COUNT,
                  ] satisfies ContractFunctionParameters<
                    typeof abis.SyntheticsReader,
                    "view",
                    "getAccountPositions"
                  >["args"],
                },
              },
            },
          },
          "urgent",
          "usePositionsRaw"
        ),
      ]);

      const rawPositions = rawPositionsResult.data.reader?.positions?.returnValues as RawPositionResult[] | undefined;

      if (!rawPositionsResult.success || !rawPositions) {
        throw new Error(`getAccountPositions request failed: ${serializeMulticallErrors(rawPositionsResult.errors)}`);
      }

      const positionsKeys: `0x${string}`[] = [];
      const positionsPrices: ContractMarketPrices[] = [];

      for (const rawPosition of rawPositions) {
        const { account: positionAccount, market: marketAddress, collateralToken } = rawPosition.addresses;

        const market = getByKey(marketsData, marketAddress);
        const marketPrices = market && tokensData ? getContractMarketPrices(tokensData, market) : undefined;

        trackMissedMarketPrices({
          chainId: requestChainId,
          marketAddress,
          marketName: market?.name,
          source: "usePositions",
          hasPrices: Boolean(marketPrices),
        });

        if (!marketPrices) {
          continue;
        }

        positionsKeys.push(
          hashedPositionKey(positionAccount, marketAddress, collateralToken, rawPosition.flags.isLong) as `0x${string}`
        );
        positionsPrices.push(marketPrices);
      }

      const chunksCount = Math.max(1, Math.ceil(positionsKeys.length / POSITIONS_INFO_CHUNK_SIZE));
      const standalone = chunksCount > 1;

      const calls: Record<string, ContractCallConfig> = {};

      for (let i = 0; i < chunksCount; i++) {
        const from = i * POSITIONS_INFO_CHUNK_SIZE;
        const to = from + POSITIONS_INFO_CHUNK_SIZE;

        calls[`positions_${i}`] = {
          methodName: "getPositionInfoList",
          params: [
            getContract(requestChainId, "DataStore"),
            getContract(requestChainId, "ReferralStorage"),
            positionsKeys.slice(from, to),
            positionsPrices.slice(from, to),
            // uiFeeReceiver
            zeroAddress,
          ] satisfies ContractFunctionParameters<typeof abis.SyntheticsReader, "view", "getPositionInfoList">["args"],
          standalone,
        };
      }

      return {
        reader: {
          contractAddress: getContract(requestChainId, "SyntheticsReader"),
          abiId: "SyntheticsReader",
          calls,
        },
      };
    },
    parseResponse: (res, chainId): { account: string; chainId: number; positionsData: PositionsData } => {
      const positions = Object.values(res.data.reader).flatMap((call) => call.returnValues as PositionInfoResult[]);

      freshnessMetrics.reportThrottled(chainId, FreshnessMetricId.Positions);

      const positionsData = positions.reduce((positionsMap: PositionsData, positionInfo: PositionInfoResult) => {
        const { position, fees, basePnlUsd, positionValueInUsd } = positionInfo;
        const { addresses, numbers, flags } = position;
        const { account, market: marketAddress, collateralToken: collateralTokenAddress } = addresses;

        // Empty position
        if (numbers.increasedAtTime == 0n) {
          return positionsMap;
        }

        const positionKey = getPositionKey(account, marketAddress, collateralTokenAddress, flags.isLong);
        const contractPositionKey = hashedPositionKey(account, marketAddress, collateralTokenAddress, flags.isLong);

        positionsMap[positionKey] = {
          key: positionKey,
          contractKey: contractPositionKey,
          account,
          marketAddress,
          collateralTokenAddress,
          sizeInUsd: numbers.sizeInUsd,
          sizeInTokens: numbers.sizeInTokens,
          collateralAmount: numbers.collateralAmount,
          increasedAtTime: numbers.increasedAtTime,
          decreasedAtTime: numbers.decreasedAtTime,
          isLong: flags.isLong,
          pendingBorrowingFeesUsd: fees.borrowing.borrowingFeeUsd,
          fundingFeeAmount: fees.funding.fundingFeeAmount,
          claimableLongTokenAmount: fees.funding.claimableLongTokenAmount,
          claimableShortTokenAmount: fees.funding.claimableShortTokenAmount,
          pendingImpactAmount: numbers.pendingImpactAmount,
          realizedUncappedPnlUsd: numbers.realizedUncappedPnlUsd,
          realizedPnlUsd: numbers.realizedPnlUsd,
          cappedPnlPoolTokenAmount: numbers.cappedPnlPoolTokenAmount,
          cappedPnlAllowancePerPrice: numbers.cappedPnlAllowancePerPrice,
          pnl: basePnlUsd,
          positionFeeAmount: fees.positionFeeAmount,
          traderDiscountAmount: fees.referral.traderDiscountAmount,
          uiFeeAmount: fees.ui.uiFeeAmount,
          positionValueInUsd,
          data: "",
        };

        return positionsMap;
      }, {} as PositionsData);

      return { account: account!, chainId, positionsData };
    },
  });

  const loadedPositionsData =
    data && data.account === account && data.chainId === chainId ? data.positionsData : undefined;
  const isLoading = Boolean(positionsKey) && loadedPositionsData === undefined;

  useEffect(() => {
    if (loadedPositionsData && disableBatching) {
      setDisableBatching(false);
    }
  }, [disableBatching, loadedPositionsData]);

  useEffect(() => {
    if (!positionsKey) {
      freshnessMetrics.clear(chainId, FreshnessMetricId.Positions);
    }
  }, [positionsKey, chainId]);

  const optimisticPositionsData = useOptimisticPositions({
    positionsData: loadedPositionsData,
    allPositionsKeys: keysAndPrices?.allPositionsKeys,
    isLoading,
  });

  const samplePositions = useSamplePositions({ account, marketsData, tokensData }); // rewards-tester

  return {
    positionsData: samplePositions ?? optimisticPositionsData, // rewards-tester
    error: positionsError,
  };
}

function useKeysAndPricesParams(p: {
  chainId: ContractsChainId;
  account: string | null | undefined;
  marketsData: MarketsData | undefined;
  tokensData: TokensData | undefined;
}) {
  const { chainId, account, marketsData, tokensData } = p;

  return useMemo(() => {
    const values = {
      allPositionsKeys: [] as string[],
      marketsKeys: [] as string[],
    };

    if (!account || !marketsData || !tokensData) {
      return values;
    }

    const markets = Object.values(marketsData);
    // No prices at all means the tickers request is failing, which tickersErrors already counts
    const hasAnyPrices = Object.keys(tokensData).length > 0;

    for (const market of markets) {
      if (market.isSpotOnly) {
        continue;
      }

      const marketPrices = getContractMarketPrices(tokensData, market);

      if (hasAnyPrices) {
        trackMissedMarketPrices({
          chainId,
          marketAddress: market.marketTokenAddress,
          marketName: market.name,
          source: "useKeysAndPricesParams",
          hasPrices: Boolean(marketPrices),
        });
      }

      if (!marketPrices) {
        continue;
      }

      values.marketsKeys.push(market.marketTokenAddress);

      const collaterals = market.isSameCollaterals
        ? [market.longTokenAddress]
        : [market.longTokenAddress, market.shortTokenAddress];

      for (const collateralAddress of collaterals) {
        for (const isLong of [true, false]) {
          const positionKey = getPositionKey(account, market.marketTokenAddress, collateralAddress, isLong);
          values.allPositionsKeys.push(positionKey);
        }
      }
    }

    return values;
  }, [chainId, account, marketsData, tokensData]);
}

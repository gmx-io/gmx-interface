import useSWR from "swr";

import { useGmxSdk } from "context/GmxSdkContext/GmxSdkContext";
import { GMX_DECIMALS } from "lib/legacy";
import { bigintToNumber } from "lib/numbers";
import { CONFIG_UPDATE_INTERVAL } from "lib/timeConstants";
import type { BuybackWeeklyStatsResponse } from "sdk/clients/v2";
import type { ContractsChainId } from "sdk/configs/chains";
import { periodToSeconds } from "sdk/utils/time";

export type { BuybackWeekData, BuybackMonthData, BuybackSummary, BuybackWeeklyStatsResponse } from "sdk/clients/v2";

export function useBuybackWeeklyStats(chainId: ContractsChainId) {
  const sdk = useGmxSdk(chainId);

  const { data, error, isLoading } = useSWR<BuybackWeeklyStatsResponse>(
    sdk ? ["buybackWeeklyStats", chainId] : null,
    async () => sdk!.fetchBuybackWeeklyStats(),
    {
      refreshInterval: CONFIG_UPDATE_INTERVAL,
    }
  );

  return { data, error, isLoading };
}

const SECONDS_PER_WEEK = periodToSeconds(7, "1d");

const RATE_WINDOW_WEEKS = 4;

export function getRecentAvgWeeklyBuybackGmx(data: BuybackWeeklyStatsResponse | undefined): number | undefined {
  if (!data?.weeks) return undefined;

  const nonZeroCompletedWeeks = data.weeks.filter(
    (w) => w.weekEnd - w.weekStart >= SECONDS_PER_WEEK && BigInt(w.weeklyAccrued) > 0n
  );
  const rateWindow = nonZeroCompletedWeeks.slice(-RATE_WINDOW_WEEKS);

  if (rateWindow.length < RATE_WINDOW_WEEKS) return undefined;

  return (
    rateWindow.reduce((sum, w) => sum + bigintToNumber(BigInt(w.weeklyAccrued), GMX_DECIMALS), 0) / rateWindow.length
  );
}

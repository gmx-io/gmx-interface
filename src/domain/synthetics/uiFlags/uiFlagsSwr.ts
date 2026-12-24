import { SWRConfig, type SWRConfiguration } from "swr";

import type { ContractsChainId } from "config/chains";
import { CONFIG_UPDATE_INTERVAL } from "lib/timeConstants";
import { retryAtRefreshCadence } from "lib/useSWRWithFreshness";

// the default backoff waits a minute at most up to this retry
const MAX_BACKOFF_RETRIES = 3;

// one key for one keeper: an answer read on one network is the latest one on the others too
export function getUiFlagsKey(chainId: ContractsChainId) {
  return ["uiFlags", chainId] as const;
}

export const UI_FLAGS_SWR_OPTIONS = {
  refreshInterval: CONFIG_UPDATE_INTERVAL,
  // polling stops while a request fails, so the retries have to keep its pace for a switched flag to arrive
  onErrorRetry: (...args) =>
    args[4].retryCount > MAX_BACKOFF_RETRIES
      ? retryAtRefreshCadence(...args)
      : SWRConfig.defaultValue.onErrorRetry(...args),
} satisfies SWRConfiguration;

import { type Cache, SWRConfig, type SWRConfiguration } from "swr";
import { cache } from "swr/_internal";

import { MULTICALL_ERROR_RETRY_DELAY, MulticallBatchError } from "lib/multicall/MulticallBatchError";
import { swrGCMiddleware } from "lib/swrMiddlewares";
import { FREQUENT_UPDATE_INTERVAL } from "lib/timeConstants";

const FIRST_MULTICALL_ERROR_RETRY_DELAY = 15_000;

export let swrCache: Cache = cache;

export const SWRConfigProp: SWRConfiguration = {
  refreshInterval: FREQUENT_UPDATE_INTERVAL,
  refreshWhenHidden: false,
  refreshWhenOffline: false,
  onErrorRetry(error, key, config, revalidate, options) {
    SWRConfig.defaultValue.onErrorRetry(
      error,
      key,
      config,
      error instanceof MulticallBatchError
        ? (retryOptions) => {
            const delay = options.retryCount === 1 ? FIRST_MULTICALL_ERROR_RETRY_DELAY : MULTICALL_ERROR_RETRY_DELAY;
            window.setTimeout(revalidate, delay, retryOptions);
          }
        : revalidate,
      options
    );
  },
  // @ts-ignore
  use: [swrGCMiddleware],
};

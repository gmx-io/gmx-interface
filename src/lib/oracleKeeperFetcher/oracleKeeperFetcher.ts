import { ContractsChainId } from "config/chains";
import type { UiFlag } from "domain/synthetics/uiFlags/useUiFlagsRequest";
import { Bar, FromNewToOldArray } from "domain/tradingview/types";
import { NetworkStatusObserver } from "lib/FallbackTracker/NetworkStatusObserver";
import { withFallback } from "lib/FallbackTracker/withFallback";
import { metrics, OracleKeeperFailureCounter, TickersPartialDataCounter } from "lib/metrics";
import { subscribeForOracleTrackerMetrics } from "lib/metrics/oracleTrackerMetrics";
import {
  getOracleKeeperFallbackUrls,
  getOracleKeeperUrl,
  ORACLE_FALLBACK_TRACKER_CONFIG,
} from "sdk/configs/oracleKeeper";
import { getNormalizedTokenSymbol } from "sdk/configs/tokens";
import { buildUrl } from "sdk/utils/buildUrl";

import { _debugOracleKeeper, OracleKeeperDebugFlags } from "./_debug";
import { OracleKeeperFallbackTracker } from "./OracleFallbackTracker";
import {
  ApiMarket,
  ApiMarketState,
  ApyInfo,
  ApyPeriod,
  BatchReportBody,
  DayPriceCandle,
  OracleFetcher,
  PerformanceAnnualizedResponse,
  PerformancePeriod,
  PerformanceSnapshotsResponse,
  RawIncentivesStats,
  TickersResponse,
} from "./types";
import { consumeUiFlagsPrefetch } from "./uiFlagsPrefetch";

function parseOracleCandle(rawCandle: number[]): Bar {
  const [time, open, high, low, close] = rawCandle;

  return {
    time,
    open,
    high,
    low,
    close,
  };
}

function validatePerformanceResponse(data: unknown, response: Response) {
  if (!response.ok || !Array.isArray(data)) return new Error("Invalid performance response");
}

function validateUiFlagsResponse(_data: unknown, response: Response) {
  if (!response.ok) return new Error("Invalid ui flags response");
}

export const failsPerMinuteToFallback = 3;
const UI_FLAGS_TIMEOUT_MS = 10_000;

export class OracleKeeperFetcher implements OracleFetcher {
  chainId: ContractsChainId;
  mainUrl: string;
  oracleTracker: OracleKeeperFallbackTracker;
  expectedTickerAddresses = new Set<string>();
  private isTracking = false;
  private didSubscribe = false;

  constructor(p: { chainId: ContractsChainId; track?: boolean }) {
    this.chainId = p.chainId;
    this.mainUrl = getOracleKeeperUrl(this.chainId);

    this.oracleTracker = new OracleKeeperFallbackTracker({
      ...ORACLE_FALLBACK_TRACKER_CONFIG,
      chainId: this.chainId,
      mainUrl: this.mainUrl,
      fallbacks: getOracleKeeperFallbackUrls(this.chainId),
      networkStatusObserver: NetworkStatusObserver.getInstance(),
    });

    if (p.track !== false) {
      this.ensureTracking();
    }
  }

  ensureTracking() {
    if (this.isTracking) {
      return;
    }

    this.isTracking = true;
    this.oracleTracker.startTracking();

    if (!this.didSubscribe) {
      subscribeForOracleTrackerMetrics(this.oracleTracker);
      this.didSubscribe = true;
    }
  }

  pauseTracking() {
    if (!this.isTracking) {
      return;
    }

    this.isTracking = false;
    this.oracleTracker.stopTracking();
  }

  get url() {
    return this.oracleTracker.getCurrentEndpoints().primary;
  }

  handleFailure(path: string, endpoint: string = this.url) {
    metrics.pushCounter<OracleKeeperFailureCounter>("oracleKeeper.failure", {
      chainId: this.chainId,
      method: path.split("?")[0],
    });

    this.oracleTracker.reportFailure(endpoint);
  }

  handlePartialTickers(endpoint: string) {
    // eslint-disable-next-line no-console
    console.warn("tickersPartialData", { endpoint });

    _debugOracleKeeper?.dispatchEvent({
      type: "tickers-partial",
      chainId: this.chainId,
      endpoint,
    });

    metrics.pushCounter<TickersPartialDataCounter>("tickersPartialData");
    this.handleFailure("tickers", endpoint);
  }

  request = (
    path: `/${string}`,
    opts: {
      query?: Record<string, string | number | undefined | boolean>;
      validate?: (res: any, response: Response) => Error | undefined;
      isComplete?: (res: any) => boolean;
      onIncomplete?: (endpoint: string) => void;
      timeoutMs?: number;
      // For simplicity, support only tickers debug id for now
      debugId?: "tickers";
    }
  ) => {
    const endpoints = this.oracleTracker.getCurrentEndpoints();
    let lastIncompleteResult: any;

    return withFallback<any, string>({
      endpoints: [endpoints.primary, ...endpoints.fallbacks],
      shouldFallback: (error, result) => Boolean(error) || (opts.isComplete !== undefined && !opts.isComplete(result)),
      fn: (endpoint) => {
        if (opts.debugId) {
          _debugOracleKeeper?.dispatchEvent({
            type: `${opts.debugId}-start`,
            chainId: this.chainId,
            endpoint,
          });
        }

        const url = buildUrl(endpoint, path, opts.query);

        return (opts.timeoutMs ? fetch(url, { signal: AbortSignal.timeout(opts.timeoutMs) }) : fetch(url))
          .then(async (response) => {
            let res = await response.json();
            const error = opts.validate?.(res, response);

            if (error) {
              throw error;
            }

            if (
              opts.debugId === "tickers" &&
              _debugOracleKeeper?.getFlag(OracleKeeperDebugFlags.TriggerTickersFailure)
            ) {
              return Promise.reject(new Error("Debug: Triggered tickers failure"));
            }

            if (opts.debugId) {
              _debugOracleKeeper?.dispatchEvent({
                type: `${opts.debugId}-success`,
                chainId: this.chainId,
                endpoint,
              });
            }

            if (
              opts.debugId === "tickers" &&
              endpoint === endpoints.primary &&
              _debugOracleKeeper?.getFlag(OracleKeeperDebugFlags.TriggerPartialTickers)
            ) {
              res = res.slice(0, Math.floor(res.length / 2));
            }

            if (opts.isComplete !== undefined && !opts.isComplete(res)) {
              lastIncompleteResult = res;
              opts.onIncomplete?.(endpoint);
            }

            return res;
          })
          .catch((e) => {
            if (opts.debugId) {
              _debugOracleKeeper?.dispatchEvent({
                type: `${opts.debugId}-failed`,
                chainId: this.chainId,
                endpoint,
              });
            }

            // eslint-disable-next-line no-console
            console.error(e);
            this.handleFailure(path);
            throw e;
          });
      },
    }).catch((error) => {
      if (lastIncompleteResult !== undefined) {
        return lastIncompleteResult;
      }

      throw error;
    });
  };

  post = ({ path, body, keepalive }: { path: `/${string}`; body: any; keepalive?: boolean }) => {
    const endpoints = this.oracleTracker.getCurrentEndpoints();
    const baseUrl = endpoints.primary;
    return fetch(buildUrl(baseUrl, path), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      keepalive,
    });
  };

  fetchTickers(): Promise<TickersResponse> {
    const incompleteEndpoints: string[] = [];

    return this.request("/prices/tickers", {
      validate: (res) => {
        if (!res.length) {
          return new Error("Invalid tickers response");
        }

        return undefined;
      },
      isComplete: (res: TickersResponse) => this.hasExpectedTickers(res),
      onIncomplete: (endpoint) => incompleteEndpoints.push(endpoint),
      debugId: "tickers",
    }).then((tickers: TickersResponse) => {
      if (this.hasExpectedTickers(tickers)) {
        incompleteEndpoints.forEach((endpoint) => this.handlePartialTickers(endpoint));
      }

      this.expectedTickerAddresses = new Set(tickers.map((ticker) => ticker.tokenAddress));

      return tickers;
    });
  }

  hasExpectedTickers(tickers: TickersResponse) {
    const received = new Set(tickers.map((ticker) => ticker.tokenAddress));

    return Array.from(this.expectedTickerAddresses).every((address) => received.has(address));
  }

  fetch24hPrices(): Promise<DayPriceCandle[]> {
    return this.request("/prices/24h", {
      validate: (res) => {
        if (!res?.length) {
          return new Error("Invalid 24h prices response");
        }
        return undefined;
      },
    });
  }

  fetchPostBatchReport(body: BatchReportBody, opts?: { keepalive?: boolean }): Promise<Response> {
    return this.post({ path: "/report/ui/batch_report", body, keepalive: opts?.keepalive });
  }

  fetchApys(period: ApyPeriod): Promise<ApyInfo> {
    return this.request("/apy", { query: { period } });
  }

  async fetchOracleCandles(tokenSymbol: string, period: string, limit: number): Promise<FromNewToOldArray<Bar>> {
    tokenSymbol = getNormalizedTokenSymbol(tokenSymbol);

    return this.request("/prices/candles", { query: { tokenSymbol, period, limit } }).then((res) => {
      if (!Array.isArray(res.candles) || (res.candles.length === 0 && limit > 0)) {
        throw new Error("Invalid candles response");
      }

      return res.candles.map(parseOracleCandle);
    });
  }

  async fetchIncentivesRewards(): Promise<RawIncentivesStats | null> {
    return this.request("/incentives", { query: { ignoreStartDate: undefined } });
  }

  async fetchUiVersion(currentVersion: number, active: boolean): Promise<number> {
    return this.request("/ui/min_version", { query: { client_version: currentVersion, active } }).then(
      (res) => res.version
    );
  }

  fetchPerformanceAnnualized(period: PerformancePeriod, address?: string): Promise<PerformanceAnnualizedResponse> {
    return this.request("/performance/annualized", {
      query: { period, address },
      validate: validatePerformanceResponse,
    });
  }

  fetchPerformanceSnapshots(period: PerformancePeriod, address?: string): Promise<PerformanceSnapshotsResponse> {
    return this.request("/performance/snapshots", {
      query: { period, address },
      validate: validatePerformanceResponse,
    });
  }

  fetchUiFlags(): Promise<Record<string, UiFlag>> {
    // without a timeout one hung request would stop the polling, and a switched flag would never arrive
    const request = () =>
      this.request("/ui-flags/v2", { validate: validateUiFlagsResponse, timeoutMs: UI_FLAGS_TIMEOUT_MS });
    const prefetched = consumeUiFlagsPrefetch(
      buildUrl(this.oracleTracker.getCurrentEndpoints().primary, "/ui-flags/v2")
    );

    if (prefetched) {
      return prefetched.then((flags) => (flags ? (flags as Record<string, UiFlag>) : request()));
    }

    return request();
  }

  fetchMarkets(): Promise<ApiMarket[]> {
    return this.request("/markets", {
      validate: (res) => {
        if (!res || !Array.isArray(res.markets)) return new Error("Invalid /markets response");
        return undefined;
      },
    }).then((res) => res.markets as ApiMarket[]);
  }

  fetchMarketsState(): Promise<ApiMarketState[]> {
    return this.request("/markets/state", {
      validate: (res) => {
        if (!res || !Array.isArray(res.markets)) return new Error("Invalid /markets/state response");
        return undefined;
      },
    }).then((res) => res.markets as ApiMarketState[]);
  }
}

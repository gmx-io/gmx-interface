import { isDevelopment } from "config/env";
import { METRICS_PENDING_EVENTS_KEY as CACHED_METRICS_DATA_KEY, METRICS_TIMERS_KEY } from "config/localStorage";
import { deserializeBigIntsInObject, serializeBigIntsInObject } from "lib/numbers";
import {
  BatchReportItem,
  CounterPayload,
  EventPayload,
  OracleFetcher,
  TimingPayload,
} from "lib/oracleKeeperFetcher/types";
import { sleep } from "lib/sleep";
import { getRawSessionId } from "lib/userAnalytics/sessionId";
import { getAppVersion } from "lib/version";
import { getWalletNames, WalletNames } from "lib/wallets/getWalletNames";
import { ErrorData, ErrorLike, parseError } from "sdk/utils/errors";

import { _debugMetrics } from "./_debug";
import {
  METRIC_COUNTER_DISPATCH_NAME,
  METRIC_EVENT_DISPATCH_NAME,
  METRIC_TIMING_DISPATCH_NAME,
} from "./emitMetricEvent";
import { getErrorReportFields } from "./errorReportFields";
import { OrderCreationTracker } from "./orderCreationTracking";
import { createRepeatedEventsReporter } from "./repeatedEventsReporter";
import { maskSolanaValues, scrubReportUrl, scrubTextUrls } from "./reportTextRules";
import { scrubPersonalData, scrubPersonalDataFields } from "./scrubPersonalData";
import { getStorageItem, setStorageItem } from "./storage";
import { ErrorEvent, GlobalMetricData, LongTaskTiming, WalletCapabilitiesEvent } from "./types";

export type MetricEventParams = {
  event: string;
  data?: object;
  time?: number;
  isError?: boolean;
  isCounter?: boolean;
  isTiming?: boolean;
};

const MAX_METRICS_STORE_TIME = 1000 * 60; // 1 min
const MAX_QUEUE_LENGTH = 500;
const MAX_BATCH_LENGTH = 100;
const BATCH_INTERVAL_MS = 3000;
const BANNED_CUSTOM_FIELDS = ["metricId"];
// An EIP-7702 delegate is contract code shared by many wallets, and this event exists to name it
const PUBLIC_ADDRESS_FIELDS: Partial<Record<string, string[]>> = {
  ["wallet.capabilities" satisfies WalletCapabilitiesEvent["event"]]: [
    "delegateAddress" satisfies keyof WalletCapabilitiesEvent["data"],
  ],
};
const BAD_REQUEST_ERROR = "BadRequest";
const REPEAT_FOLDED_EVENTS = ["error", "multicall.timeout", "multicall.error"];

type CachedMetricData = { _metricDataCreated: number; metricId: string };
type CachedMetricsData = { [key: string]: CachedMetricData };
type Timers = { [key: string]: number };
type DeferredEvent = { item: BatchReportItem; isSentInBatch: boolean };

function getRepeatKey({ event, isError, time, data }: MetricEventParams) {
  try {
    return JSON.stringify([event, isError, time, data], (_, value) =>
      typeof value === "bigint" ? value.toString() : value
    );
  } catch {
    return undefined;
  }
}

function getReportUrl() {
  return scrubPersonalData(scrubReportUrl(window.location.href));
}

/** A replayed startup error is about the network of its own load, not of the load that sends it */
function getReplayedNetwork(fields: Record<string, unknown> | undefined) {
  return fields?.isReplayed && fields.networkId ? { networkId: fields.networkId } : {};
}

/** parseError cuts the groups and replaces their digits, so what the scrubber drops can't be found in them afterwards */
function withMaskedGroups(data: ErrorData): ErrorData {
  const { errorMessage, errorStack = "", errorGroup, txErrorType, parentError } = data;

  if (typeof errorMessage !== "string" || typeof errorStack !== "string" || typeof errorGroup !== "string") {
    return data;
  }

  const message = maskSolanaValues(scrubTextUrls(errorMessage));
  const stack = maskSolanaValues(scrubTextUrls(errorStack));
  const groups =
    message !== errorMessage || stack !== errorStack
      ? parseError(Object.assign(new Error(message), { stack }))
      : undefined;

  return {
    ...data,
    ...(groups && {
      errorGroup: txErrorType ? errorGroup : groups.errorGroup,
      errorStackGroup: groups.errorStackGroup,
      errorStackHash: groups.errorStackHash,
    }),
    ...(parentError && { parentError: withMaskedGroups(parentError) }),
  };
}

class Metrics {
  fetcher?: OracleFetcher;
  debug = false;
  globalMetricData: GlobalMetricData = {} as GlobalMetricData;
  queue: BatchReportItem[] = [];
  deferredEvents = new Map<BatchReportItem, DeferredEvent>();
  releasedDeferredItems: BatchReportItem[] = [];
  isSendFailing = false;
  wallets?: WalletNames;
  eventIndex = 0;
  isProcessing = false;
  isGlobalPropsFilled = false;
  initGlobalPropsRetries = 3;
  performanceObserver?: PerformanceObserver;
  repeatedEventsReporter = createRepeatedEventsReporter<EventPayload>((payload, repeats) => {
    this.queueEventPayload(repeats ? { ...payload, customFields: { ...payload.customFields, ...repeats } } : payload);
  });
  orderCreationTracker = new OrderCreationTracker();

  static _instance: Metrics;

  static get instance() {
    if (!Metrics._instance) {
      Metrics._instance = new Metrics();
    }

    return Metrics._instance;
  }

  setFetcher = (fetcher: OracleFetcher) => {
    this.fetcher = fetcher;

    // A fresh session queues nothing before this runs, so the loop has to start while the queue is empty
    if (!this.isProcessing) {
      this._processQueue();
    }
  };

  setDebug = (val: boolean) => {
    this.debug = val;
  };

  setGlobalMetricData = (meta: GlobalMetricData) => {
    this.globalMetricData = { ...this.globalMetricData, ...meta };
  };

  async updateWalletNames() {
    this.wallets = await getWalletNames();
  }

  pushBatchItem = (item: BatchReportItem) => {
    _debugMetrics?.logBatchItem([item]);

    this.queue.push(item);
  };

  sendBatchItems = (items: BatchReportItem[], opts?: { keepalive?: boolean }) => {
    _debugMetrics?.logBatchItem(items);

    if (!this.fetcher) {
      return Promise.reject(new Error("Metrics: fetcher is not initialized"));
    }

    return this.fetcher.fetchPostBatchReport({ items }, opts).then(
      (res) => {
        this.isSendFailing = !res.ok && res.status !== 400;
        return res;
      },
      (error) => {
        this.isSendFailing = true;
        throw error;
      }
    );
  };

  // Require Generic type to be specified
  pushEvent = <T extends MetricEventParams = never>(params: T) => {
    const payload = this.createEventPayload(params);
    const repeatKey = REPEAT_FOLDED_EVENTS.includes(params.event) ? getRepeatKey(params) : undefined;

    if (repeatKey === undefined) {
      this.queueEventPayload(payload);
      return;
    }

    this.repeatedEventsReporter.onEvent(repeatKey, payload);
  };

  createEventPayload = ({ time, isError, data, event }: MetricEventParams): EventPayload => {
    const fields = data ? this.serializeCustomFields(withMaskedGroups(data), PUBLIC_ADDRESS_FIELDS[event]) : {};

    return {
      isDev: isDevelopment(),
      host: window.location.host,
      url: getReportUrl(),
      event: event,
      version: getAppVersion(),
      isError: Boolean(isError),
      time,
      isMissedGlobalMetricData: !this.getIsGlobalPropsInited(),
      customFields: {
        ...fields,
        // From the raw data, so the fingerprint doesn't depend on where a cut fell
        ...(isError
          ? { ...getErrorReportFields(event, data ?? {}), page: scrubPersonalData(window.location.pathname) }
          : {}),
        ...this.globalMetricData,
        ...getReplayedNetwork(fields),
        wallets: this.wallets,
        sessionId: getRawSessionId(),
        uiTimestamp: Date.now(),
      },
    };
  };

  deferEvent = (params: MetricEventParams): DeferredEvent => {
    const payload = this.createEventPayload(params);
    const deferredEvent: DeferredEvent = { item: { type: "event", payload }, isSentInBatch: false };

    _debugMetrics?.logEvent(payload);

    this.deferredEvents.set(deferredEvent.item, deferredEvent);
    this.queue.push(deferredEvent.item);

    return deferredEvent;
  };

  releaseDeferredEvent = (deferredEvent: DeferredEvent, customFields: object) => {
    const { item } = deferredEvent;

    if (item.type === "event") {
      item.payload.customFields = { ...item.payload.customFields, ...customFields };
    }

    this.deferredEvents.delete(item);

    if (deferredEvent.isSentInBatch) {
      this.releasedDeferredItems.push(item);
    }
  };

  sendReleasedDeferredEvents = (opts?: { keepalive?: boolean }) => {
    const items = this.releasedDeferredItems.splice(0, MAX_BATCH_LENGTH);

    if (items.length === 0) {
      return;
    }

    this.sendBatchItems(items, opts)
      .then((res) => {
        if (!res.ok && res.status !== 400) {
          this.releasedDeferredItems.push(...items);
        }
      })
      .catch(() => {
        this.releasedDeferredItems.push(...items);
      });
  };

  queueEventPayload = (payload: EventPayload) => {
    _debugMetrics?.logEvent(payload);

    this.queue.push({
      type: "event",
      payload,
    });
  };

  pushCounter<T extends { event: string; data?: object } = never>(event: T["event"], data?: T["data"]) {
    const payload: CounterPayload = {
      event,
      isDev: isDevelopment(),
      host: window.location.host,
      url: getReportUrl(),
      version: getAppVersion(),
      abFlags: this.globalMetricData.abFlags,
      customFields: data ? this.serializeCustomFields(data) : undefined,
    };

    _debugMetrics?.logCounter(payload);

    this.queue.push({
      type: "counter",
      payload,
    });
  }

  pushTiming<T extends { event: string; data?: object } = never>(event: T["event"], time: number, data?: T["data"]) {
    const payload: TimingPayload = {
      event,
      isDev: isDevelopment(),
      host: window.location.host,
      url: getReportUrl(),
      version: getAppVersion(),
      time,
      abFlags: this.globalMetricData.abFlags,
      customFields: data ? this.serializeCustomFields(data) : undefined,
    };

    this.queue.push({
      type: "timing",
      payload,
    });

    _debugMetrics?.logTiming(payload);
  }

  pushError = (error: ErrorLike | string, errorSource: string, fields?: object) => {
    const errorData = parseError(error);

    if (!errorData) {
      return;
    }

    const event: ErrorEvent = {
      event: "error",
      isError: true,
      data: {
        ...errorData,
        errorSource,
        ...fields,
      },
    };

    _debugMetrics?.logError(event);

    this.pushEvent(event);
  };

  _processQueue = async (retryNumber = 0): Promise<void> => {
    this.isProcessing = true;

    // Calculate delay with exponential backoff
    const RETRY_DELAY = BATCH_INTERVAL_MS * Math.pow(2, retryNumber);

    if (!this.fetcher) {
      _debugMetrics?.logQueueState("Fetcher is not initialized");
      return sleep(RETRY_DELAY).then(() => this._processQueue(retryNumber + 1));
    }

    if (this.queue.length === 0) {
      this.sendReleasedDeferredEvents();
      _debugMetrics?.logQueueState("Empty");

      if (this.deferredEvents.size > 0) {
        return sleep(BATCH_INTERVAL_MS).then(() => this._processQueue());
      }

      return sleep(RETRY_DELAY).then(() => this._processQueue(retryNumber + 1));
    }

    if (!this.getIsGlobalPropsInited() && this.initGlobalPropsRetries > 0) {
      _debugMetrics?.logQueueState("Global properties are not inited");
      this.initGlobalPropsRetries--;
      return sleep(RETRY_DELAY).then(() => this._processQueue(retryNumber + 1));
    }

    // Avoid infinite queue growth
    if (this.queue.length > MAX_QUEUE_LENGTH) {
      this.queue = this.queue.slice(-MAX_QUEUE_LENGTH);
      _debugMetrics?.logQueueState("Sliced");
    }

    let items = this.queue.slice(0, MAX_BATCH_LENGTH);

    if (!this.isGlobalPropsFilled && this.globalMetricData.isInited && this.wallets) {
      items = items.map(this.fillBatchItem);
      this.isGlobalPropsFilled = true;
    }

    this.queue = this.queue.slice(MAX_BATCH_LENGTH);

    const deferredEvents = items.flatMap((item) => this.deferredEvents.get(item) ?? []);
    const readyItems = items.filter((item) => !this.deferredEvents.has(item));
    const releasedItems = this.releasedDeferredItems.splice(0, MAX_BATCH_LENGTH - readyItems.length);
    const itemsToSend = [...releasedItems, ...readyItems];

    deferredEvents.forEach((deferredEvent) => {
      deferredEvent.isSentInBatch = true;
    });

    this.sendReleasedDeferredEvents();

    _debugMetrics?.logSendBatchItems(itemsToSend);

    return (itemsToSend.length > 0 ? this.sendBatchItems(itemsToSend) : Promise.resolve(undefined))
      .then(async (res) => {
        if (res?.status === 400) {
          const error = new Error(await res.text());
          error.name = BAD_REQUEST_ERROR;
          throw error;
        }

        if (res && !res.ok) {
          throw new Error(res.statusText);
        }

        return sleep(BATCH_INTERVAL_MS).then(() => this._processQueue());
      })
      .catch((error) => {
        _debugMetrics?.warn(`Error sending batch metrics`, error);

        const releasedBatchItems = deferredEvents
          .filter((deferredEvent) => !this.deferredEvents.has(deferredEvent.item))
          .map((deferredEvent) => deferredEvent.item);

        deferredEvents.forEach((deferredEvent) => {
          deferredEvent.isSentInBatch = false;
        });

        if (error.name === BAD_REQUEST_ERROR) {
          this.pushError(error, "Metrics");
        } else {
          this.queue.push(...items.filter((item) => !releasedBatchItems.includes(item)));
          this.releasedDeferredItems.push(...releasedItems);
        }

        return sleep(RETRY_DELAY).then(() => this._processQueue(retryNumber + 1));
      });
  };

  subscribeToEvents = () => {
    window.addEventListener(METRIC_EVENT_DISPATCH_NAME, this.handleWindowEvent);
    window.addEventListener(METRIC_COUNTER_DISPATCH_NAME, this.handleWindowCounter);
    window.addEventListener(METRIC_TIMING_DISPATCH_NAME, this.handleWindowTiming);
    window.addEventListener("error", this.handleError);
    window.addEventListener("unhandledrejection", this.handleUnhandledRejection);
    this.subscribeToLongTasks();
  };

  unsubscribeFromEvents = () => {
    window.removeEventListener(METRIC_EVENT_DISPATCH_NAME, this.handleWindowEvent);
    window.removeEventListener(METRIC_COUNTER_DISPATCH_NAME, this.handleWindowCounter);
    window.removeEventListener(METRIC_TIMING_DISPATCH_NAME, this.handleWindowTiming);
    window.removeEventListener("error", this.handleError);
    window.removeEventListener("unhandledrejection", this.handleUnhandledRejection);
    this.performanceObserver?.disconnect();
  };

  subscribeToLongTasks = () => {
    if (typeof PerformanceObserver === "undefined") {
      this.pushError(new Error("PerformanceObserver is not supported, skip"), "subscribeToLongTasks");
      return;
    }

    try {
      this.performanceObserver = new PerformanceObserver((list) => {
        try {
          list.getEntries().forEach((entry) => {
            if (entry.name === "self") {
              this.pushTiming<LongTaskTiming>("longtasks.self.timing", entry.duration, {
                isInitialLoad: performance.now() < 20000,
              });
              if (this.debug) {
                // eslint-disable-next-line no-console
                console.debug("Metrics: longTask duration", entry.duration);
              }
            }
          });
        } catch (error) {
          this.pushError(error, "subscribeToLongTasks");
          this.performanceObserver?.disconnect();
        }
      });

      this.performanceObserver.observe({ entryTypes: ["longtask"], buffered: true });
    } catch (error) {
      this.pushError(error, "subscribeToLongTasks");
      this.performanceObserver?.disconnect();
    }
  };

  handleWindowEvent = (event: Event) => {
    const { detail } = event as CustomEvent;
    this.pushEvent<MetricEventParams>(detail);
  };

  handleWindowCounter = (event: Event) => {
    const { detail } = event as CustomEvent;
    this.pushCounter<any>(detail.event, detail.data);
  };

  handleWindowTiming = (event: Event) => {
    const { detail } = event as CustomEvent;
    this.pushTiming<any>(detail.event, detail.time, detail.data);
  };

  handleError = (event: globalThis.ErrorEvent) => {
    const error = event.error;

    if (error) {
      this.pushError(error, "globalError");
    }
  };

  handleUnhandledRejection = (event: PromiseRejectionEvent) => {
    const error = event.reason;

    if (error) {
      this.pushError(error, "unhandledRejection");
    }
  };

  // Require Generic type to be specified
  setCachedMetricData = <TData extends { metricId: string } = never>(metricData: TData): TData & CachedMetricData => {
    const { metricId } = metricData;

    const cachedMetricsData = getStorageItem(CACHED_METRICS_DATA_KEY);
    const metricsData: CachedMetricsData = cachedMetricsData
      ? this.deserializeCachedMetricsData(cachedMetricsData)
      : {};

    const cached = { _metricDataCreated: Date.now(), ...metricData };
    metricsData[metricId] = cached;

    setStorageItem(CACHED_METRICS_DATA_KEY, this.serializeCachedMetricsData(metricsData));

    return cached;
  };

  fillBatchItem = (item: BatchReportItem) => {
    const filledItem = this.fillMissedGlobalProps(item);
    const deferredEvent = this.deferredEvents.get(item);

    if (deferredEvent) {
      this.deferredEvents.delete(item);
      this.deferredEvents.set(filledItem, deferredEvent);
      deferredEvent.item = filledItem;
    }

    return filledItem;
  };

  fillMissedGlobalProps = (item: BatchReportItem) => {
    if (item.type === "event" && item.payload.isMissedGlobalMetricData) {
      return {
        ...item,
        payload: {
          ...item.payload,
          customFields: {
            ...item.payload.customFields,
            ...this.globalMetricData,
            ...getReplayedNetwork(item.payload.customFields),
            wallets: this.wallets,
          },
        },
      };
    }

    return item;
  };

  // Require Generic type to be specified
  getCachedMetricData = <TData extends { metricId: string } = never>(
    metricId: TData["metricId"],
    clear?: boolean
  ): (CachedMetricData & TData) | undefined => {
    const cachedMetricsData = getStorageItem(CACHED_METRICS_DATA_KEY);

    if (!cachedMetricsData) {
      return undefined;
    }

    const metricsData = this.deserializeCachedMetricsData(cachedMetricsData);
    const event = metricsData[metricId];

    if (clear) {
      delete metricsData[metricId];
      setStorageItem(CACHED_METRICS_DATA_KEY, this.serializeCachedMetricsData(metricsData));
    }

    return event as CachedMetricData & TData;
  };

  getCachedMetricIds = (): string[] => {
    const cachedMetricsData = getStorageItem(CACHED_METRICS_DATA_KEY);

    return cachedMetricsData ? Object.keys(this.deserializeCachedMetricsData(cachedMetricsData)) : [];
  };

  getIsGlobalPropsInited = () => {
    return this.globalMetricData.isInited && this.wallets;
  };

  startTimer = (label: string, fromLocalStorage = false) => {
    const storedTimers = getStorageItem(METRICS_TIMERS_KEY, fromLocalStorage);
    const timers = storedTimers ? JSON.parse(storedTimers) : {};

    timers[label] = Date.now();

    setStorageItem(METRICS_TIMERS_KEY, JSON.stringify(this.clearOldTimers(timers)));
  };

  getTime = (label: string, clear?: boolean, fromLocalStorage = false) => {
    const storedTimers = getStorageItem(METRICS_TIMERS_KEY, fromLocalStorage);

    if (!storedTimers) {
      return undefined;
    }

    const timers = JSON.parse(storedTimers);
    const time = timers[label];

    if (!time) {
      return undefined;
    }

    if (clear) {
      delete timers[label];
      setStorageItem(METRICS_TIMERS_KEY, JSON.stringify(this.clearOldTimers(timers)));
    }

    return Date.now() - time;
  };

  serializeCachedMetricsData = (metricsData: CachedMetricsData) => {
    return JSON.stringify(serializeBigIntsInObject(this.clearOldMetrics(metricsData)));
  };

  deserializeCachedMetricsData = (jsonStr: string): CachedMetricsData => {
    return deserializeBigIntsInObject(JSON.parse(jsonStr));
  };

  clearOldMetrics = (metricsData: CachedMetricsData) => {
    const result: { [key: string]: CachedMetricData } = {};

    Object.keys(metricsData).forEach((key) => {
      if (metricsData[key] && Date.now() - metricsData[key]._metricDataCreated < MAX_METRICS_STORE_TIME) {
        result[key] = metricsData[key];
      }
    });

    return result;
  };

  clearOldTimers = (timers: Timers) => {
    const result: { [key: string]: number } = {};

    Object.keys(timers).forEach((key) => {
      if (Date.now() - timers[key] < MAX_METRICS_STORE_TIME) {
        result[key] = timers[key];
      }
    });

    return result;
  };

  serializeCustomFields = (fields: object, publicAddressKeys?: string[]) => {
    // Scrubbed before the cut, so a cut can't leave part of an address behind
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return scrubPersonalDataFields(fields, publicAddressKeys).reduce((acc: Record<string, any>, [key, value]) => {
      if (BANNED_CUSTOM_FIELDS.includes(key)) {
        return acc;
      }

      if (typeof value === "bigint") {
        value = value.toString();
      }

      const charLimit = key === "errorStack" ? 2000 : 500;
      if (typeof value === "string" && value.length > charLimit) {
        value = value.slice(0, charLimit);
      }

      acc[key] = value;

      return acc;
    }, {});
  };
}

export const metrics = Metrics.instance;

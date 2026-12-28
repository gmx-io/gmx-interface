import { formatAmount, numberToBigint, USD_DECIMALS } from "lib/numbers";

const MIN_GRAPH_POINTS = 2;
const PRICE_GRAPH_Y_AXIS_PADDING_FACTOR = 0.1;
const PRICE_GRAPH_Y_AXIS_FLAT_PADDING_FACTOR = 0.005;
const PRICE_GRAPH_Y_AXIS_TICK_COUNT = 5;
const PRICE_GRAPH_Y_AXIS_MAX_DECIMALS = 8;

export type MarketGraphYAxisDomain = [number, number];

export const MARKET_GRAPHS_TYPES = ["performance", "price", "feeApr"] as const;

export type MarketGraphType = (typeof MARKET_GRAPHS_TYPES)[number];

type GraphHistoryRequest<Data extends string> = Record<Data, unknown> & { isLoading: boolean; error?: unknown };

export function getMarketGraphRequestState({
  marketGraphType,
  isGlv,
  hasMarketTokensData,
  marketTokensError,
  isPriceInvalid,
  isPerformanceLoading,
  apyRequest,
  performanceRequest,
  priceRequest,
  aprRequest,
}: {
  marketGraphType: MarketGraphType;
  isGlv: boolean;
  hasMarketTokensData: boolean;
  marketTokensError: Error | undefined;
  isPriceInvalid: boolean | undefined;
  isPerformanceLoading: boolean;
  apyRequest: { glvApyInfoData: unknown; marketsTokensApyData?: unknown; error: unknown };
  performanceRequest: GraphHistoryRequest<"performanceSnapshots">;
  priceRequest: GraphHistoryRequest<"priceSnapshots">;
  aprRequest: GraphHistoryRequest<"aprSnapshots">;
}) {
  const isTokenLoading = !isGlv && !hasMarketTokensData && !marketTokensError;
  let hiddenState: "empty" | "error" | undefined;
  if (!isTokenLoading) {
    if (isPriceInvalid === undefined) hiddenState = "error";
    else if (isPriceInvalid) hiddenState = "empty";
  }
  const apyData = isGlv ? apyRequest.glvApyInfoData : apyRequest.marketsTokensApyData;
  const isApyLoading = apyData === undefined && apyRequest.error === undefined;
  const isValueLoading =
    !hiddenState &&
    (isTokenLoading ||
      (marketGraphType === "performance" && isPerformanceLoading) ||
      (marketGraphType === "feeApr" && isApyLoading));

  const request = { performance: performanceRequest, price: priceRequest, feeApr: aprRequest }[marketGraphType];
  return {
    chart: { hiddenState, isLoading: isTokenLoading || request.isLoading, hasError: Boolean(request.error) },
    isValueLoading,
  };
}

export function getMarketGraphState({
  hiddenState,
  isLoading,
  hasError,
  points,
}: {
  hiddenState: "empty" | "error" | undefined;
  isLoading: boolean;
  hasError: boolean;
  points: number;
}) {
  if (hiddenState) return hiddenState;
  if (isLoading) return "loading";
  if (points >= MIN_GRAPH_POINTS) return "ready";
  return hasError ? "error" : "empty";
}

export function getPriceGraphYAxisDomain(data: { value: number }[]): MarketGraphYAxisDomain | undefined {
  const values = data.map((item) => item.value).filter((value) => Number.isFinite(value) && value > 0);

  if (values.length === 0) {
    return undefined;
  }

  const minValue = Math.min(...values);
  const maxValue = Math.max(...values);

  if (minValue === maxValue) {
    const padding = Math.max(Math.abs(minValue) * PRICE_GRAPH_Y_AXIS_FLAT_PADDING_FACTOR, Number.EPSILON);

    return [getPositivePriceLowerBound(minValue - padding, minValue), maxValue + padding];
  }

  const padding = (maxValue - minValue) * PRICE_GRAPH_Y_AXIS_PADDING_FACTOR;

  return [getPositivePriceLowerBound(minValue - padding, minValue), maxValue + padding];
}

function getPositivePriceLowerBound(lowerBound: number, minValue: number) {
  if (lowerBound > 0) {
    return lowerBound;
  }

  return minValue * (1 - PRICE_GRAPH_Y_AXIS_FLAT_PADDING_FACTOR);
}

export function getPriceGraphYAxisTickDecimals(domain: MarketGraphYAxisDomain | undefined): number {
  if (!domain) {
    return 2;
  }

  const [minValue, maxValue] = domain;
  const bucketSize = Math.abs(maxValue - minValue);

  if (!Number.isFinite(bucketSize) || bucketSize === 0) {
    return 2;
  }

  const estimatedTickSize = bucketSize / (PRICE_GRAPH_Y_AXIS_TICK_COUNT - 1);
  const tickSizeDecimals = Math.ceil(-Math.log10(estimatedTickSize));
  const minPositiveValue = Math.min(...domain.filter((value) => value > 0));
  const minValueDecimals = Number.isFinite(minPositiveValue) ? Math.ceil(-Math.log10(minPositiveValue)) : 0;
  const decimals = Math.max(tickSizeDecimals, minValueDecimals, 0);

  return Math.min(decimals, PRICE_GRAPH_Y_AXIS_MAX_DECIMALS);
}

export function formatPriceGraphYAxisTick(value: number, domain: MarketGraphYAxisDomain | undefined): string {
  if (!Number.isFinite(value)) {
    return "";
  }

  const decimals = getPriceGraphYAxisTickDecimals(domain);

  return formatAmount(numberToBigint(value, USD_DECIMALS), USD_DECIMALS, decimals, true);
}

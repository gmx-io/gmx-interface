import { act, cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { SWRConfig } from "swr";
import { zeroHash } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import { getContract } from "config/contracts";
import { GLV_MARKETS, MARKETS } from "config/markets";
import { BTC_TOKEN, ETH_TOKEN, USDC_TOKEN } from "domain/testUtils/mockTokens";
import type { ErrorEvent } from "lib/metrics";
import { emitMetricEvent } from "lib/metrics/emitMetricEvent";
import { executeMulticall } from "lib/multicall/executeMulticall";
import { getTokenBySymbol } from "sdk/configs/tokens";

import type { TokensData } from "../../tokens/types";
import { useTokenRecentPricesRequest } from "../../tokens/useTokenRecentPricesData";
import { getMintableInfoGlv } from "../glv";
import type { GlvInfoData, MarketsInfoData } from "../types";
import { useGlvMarketsInfo } from "../useGlvMarkets";
import { useRpcMarketsInfoRequest } from "../useMarketsInfoRequest/useRpcMarketsInfoRequest";
import { useMarketTokensDataRequest } from "../useMarketTokensData";

vi.mock("lib/multicall/executeMulticall", () => ({ executeMulticall: vi.fn() }));
vi.mock("lib/metrics/emitMetricEvent", () => ({ emitMetricEvent: vi.fn() }));
vi.mock("context/TokensBalancesContext/TokensBalancesContextProvider", () => ({
  useTokensBalancesUpdates: () => ({ websocketTokenBalancesUpdates: {}, resetTokensBalancesUpdates: vi.fn() }),
  useUpdatedTokensBalances: (tokensData: unknown) => tokensData,
}));
vi.mock("domain/synthetics/tokens/useTokenRecentPricesData", () => ({
  useTokenRecentPricesRequest: vi.fn(() => ({})),
}));
vi.mock("domain/synthetics/tokens/useTokensDataRequest", async (importOriginal) => {
  const { ETH_TOKEN, USDC_TOKEN } = await import("domain/testUtils/mockTokens");
  const tokensData = { [ETH_TOKEN.address]: ETH_TOKEN, [USDC_TOKEN.address]: USDC_TOKEN };

  return { ...(await importOriginal<object>()), useTokensDataRequest: () => ({ tokensData }) };
});
vi.mock("domain/synthetics/markets/useMarketsInfoRequest/useFastMarketsInfoRequest", () => ({
  useFastMarketsInfoRequest: () => ({ fastMarketInfoData: undefined }),
}));

const ETH_GLV = "0x528A5bac7E746C9A509A1f4F6dF58A03d44279F9";
const BTC_GLV = "0xdF03EEd325b82bC1d4Db8b49c30ecc9E05104b96";
const ETH_USD_MARKET = "0x70d95587d40A2caf56bd97485aB3Eec10Bee6336";
const BTC_USD_MARKET = "0x47c031236e19d024b42f8AE6780E44A573170703";
const DOGE_USD_MARKET = "0x6853EA96FF216fAb11D2d930CE3C508556A4bdc4";
const UNLISTED_MARKET = "0x000000000000000000000000000000000000dEaD";
const WBTC_TOKEN = { ...BTC_TOKEN, ...getTokenBySymbol(ARBITRUM, "BTC", { isSynthetic: false }) };
const BTC_INDEX_TOKEN = { ...BTC_TOKEN, ...getTokenBySymbol(ARBITRUM, "BTC", { isSynthetic: true }) };

const noPricedTokens: TokensData = {};
const ethUsdcTokens: TokensData = { [ETH_TOKEN.address]: ETH_TOKEN, [USDC_TOKEN.address]: USDC_TOKEN };
const allTokens: TokensData = {
  ...ethUsdcTokens,
  [WBTC_TOKEN.address]: WBTC_TOKEN,
  [BTC_INDEX_TOKEN.address]: BTC_INDEX_TOKEN,
};

const DOGE_TOKEN = { ...getTokenBySymbol(ARBITRUM, "DOGE"), prices: USDC_TOKEN.prices };
const ethDogeUsdcTokens: TokensData = { ...ethUsdcTokens, [DOGE_TOKEN.address]: DOGE_TOKEN };
const allTokensWithDoge: TokensData = { ...allTokens, [DOGE_TOKEN.address]: DOGE_TOKEN };
const dogeMarketInfo = { [DOGE_USD_MARKET]: MARKETS[ARBITRUM][DOGE_USD_MARKET] } as unknown as MarketsInfoData;
const btcMarketInfo = { [BTC_USD_MARKET]: MARKETS[ARBITRUM][BTC_USD_MARKET] } as unknown as MarketsInfoData;

const USD = 10n ** 30n;
const UNAVAILABLE_VALUATION = { poolValueMin: undefined, poolValueMax: undefined, glvToken: { prices: undefined } };
const POOL_VALUE = 10n ** 36n;
const GLV_SUPPLY = 10n ** 24n;
const ACCOUNT = "0x1111111111111111111111111111111111111111";

type MockContractCall = { contractAddress: string; abiId: string; calls: Record<string, MockCall> };
type MockCall = { methodName: string; params: unknown[] };

function getReturnValues(callKey: string, contractKey: string, contract: MockContractCall) {
  switch (callKey) {
    case "list":
      return [ETH_GLV, BTC_GLV].map((glvToken) => {
        const { longTokenAddress, shortTokenAddress } = GLV_MARKETS[ARBITRUM][glvToken];

        return {
          glv: { glvToken, longToken: longTokenAddress, shortToken: shortTokenAddress },
          markets: glvToken === ETH_GLV ? [DOGE_USD_MARKET] : [BTC_USD_MARKET, ETH_USD_MARKET, UNLISTED_MARKET],
        };
      });
    case "glvTokenPriceMin":
    case "glvTokenPriceMax":
      return [10n ** 30n, POOL_VALUE, 10n ** 18n];
    case "marketTokenPriceMin":
    case "marketTokenPriceMax":
      return [10n ** 30n, { poolValue: POOL_VALUE, totalBorrowingFees: 0n }];
    case "marketInfo":
      return { nextFunding: {}, virtualInventory: {} };
    case "symbol":
      return ["GLV"];
    case "market": {
      const { methodName, params } = contract.calls.market;
      const isReaderCall =
        contract.contractAddress === getContract(ARBITRUM, "SyntheticsReader") &&
        contract.abiId === "SyntheticsReader" &&
        methodName === "getMarket" &&
        params[0] === getContract(ARBITRUM, "DataStore") &&
        params[1] === contractKey;

      return isReaderCall ? { indexToken: USDC_TOKEN.address } : {};
    }
    case "totalSupply":
      return [GLV_SUPPLY];
    default:
      return [/^virtual\w*Id$/.test(callKey) ? zeroHash : 0n];
  }
}

async function respond(_chainId: number, request: Record<string, MockContractCall>) {
  const data = Object.fromEntries(
    Object.entries(request).map(([contractKey, contract]) => [
      contractKey,
      Object.fromEntries(
        Object.keys(contract.calls).map((callKey) => [
          callKey,
          { returnValues: getReturnValues(callKey, contractKey, contract), success: true },
        ])
      ),
    ])
  );

  return { success: true, errors: {}, data };
}

type GlvPricesRequest = Record<string, { calls: Record<string, { params: unknown[][] }> }>;

function getEmptyRequestErrors() {
  return vi
    .mocked(emitMetricEvent)
    .mock.calls.filter(([{ data }]) =>
      (data as ErrorEvent["data"]).errorMessage?.includes("Multicall request is empty")
    );
}

async function flush() {
  await act(() => vi.advanceTimersByTimeAsync(100));
}

function holdRequestsWith(contractKey: string) {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));

  vi.mocked(executeMulticall).mockImplementation((async (chainId: number, request: Parameters<typeof respond>[1]) => {
    if (contractKey in request) {
      await held;
    }

    return respond(chainId, request);
  }) as unknown as typeof executeMulticall);

  return async () => {
    release();
    await flush();
  };
}

const swrConfig = { provider: () => new Map() };

function withSwr(node: ReactNode) {
  return <SWRConfig value={swrConfig}>{node}</SWRConfig>;
}

let glvResult: ReturnType<typeof useGlvMarketsInfo>;
function GlvHook({
  tokensData,
  marketsInfoData = {},
  account,
}: {
  tokensData: TokensData;
  marketsInfoData?: MarketsInfoData;
  account?: string;
}) {
  glvResult = useGlvMarketsInfo(true, {
    chainId: ARBITRUM,
    marketsInfoData,
    tokensData,
    account,
    srcChainId: undefined,
  });

  return null;
}

let marketTokensResult: ReturnType<typeof useMarketTokensDataRequest>;
function MarketTokensHook({ glvData }: { glvData: GlvInfoData | undefined }) {
  marketTokensResult = useMarketTokensDataRequest(ARBITRUM, undefined, { isDeposit: true, glvData });

  return null;
}

let rpcResult: ReturnType<typeof useRpcMarketsInfoRequest>;
function RpcMarketsHook({ tokensData }: { tokensData: TokensData }) {
  rpcResult = useRpcMarketsInfoRequest({ chainId: ARBITRUM, tokensData });

  return null;
}

describe("multicall requests that need token prices", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(executeMulticall).mockImplementation(respond as unknown as typeof executeMulticall);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.mocked(executeMulticall).mockReset();
    vi.mocked(emitMetricEvent).mockReset();
    vi.mocked(useTokenRecentPricesRequest).mockReset();
  });

  it("requests each GLV once its tokens are priced, without an empty request TRD-294", async () => {
    const { rerender } = render(withSwr(<GlvHook tokensData={noPricedTokens} />));
    await flush();

    expect(glvResult.glvs).toHaveLength(2);
    expect(glvResult.glvData).toBeUndefined();
    expect(getEmptyRequestErrors()).toEqual([]);

    rerender(withSwr(<GlvHook tokensData={ethDogeUsdcTokens} />));
    await flush();

    expect(Object.keys(glvResult.glvData!)).toEqual([ETH_GLV]);

    rerender(withSwr(<GlvHook tokensData={allTokensWithDoge} />));
    await flush();

    expect(Object.keys(glvResult.glvData!)).toEqual([ETH_GLV, BTC_GLV]);
    expect(glvResult.glvData![BTC_GLV].poolValueMax).toBe(POOL_VALUE);
    expect(getEmptyRequestErrors()).toEqual([]);
  });

  it("requests market values once market tokens are priced, without an empty request TRD-294", async () => {
    const { rerender } = render(withSwr(<RpcMarketsHook tokensData={noPricedTokens} />));
    await flush();

    expect(rpcResult.marketsConfigsData?.[ETH_USD_MARKET]).toBeDefined();
    expect(rpcResult.marketsValuesData).toBeUndefined();
    expect(getEmptyRequestErrors()).toEqual([]);

    rerender(withSwr(<RpcMarketsHook tokensData={ethUsdcTokens} />));
    await flush();

    expect(rpcResult.marketsValuesData?.[ETH_USD_MARKET]?.poolValueMax).toBe(POOL_VALUE);
    expect(rpcResult.marketsValuesData?.[BTC_USD_MARKET]).toBeUndefined();

    const releaseBtcValues = holdRequestsWith(`${BTC_USD_MARKET}-reader`);
    rerender(withSwr(<RpcMarketsHook tokensData={allTokens} />));
    await flush();

    expect(rpcResult.marketsValuesData?.[ETH_USD_MARKET]?.poolValueMax).toBe(POOL_VALUE);
    expect(rpcResult.marketsValuesData?.[BTC_USD_MARKET]).toBeUndefined();

    await releaseBtcValues();

    expect(rpcResult.marketsValuesData?.[BTC_USD_MARKET]?.poolValueMax).toBe(POOL_VALUE);
    expect(getEmptyRequestErrors()).toEqual([]);
  });

  it("keeps a loaded GLV while another one loads, unless its markets or the account changed TRD-294", async () => {
    const { rerender } = render(withSwr(<GlvHook tokensData={ethDogeUsdcTokens} marketsInfoData={dogeMarketInfo} />));
    await flush();

    expect(glvResult.glvData![ETH_GLV].markets.map(({ address }) => address)).toEqual([DOGE_USD_MARKET]);
    expect(getMintableInfoGlv(glvResult.glvData![ETH_GLV], {}).mintableUsd).toBe(0n);

    const releaseBtcGlv = holdRequestsWith(`${BTC_GLV}-prices`);
    rerender(withSwr(<GlvHook tokensData={allTokensWithDoge} marketsInfoData={dogeMarketInfo} />));
    await flush();

    expect(Object.keys(glvResult.glvData!)).toEqual([ETH_GLV]);

    await releaseBtcGlv();

    expect(Object.keys(glvResult.glvData!)).toEqual([ETH_GLV, BTC_GLV]);

    const releaseEthGlv = holdRequestsWith(`${ETH_GLV}-prices`);
    rerender(withSwr(<GlvHook tokensData={allTokensWithDoge} />));
    await flush();

    expect(() => Object.values(glvResult.glvData!).map((glv) => getMintableInfoGlv(glv, {}))).not.toThrow();
    expect(Object.keys(glvResult.glvData!)).toEqual([ETH_GLV, BTC_GLV]);
    expect(glvResult.glvData![ETH_GLV]).toMatchObject(UNAVAILABLE_VALUATION);

    await releaseEthGlv();

    expect(glvResult.glvData![ETH_GLV].markets).toEqual([]);

    holdRequestsWith(`${ETH_GLV}-prices`);
    rerender(withSwr(<GlvHook tokensData={allTokensWithDoge} account={ACCOUNT} />));
    await flush();

    expect(glvResult.glvData).toBeUndefined();
  });

  const tickerPrices = { [BTC_GLV]: { minPrice: 2n * USD, maxPrice: 3n * USD } };
  const { [BTC_INDEX_TOKEN.address]: _, ...tokensWithoutBtcIndex } = allTokens;
  // tokensData prices WETH at $2000, so the $1 ticker below must not be used
  const btcIndexPrices = { [BTC_INDEX_TOKEN.address]: BTC_INDEX_TOKEN.prices, [ETH_TOKEN.address]: USDC_TOKEN.prices };
  const allMarketsValue = {
    poolValueMin: 3n * POOL_VALUE,
    poolValueMax: (3n * POOL_VALUE * 101n) / 100n,
  };

  it.each([
    [
      "every market priced, no GLV ticker",
      allTokens,
      {},
      { ...allMarketsValue, glvToken: { prices: { minPrice: 3n * USD, maxPrice: (3n * USD * 101n) / 100n } } },
    ],
    [
      "every market priced, GLV ticker",
      allTokens,
      tickerPrices,
      { ...allMarketsValue, glvToken: { prices: tickerPrices[BTC_GLV] } },
    ],
    [
      "an index token priced only by the tickers",
      tokensWithoutBtcIndex,
      btcIndexPrices,
      { ...allMarketsValue, glvToken: { prices: { minPrice: 3n * USD, maxPrice: (3n * USD * 101n) / 100n } } },
    ],
  ])("values a GLV over all its on-chain markets when %s TRD-301", async (_, tokensData, pricesData, expected) => {
    vi.mocked(useTokenRecentPricesRequest).mockReturnValue({ pricesData, isPriceDataLoading: false });
    // each market adds $1m-$1.01m to a GLV with a supply of 1m
    vi.mocked(executeMulticall).mockImplementation((async (
      chainId: number,
      request: Record<string, MockContractCall>
    ) => {
      const response = await respond(chainId, request);
      const glvPrices = (request as unknown as GlvPricesRequest)[`${BTC_GLV}-prices`];

      if (glvPrices) {
        const valueMin = BigInt(glvPrices.calls.glvTokenPriceMin.params[1].length) * POOL_VALUE;
        const valueMax = (valueMin * 101n) / 100n;
        response.data[`${BTC_GLV}-prices`] = {
          glvTokenPriceMin: {
            returnValues: [(valueMin * 10n ** 18n) / GLV_SUPPLY, valueMin, GLV_SUPPLY],
            success: true,
          },
          glvTokenPriceMax: {
            returnValues: [(valueMax * 10n ** 18n) / GLV_SUPPLY, valueMax, GLV_SUPPLY],
            success: true,
          },
        };
      }

      return response;
    }) as unknown as typeof executeMulticall);

    render(withSwr(<GlvHook tokensData={tokensData} marketsInfoData={btcMarketInfo} />));
    await flush();

    const glvPricesRequest = vi
      .mocked(executeMulticall)
      .mock.calls.map(([, request]) => (request as GlvPricesRequest)[`${BTC_GLV}-prices`])
      .find(Boolean)!;
    const [, markets, indexTokenPrices] = glvPricesRequest.calls.glvTokenPriceMax.params;

    expect(markets).toEqual([BTC_USD_MARKET, ETH_USD_MARKET, UNLISTED_MARKET]);
    // contract prices per index token unit: BTC $60000 (8 decimals), WETH $2000 (18), and USDC $1 (6) read on chain
    expect(indexTokenPrices).toEqual([
      [6n * 10n ** 26n, 6n * 10n ** 26n],
      [2n * 10n ** 15n, 2n * 10n ** 15n],
      [10n ** 24n, 10n ** 24n],
    ]);
    expect(glvResult.glvData![BTC_GLV].markets.map(({ address }) => address)).toEqual([BTC_USD_MARKET]);
    expect(glvResult.glvData![BTC_GLV]).toMatchObject(expected);
  });

  function hasGlvRequest(glv: string, suffix: string) {
    return vi.mocked(executeMulticall).mock.calls.some(([, request]) => `${glv}-${suffix}` in request);
  }

  it.each([
    ["its index token has no price", tokensWithoutBtcIndex, false],
    ["the on-chain market read fails", allTokens, true],
  ])("values a GLV by its ticker price when %s TRD-301", async (_, tokensData, isMarketReadFailing) => {
    vi.mocked(useTokenRecentPricesRequest).mockReturnValue({ pricesData: tickerPrices, isPriceDataLoading: false });
    vi.mocked(executeMulticall).mockImplementation((async (chainId: number, request: Parameters<typeof respond>[1]) =>
      isMarketReadFailing && UNLISTED_MARKET in request
        ? { success: false, errors: { [UNLISTED_MARKET]: new Error("reverted") }, data: {} }
        : respond(chainId, request)) as unknown as typeof executeMulticall);

    // a market whose index token has no price is also missing from marketsInfoData
    render(withSwr(<GlvHook tokensData={tokensData} />));
    await flush();

    expect(hasGlvRequest(BTC_GLV, "prices")).toBe(false);
    expect(glvResult.glvData![BTC_GLV]).toMatchObject({
      poolValueMin: 2n * POOL_VALUE,
      poolValueMax: 3n * POOL_VALUE,
      glvToken: { prices: tickerPrices[BTC_GLV], totalSupply: GLV_SUPPLY },
    });
  });

  it("keeps valuing a GLV by its ticker price while a request for its recovered prices or markets loads TRD-301", async () => {
    const ethGlvTicker = { [ETH_GLV]: { minPrice: 2n * USD, maxPrice: 3n * USD } };
    vi.mocked(useTokenRecentPricesRequest).mockReturnValue({ pricesData: ethGlvTicker, isPriceDataLoading: false });

    const { rerender } = render(withSwr(<GlvHook tokensData={ethUsdcTokens} />));
    await flush();

    expect(glvResult.glvData![ETH_GLV]).toMatchObject({ poolValueMin: 2n * POOL_VALUE, poolValueMax: 3n * POOL_VALUE });

    const releasePrices = holdRequestsWith(`${ETH_GLV}-prices`);
    rerender(withSwr(<GlvHook tokensData={ethDogeUsdcTokens} />));
    await flush();

    expect(glvResult.glvData![ETH_GLV]).toMatchObject({ poolValueMin: 2n * POOL_VALUE, poolValueMax: 3n * POOL_VALUE });

    await releasePrices();

    expect(glvResult.glvData![ETH_GLV]).toMatchObject({
      poolValueMax: POOL_VALUE,
      glvToken: { prices: ethGlvTicker[ETH_GLV] },
    });

    const releaseMarkets = holdRequestsWith(`${ETH_GLV}-${DOGE_USD_MARKET}-info`);
    rerender(withSwr(<GlvHook tokensData={ethDogeUsdcTokens} marketsInfoData={dogeMarketInfo} />));
    await flush();

    expect(glvResult.glvData![ETH_GLV]).toMatchObject({ glvToken: { prices: ethGlvTicker[ETH_GLV] }, markets: [] });

    await releaseMarkets();

    expect(glvResult.glvData![ETH_GLV].markets.map(({ address }) => address)).toEqual([DOGE_USD_MARKET]);

    // the BTC GLV joins the request, so it isn't served from the cache
    holdRequestsWith(`${ETH_GLV}-info`);
    rerender(withSwr(<GlvHook tokensData={allTokensWithDoge} />));
    await flush();

    expect(glvResult.glvData![ETH_GLV]).toMatchObject({ glvToken: { prices: ethGlvTicker[ETH_GLV] }, markets: [] });
  });

  it("keeps a GLV with an unpriced market and no ticker price, with its valuation unavailable TRD-301", async () => {
    vi.mocked(useTokenRecentPricesRequest).mockReturnValue({ pricesData: {}, isPriceDataLoading: false });
    const { [BTC_INDEX_TOKEN.address]: _btc, ...tokensWithDogeWithoutBtcIndex } = allTokensWithDoge;

    const releaseMarketRead = holdRequestsWith(UNLISTED_MARKET);
    // a market whose index token has no price is also missing from marketsInfoData
    const { rerender } = render(withSwr(<GlvHook tokensData={tokensWithDogeWithoutBtcIndex} />));
    await flush();

    expect(hasGlvRequest(ETH_GLV, "tokenData")).toBe(false);
    expect(glvResult.isLoading).toBe(true);

    // GM token data doesn't wait for GLV data
    render(withSwr(<MarketTokensHook glvData={glvResult.glvData} />));
    await flush();

    expect(glvResult.glvData).toBeUndefined();
    expect(marketTokensResult.marketTokensData?.[ETH_USD_MARKET]).toBeDefined();

    await releaseMarketRead();

    expect(hasGlvRequest(BTC_GLV, "prices")).toBe(false);
    expect(Object.keys(glvResult.glvData!)).toEqual([ETH_GLV, BTC_GLV]);
    expect(glvResult.glvData![BTC_GLV]).toMatchObject({
      ...UNAVAILABLE_VALUATION,
      glvToken: { totalSupply: GLV_SUPPLY },
    });
    expect(getMintableInfoGlv(glvResult.glvData![BTC_GLV], {}).mintableAmount).toBeUndefined();

    render(withSwr(<MarketTokensHook glvData={glvResult.glvData} />));
    await flush();

    expect(marketTokensResult.marketTokensData?.[BTC_GLV]).toBeUndefined();
    expect(marketTokensResult.marketTokensData?.[ETH_GLV]).toBeDefined();
    expect(marketTokensResult.progressiveMarketTokensData?.[BTC_GLV]).toMatchObject({ totalSupply: GLV_SUPPLY });

    rerender(withSwr(<GlvHook tokensData={tokensWithoutBtcIndex} />));
    await flush();

    expect(glvResult.glvData![ETH_GLV]).toMatchObject(UNAVAILABLE_VALUATION);
    expect(glvResult.isLoading).toBe(false);
  });
});

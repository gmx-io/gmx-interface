import { act, cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { SWRConfig } from "swr";
import { zeroHash } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import { GLV_MARKETS, MARKETS } from "config/markets";
import { BTC_TOKEN, ETH_TOKEN, USDC_TOKEN } from "domain/testUtils/mockTokens";
import type { ErrorEvent } from "lib/metrics";
import { emitMetricEvent } from "lib/metrics/emitMetricEvent";
import { executeMulticall } from "lib/multicall/executeMulticall";
import { getTokenBySymbol } from "sdk/configs/tokens";

import type { TokensData } from "../../tokens/types";
import { getMintableInfoGlv } from "../glv";
import type { MarketsInfoData } from "../types";
import { useGlvMarketsInfo } from "../useGlvMarkets";
import { useRpcMarketsInfoRequest } from "../useMarketsInfoRequest/useRpcMarketsInfoRequest";

vi.mock("lib/multicall/executeMulticall", () => ({ executeMulticall: vi.fn() }));
vi.mock("lib/metrics/emitMetricEvent", () => ({ emitMetricEvent: vi.fn() }));
vi.mock("context/TokensBalancesContext/TokensBalancesContextProvider", () => ({
  useTokensBalancesUpdates: () => ({ websocketTokenBalancesUpdates: {}, resetTokensBalancesUpdates: vi.fn() }),
}));
vi.mock("domain/synthetics/tokens/useTokenRecentPricesData", () => ({ useTokenRecentPricesRequest: () => ({}) }));
vi.mock("domain/synthetics/markets/useMarketsInfoRequest/useFastMarketsInfoRequest", () => ({
  useFastMarketsInfoRequest: () => ({ fastMarketInfoData: undefined }),
}));

const ETH_GLV = "0x528A5bac7E746C9A509A1f4F6dF58A03d44279F9";
const BTC_GLV = "0xdF03EEd325b82bC1d4Db8b49c30ecc9E05104b96";
const ETH_USD_MARKET = "0x70d95587d40A2caf56bd97485aB3Eec10Bee6336";
const BTC_USD_MARKET = "0x47c031236e19d024b42f8AE6780E44A573170703";
const DOGE_USD_MARKET = "0x6853EA96FF216fAb11D2d930CE3C508556A4bdc4";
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

const POOL_VALUE = 10n ** 36n;
const ACCOUNT = "0x1111111111111111111111111111111111111111";

function getReturnValues(callKey: string) {
  switch (callKey) {
    case "list":
      return [ETH_GLV, BTC_GLV].map((glvToken) => {
        const { longTokenAddress, shortTokenAddress } = GLV_MARKETS[ARBITRUM][glvToken];

        return {
          glv: { glvToken, longToken: longTokenAddress, shortToken: shortTokenAddress },
          markets: glvToken === ETH_GLV ? [DOGE_USD_MARKET] : [],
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
    default:
      return [/^virtual\w*Id$/.test(callKey) ? zeroHash : 0n];
  }
}

async function respond(_chainId: number, request: Record<string, { calls: Record<string, unknown> }>) {
  const data = Object.fromEntries(
    Object.entries(request).map(([contractKey, { calls }]) => [
      contractKey,
      Object.fromEntries(Object.keys(calls).map((callKey) => [callKey, { returnValues: getReturnValues(callKey) }])),
    ])
  );

  return { success: true, errors: {}, data };
}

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
  });

  it("requests each GLV once its tokens are priced, without an empty request TRD-294", async () => {
    const { rerender } = render(withSwr(<GlvHook tokensData={noPricedTokens} />));
    await flush();

    expect(glvResult.glvs).toHaveLength(2);
    expect(glvResult.glvData).toBeUndefined();
    expect(getEmptyRequestErrors()).toEqual([]);

    rerender(withSwr(<GlvHook tokensData={ethUsdcTokens} />));
    await flush();

    expect(Object.keys(glvResult.glvData!)).toEqual([ETH_GLV]);

    rerender(withSwr(<GlvHook tokensData={allTokens} />));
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
    rerender(withSwr(<GlvHook tokensData={allTokens} />));
    await flush();

    expect(() => Object.values(glvResult.glvData!).map((glv) => getMintableInfoGlv(glv, {}))).not.toThrow();
    expect(Object.keys(glvResult.glvData!)).toEqual([BTC_GLV]);

    await releaseEthGlv();

    expect(glvResult.glvData![ETH_GLV].markets).toEqual([]);

    holdRequestsWith(`${ETH_GLV}-prices`);
    rerender(withSwr(<GlvHook tokensData={allTokens} account={ACCOUNT} />));
    await flush();

    expect(glvResult.glvData).toBeUndefined();
  });
});

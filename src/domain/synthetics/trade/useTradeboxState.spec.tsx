import { act, cleanup, render } from "@testing-library/react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, useHistory, useParams } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getLeverageKey, getSyntheticsTradeOptionsKey } from "config/localStorage";
import { selectAvailableSwapChartTokens } from "context/SyntheticsStateContext/selectors/chartSelectors";
import {
  selectTradeboxSelectedOrderKey,
  selectTradeboxSwapTokens,
} from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import { selectTradeboxTradeTypeError } from "context/SyntheticsStateContext/selectors/tradeboxSelectors/selectTradeboxTradeErrors";
import { makeSelectMaxLiquidityPath } from "context/SyntheticsStateContext/selectors/tradeSelectors";
import type { SyntheticsState } from "context/SyntheticsStateContext/SyntheticsStateContextProvider";
import { getOrderTradeboxKey, type OrderInfo } from "domain/synthetics/orders";
import { createMockMarketInfo, createMockMarketsData, MOCK_MARKET_ADDRESS } from "domain/testUtils/mockMarketInfo";
import { createMockSyntheticsState, MOCK_ACCOUNT } from "domain/testUtils/mockSyntheticsState";
import {
  BTC_ADDRESS,
  BTC_TOKEN,
  ETH_ADDRESS,
  ETH_TOKEN,
  NATIVE_ETH_ADDRESS,
  NATIVE_ETH_TOKEN,
  USDC_ADDRESS,
  USDC_TOKEN,
} from "domain/testUtils/mockTokens";
import { ARBITRUM, type NetworkId, SOLANA_NETWORK_ID } from "sdk/configs/chains";
import { OrderType } from "sdk/utils/orders/types";
import { TradeMode, TradeType } from "sdk/utils/trade/types";

import {
  INITIAL_SYNTHETICS_TRADE_OPTIONS_STATE,
  readStoredTradeOptions,
  writeStoredTradeOptions,
} from "./tradeboxStorage";
import { useTradeboxState } from "./useTradeboxState";

const settingsState = {
  savedAllowedSlippage: 30,
  savedTwapNumberOfParts: 5,
  expressOrdersEnabled: false,
};

vi.mock("context/SettingsContext/SettingsContextProvider", () => ({
  useSettings: () => settingsState,
}));

vi.mock("domain/synthetics/tokens/useTokenAllowanceData", () => ({
  useTokensAllowanceData: () => ({ tokensAllowanceData: undefined, isLoaded: false }),
}));

vi.mock("domain/multichain/useEmptyGmxAccounts", () => ({
  useEmptyGmxAccounts: () => ({ emptyGmxAccounts: undefined }),
}));

// real WBTC-USDC Arbitrum market
const BTC_MARKET_ADDRESS = "0x47c031236e19d024b42f8AE6780E44A573170703";

const MARKETS_INFO_DATA = {
  [MOCK_MARKET_ADDRESS]: createMockMarketInfo(),
  [BTC_MARKET_ADDRESS]: createMockMarketInfo(BTC_TOKEN, {
    marketTokenAddress: BTC_MARKET_ADDRESS,
    indexTokenAddress: BTC_ADDRESS,
    longTokenAddress: BTC_ADDRESS,
    longToken: BTC_TOKEN,
    name: "BTC/USD [BTC-USDC]",
  }),
};
const MARKETS_DATA = createMockMarketsData(Object.values(MARKETS_INFO_DATA));
const TOKENS_DATA = { [USDC_ADDRESS]: USDC_TOKEN, [ETH_ADDRESS]: ETH_TOKEN, [BTC_ADDRESS]: BTC_TOKEN };

function seedNetwork(networkId: NetworkId, p: { tradeType: TradeType; indexTokenAddress: string; market: string }) {
  writeStoredTradeOptions(networkId, {
    ...INITIAL_SYNTHETICS_TRADE_OPTIONS_STATE,
    tradeType: p.tradeType,
    tokens: { indexTokenAddress: p.indexTokenAddress, fromTokenAddress: USDC_ADDRESS },
    markets: { [p.indexTokenAddress]: { long: p.market, short: p.market } },
  });
}

let tradebox: ReturnType<typeof useTradeboxState>;

type TradeData = Pick<Parameters<typeof useTradeboxState>[2], "marketsInfoData" | "tokensData">;

const LOADED_DATA: TradeData = { marketsInfoData: MARKETS_INFO_DATA, tokensData: TOKENS_DATA };

// Solana is selected while globals.chainId stays Arbitrum, so both slots see the same markets
function Harness({ networkId, data = LOADED_DATA }: { networkId: NetworkId; data?: TradeData }) {
  tradebox = useTradeboxState(ARBITRUM, true, {
    networkId,
    marketsData: MARKETS_DATA,
    ...data,
    srcChainId: undefined,
  });

  return null;
}

function renderTradebox(networkId: NetworkId) {
  return render(
    <MemoryRouter>
      <Harness networkId={networkId} />
    </MemoryRouter>
  );
}

function readLeverage(networkId: NetworkId) {
  return JSON.parse(localStorage.getItem(JSON.stringify(getLeverageKey(networkId)))!);
}

describe("useTradeboxState network isolation", () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
    settingsState.savedAllowedSlippage = 30;
  });

  it("resets Max on manual entry of the same value or a change of pay token TRD-319", () => {
    seedNetwork(ARBITRUM, { tradeType: TradeType.Long, indexTokenAddress: ETH_ADDRESS, market: MOCK_MARKET_ADDRESS });
    renderTradebox(ARBITRUM);
    act(() => tradebox.setFromTokenInputValue("100", "max"));
    expect(tradebox.maxPayTokenAddress).toBe(USDC_ADDRESS);
    act(() => tradebox.setFromTokenInputValue("100"));
    expect(tradebox.maxPayTokenAddress).toBeUndefined();
    act(() => tradebox.setFromTokenInputValue("100", "max"));
    act(() => tradebox.setFromTokenAddress(ETH_ADDRESS));
    expect(tradebox.maxPayTokenAddress).toBeUndefined();
  });

  it("selects the swap output as collateral and highlights the active increase order TRD-293", () => {
    const order = {
      account: MOCK_ACCOUNT,
      orderType: OrderType.MarketIncrease,
      isSwap: false,
      isTwap: false,
      isLong: true,
      marketAddress: MOCK_MARKET_ADDRESS,
      indexToken: ETH_TOKEN,
      initialCollateralTokenAddress: USDC_ADDRESS,
      initialCollateralToken: USDC_TOKEN,
      swapPath: [MOCK_MARKET_ADDRESS],
      targetCollateralToken: ETH_TOKEN,
    } as OrderInfo;

    renderTradebox(ARBITRUM);
    act(() => tradebox.setActiveOrder(order));

    expect(tradebox.collateralAddress).toBe(ETH_ADDRESS);
    const state = { ...createMockSyntheticsState({ account: MOCK_ACCOUNT }), tradebox };
    expect(getOrderTradeboxKey(order)).toBe(selectTradeboxSelectedOrderKey(state));
  });

  it("initializes collateral for fresh and restored position forms FESOL-15", () => {
    for (const tradeType of [undefined, TradeType.Long, TradeType.Short]) {
      if (tradeType !== undefined) {
        seedNetwork(ARBITRUM, { tradeType, indexTokenAddress: BTC_ADDRESS, market: BTC_MARKET_ADDRESS });
      }

      const view = renderTradebox(ARBITRUM);
      const marketAddress = tradeType === undefined ? MOCK_MARKET_ADDRESS : BTC_MARKET_ADDRESS;
      const side = tradeType === TradeType.Short ? "short" : "long";
      expect(tradebox.collateralAddress).toBe(USDC_ADDRESS);
      expect(readStoredTradeOptions(ARBITRUM)?.collaterals?.[marketAddress]?.[side]).toBe(USDC_ADDRESS);
      view.unmount();
      localStorage.clear();
    }
  });

  it("preserves the selected WSOL payment and amount when its swap market temporarily disappears", async () => {
    // Load the protocol registry only for this Solana case, not for EVM state initialization.
    const [{ GMSOL_MARKETS }, { GMSOL_NATIVE_TOKEN }, { buildGmsolTokensData }] = await Promise.all([
      import("config/gmsol/markets"),
      import("config/gmsol/tokens"),
      import("domain/gmsol/tokens/buildGmsolTokensData"),
    ]);
    const { address: native, wrappedAddress: wrapped } = GMSOL_NATIVE_TOKEN;
    const market = GMSOL_MARKETS.find((m) => m.longTokenAddress === wrapped && m.shortTokenAddress !== wrapped)!;
    const prices = { minPrice: 100n * 10n ** 30n, maxPrice: 100n * 10n ** 30n };
    const tokensData = buildGmsolTokensData({
      [native]: prices,
      [wrapped]: prices,
      [market.indexTokenAddress]: prices,
      [market.shortTokenAddress]: prices,
    });
    const marketInfo = createMockMarketInfo(tokensData[market.indexTokenAddress], {
      ...market,
      tradeMath: "gmsol",
      longToken: tokensData[wrapped],
      shortToken: tokensData[market.shortTokenAddress],
    });
    const collateralOnlyMarket = createMockMarketInfo(marketInfo.indexToken, {
      ...marketInfo,
      marketTokenAddress: "collateral-only-market",
      longTokenAddress: market.shortTokenAddress,
      longToken: tokensData[market.shortTokenAddress],
    });
    const marketsWithoutRoute = { [collateralOnlyMarket.marketTokenAddress]: collateralOnlyMarket };
    const data = {
      networkId: SOLANA_NETWORK_ID,
      marketsInfoData: { ...marketsWithoutRoute, [market.marketTokenAddress]: marketInfo },
      marketsData: createMockMarketsData([collateralOnlyMarket, marketInfo]),
      tokensData,
      srcChainId: undefined,
    } satisfies Parameters<typeof useTradeboxState>[2];
    function NoSwapForm({ marketsInfoData = data.marketsInfoData }: { marketsInfoData?: typeof data.marketsInfoData }) {
      tradebox = useTradeboxState(ARBITRUM, true, { ...data, marketsInfoData });
      return null;
    }
    writeStoredTradeOptions(SOLANA_NETWORK_ID, {
      ...INITIAL_SYNTHETICS_TRADE_OPTIONS_STATE,
      tradeType: TradeType.Long,
      tokens: { fromTokenAddress: market.shortTokenAddress, indexTokenAddress: market.indexTokenAddress },
      markets: {
        [market.indexTokenAddress]: {
          long: collateralOnlyMarket.marketTokenAddress,
          short: collateralOnlyMarket.marketTokenAddress,
        },
      },
      collaterals: { [collateralOnlyMarket.marketTokenAddress]: { long: market.shortTokenAddress } },
    });
    const view = render(
      <MemoryRouter>
        <NoSwapForm />
      </MemoryRouter>
    );
    act(() => {
      tradebox.setFromTokenAddress(wrapped);
      tradebox.setFromTokenInputValue("0.12");
    });
    await act(async () => {
      view.rerender(
        <MemoryRouter>
          <NoSwapForm marketsInfoData={marketsWithoutRoute} />
        </MemoryRouter>
      );
    });
    expect([tradebox.fromTokenAddress, tradebox.fromTokenInputValue]).toEqual([wrapped, "0.12"]);

    await act(async () => {
      view.rerender(
        <MemoryRouter>
          <NoSwapForm />
        </MemoryRouter>
      );
    });
    act(() => tradebox.setTradeMode(TradeMode.Limit));
    expect([tradebox.fromTokenAddress, tradebox.fromTokenInputValue]).toEqual([wrapped, "0.12"]);
  });

  it("keeps pair and amount across ready -> refresh -> ready without offering route-less tokens in Swap or chart pickers TRD-110", async () => {
    const [
      { GMSOL_MARKETS },
      { getGmsolNativeToken, getGmsolTokenBySymbol },
      { buildGmsolTokensData },
      { buildGmsolSwapRouting },
      { getGmsolOracleSymbol },
    ] = await Promise.all([
      import("config/gmsol/markets"),
      import("config/gmsol/tokenLookup"),
      import("domain/gmsol/tokens/buildGmsolTokensData"),
      import("domain/gmsol/swapRouting"),
      import("domain/gmsol/gmsolOracleUtils"),
    ]);

    const sol = getGmsolNativeToken();
    const wsol = getGmsolTokenBySymbol("WSOL")!;
    const usdc = getGmsolTokenBySymbol("USDC")!;
    const wbtc = getGmsolTokenBySymbol("WBTC")!;
    const usdt = getGmsolTokenBySymbol("USDT")!;

    const solUsdcMarket = GMSOL_MARKETS.find(
      (m) => m.longTokenAddress === wsol.address && m.shortTokenAddress === usdc.address
    )!;
    const wbtcUsdcMarket = GMSOL_MARKETS.find(
      (m) => m.longTokenAddress === wbtc.address && m.shortTokenAddress === usdc.address
    )!;

    const unitPrice = { minPrice: 1n * 10n ** 30n, maxPrice: 1n * 10n ** 30n };
    const solPrice = { minPrice: 100n * 10n ** 30n, maxPrice: 100n * 10n ** 30n };
    const btcPrice = { minPrice: 50_000n * 10n ** 30n, maxPrice: 50_000n * 10n ** 30n };
    const rawTokensData = buildGmsolTokensData({
      [sol.address]: solPrice,
      [wsol.address]: solPrice,
      [solUsdcMarket.indexTokenAddress]: solPrice,
      [usdc.address]: unitPrice,
      [wbtc.address]: btcPrice,
      [wbtcUsdcMarket.indexTokenAddress]: btcPrice,
      [usdt.address]: unitPrice,
    });
    const tokensData = {
      ...rawTokensData,
      [usdc.address]: { ...rawTokensData[usdc.address], balance: 1_000_000_000n, walletBalance: 1_000_000_000n },
      [usdt.address]: { ...rawTokensData[usdt.address], balance: 1_000_000_000n, walletBalance: 1_000_000_000n },
      [wsol.address]: { ...rawTokensData[wsol.address], balance: 5_000_000_000n, walletBalance: 5_000_000_000n },
    };

    const solUsdcInfo = createMockMarketInfo(tokensData[solUsdcMarket.indexTokenAddress], {
      ...solUsdcMarket,
      tradeMath: "gmsol",
      longToken: tokensData[wsol.address],
      shortToken: tokensData[usdc.address],
      longPoolAmount: 1_000_000_000_000n, // 1,000 WSOL (9 decimals)
      shortPoolAmount: 100_000_000_000n, // 100,000 USDC (6 decimals)
    });
    // Low-liquidity routed pool ($100 pool vs $150 swap):
    // still part of the routing graph, unlike a single-token pool.
    const lowLiquidityWbtcUsdcInfo = createMockMarketInfo(tokensData[wbtcUsdcMarket.indexTokenAddress], {
      ...wbtcUsdcMarket,
      tradeMath: "gmsol",
      longToken: tokensData[wbtc.address],
      shortToken: tokensData[usdc.address],
      longPoolAmount: 200_000n, // 0.002 WBTC ($100 at $50k)
      shortPoolAmount: 100_000_000n, // 100 USDC ($100)
      poolValueMax: 200n * 10n ** 30n,
      poolValueMin: 200n * 10n ** 30n,
    });
    // Single-token USDT-USDT pool has only a self-edge and no route to other tokens.
    const singleTokenUsdtInfo = createMockMarketInfo(tokensData[usdt.address], {
      marketTokenAddress: "usdt-single-pool",
      indexTokenAddress: usdt.address,
      longTokenAddress: usdt.address,
      shortTokenAddress: usdt.address,
      tradeMath: "gmsol",
      longToken: tokensData[usdt.address],
      shortToken: tokensData[usdt.address],
      longPoolAmount: 100_000_000_000n,
      shortPoolAmount: 100_000_000_000n,
    });

    const readyMarketsInfoData = {
      [solUsdcInfo.marketTokenAddress]: solUsdcInfo,
      [lowLiquidityWbtcUsdcInfo.marketTokenAddress]: lowLiquidityWbtcUsdcInfo,
      [singleTokenUsdtInfo.marketTokenAddress]: singleTokenUsdtInfo,
    };
    const readyMarketsData = createMockMarketsData(Object.values(readyMarketsInfoData));
    const readyRouting = buildGmsolSwapRouting(readyMarketsInfoData);
    const refreshRouting = buildGmsolSwapRouting(undefined);

    function SwapRefreshHarness({ isRefreshing }: { isRefreshing: boolean }) {
      tradebox = useTradeboxState(ARBITRUM, true, {
        networkId: SOLANA_NETWORK_ID,
        marketsInfoData: isRefreshing ? undefined : readyMarketsInfoData,
        marketsData: isRefreshing ? undefined : readyMarketsData,
        tokensData,
        srcChainId: undefined,
        swapRouting: isRefreshing ? refreshRouting : readyRouting,
      });
      return null;
    }

    function buildSelectorState(p: {
      marketsInfoData: typeof readyMarketsInfoData | undefined;
      swapRouting: typeof readyRouting;
      tradeboxOverride?: Partial<typeof tradebox>;
    }): SyntheticsState {
      const base = createMockSyntheticsState({ account: MOCK_ACCOUNT });
      return {
        ...base,
        globals: {
          ...base.globals,
          tokensDataResult: { ...base.globals.tokensDataResult, tokensData },
          marketsInfo: { marketsInfoData: p.marketsInfoData, isLoading: !p.marketsInfoData },
          swapRouting: p.swapRouting,
          chartDataProvider: { getChartSymbol: getGmsolOracleSymbol } as SyntheticsState["globals"]["chartDataProvider"],
        },
        tradebox: {
          ...tradebox,
          ...p.tradeboxOverride,
        },
      };
    }

    writeStoredTradeOptions(SOLANA_NETWORK_ID, {
      ...INITIAL_SYNTHETICS_TRADE_OPTIONS_STATE,
      tradeType: TradeType.Swap,
      tokens: { fromTokenAddress: usdc.address, swapToTokenAddress: wbtc.address },
    });

    const view = render(
      <MemoryRouter>
        <SwapRefreshHarness isRefreshing={false} />
      </MemoryRouter>
    );

    act(() => {
      tradebox.setFocusedInput("from");
      tradebox.setFromTokenAddress(usdc.address);
      tradebox.setToTokenAddress(wbtc.address);
      tradebox.setFromTokenInputValue("150");
    });

    expect([tradebox.fromTokenAddress, tradebox.toTokenAddress, tradebox.fromTokenInputValue]).toEqual([
      usdc.address,
      wbtc.address,
      "150",
    ]);

    // 1. Ready: Swap and chart pickers include routable (even low-liquidity) tokens + SOL/WSOL, excluding route-less USDT.
    const readyState = buildSelectorState({ marketsInfoData: readyMarketsInfoData, swapRouting: readyRouting });
    expect(selectTradeboxSwapTokens(readyState).map((t) => t.symbol)).toEqual(
      expect.arrayContaining(["SOL", "WSOL", "USDC", "WBTC"])
    );
    expect(selectTradeboxSwapTokens(readyState).map((t) => t.symbol)).not.toContain("USDT");
    expect(selectAvailableSwapChartTokens(readyState).map((t) => t.symbol)).toEqual(
      expect.arrayContaining(["SOL", "WSOL", "USDC", "WBTC"])
    );
    expect(selectAvailableSwapChartTokens(readyState).map((t) => t.symbol)).not.toContain("USDT");

    // Low liquidity on a routed pair (USDC -> WBTC) is distinct from a missing route (USDT -> USDC).
    const lowLiquidityPath = makeSelectMaxLiquidityPath(usdc.address, wbtc.address)(readyState);
    expect(lowLiquidityPath.maxLiquidityPath).toEqual([lowLiquidityWbtcUsdcInfo.marketTokenAddress]);
    expect(lowLiquidityPath.maxLiquidity).toBeGreaterThan(0n);

    const lowLiquidityMarketState = buildSelectorState({
      marketsInfoData: readyMarketsInfoData,
      swapRouting: readyRouting,
      tradeboxOverride: { focusedInput: "to", toTokenInputValue: "0.003" }, // $150 > $100 pool liquidity
    });
    expect(selectTradeboxTradeTypeError(lowLiquidityMarketState).buttonErrorMessage).toBe(
      "Insufficient GMX pool liquidity"
    );

    const lowLiquidityLimitState = buildSelectorState({
      marketsInfoData: readyMarketsInfoData,
      swapRouting: readyRouting,
      tradeboxOverride: { tradeMode: TradeMode.Limit, triggerRatioInputValue: "50000" },
    });
    expect(selectTradeboxTradeTypeError(lowLiquidityLimitState).buttonErrorMessage).not.toBe("No swap path found");

    const missingRouteLimitState = buildSelectorState({
      marketsInfoData: readyMarketsInfoData,
      swapRouting: readyRouting,
      tradeboxOverride: {
        tradeMode: TradeMode.Limit,
        fromTokenAddress: usdt.address,
        toTokenAddress: usdc.address,
        triggerRatioInputValue: "1",
      },
    });
    expect(makeSelectMaxLiquidityPath(usdt.address, usdc.address)(missingRouteLimitState).maxLiquidityPath).toBeUndefined();
    expect(selectTradeboxTradeTypeError(missingRouteLimitState).buttonErrorMessage).toBe("No swap path found");

    // 2. Refresh (empty routing graph): keep existing pair and amount, and never offer route-less tokens in either picker.
    await act(async () => {
      view.rerender(
        <MemoryRouter>
          <SwapRefreshHarness isRefreshing={true} />
        </MemoryRouter>
      );
    });

    expect([tradebox.fromTokenAddress, tradebox.toTokenAddress, tradebox.fromTokenInputValue]).toEqual([
      usdc.address,
      wbtc.address,
      "150",
    ]);

    const refreshState = buildSelectorState({ marketsInfoData: undefined, swapRouting: refreshRouting });
    const refreshSwapSymbols = selectTradeboxSwapTokens(refreshState).map((t) => t.symbol);
    const refreshChartSymbols = selectAvailableSwapChartTokens(refreshState).map((t) => t.symbol);
    expect(refreshSwapSymbols).toContain("SOL");
    expect(refreshSwapSymbols).not.toContain("USDT");
    expect(refreshChartSymbols).toContain("SOL");
    expect(refreshChartSymbols).not.toContain("USDT");

    // 3. Ready again: pair and amount remain intact, and routable tokens return without route-less USDT.
    await act(async () => {
      view.rerender(
        <MemoryRouter>
          <SwapRefreshHarness isRefreshing={false} />
        </MemoryRouter>
      );
    });

    expect([tradebox.fromTokenAddress, tradebox.toTokenAddress, tradebox.fromTokenInputValue]).toEqual([
      usdc.address,
      wbtc.address,
      "150",
    ]);

    const recoveredState = buildSelectorState({ marketsInfoData: readyMarketsInfoData, swapRouting: readyRouting });
    expect(selectTradeboxSwapTokens(recoveredState).map((t) => t.symbol)).toEqual(
      expect.arrayContaining(["SOL", "WSOL", "USDC", "WBTC"])
    );
    expect(selectTradeboxSwapTokens(recoveredState).map((t) => t.symbol)).not.toContain("USDT");
    expect(selectAvailableSwapChartTokens(recoveredState).map((t) => t.symbol)).toEqual(
      expect.arrayContaining(["SOL", "WSOL", "USDC", "WBTC"])
    );
    expect(selectAvailableSwapChartTokens(recoveredState).map((t) => t.symbol)).not.toContain("USDT");

    // 4. SOL/WSOL wrap/unwrap pair and amount also stay intact across refresh.
    act(() => {
      tradebox.setFromTokenAddress(wsol.address);
      tradebox.setToTokenAddress(sol.address);
      tradebox.setFromTokenInputValue("1.5");
    });
    await act(async () => {
      view.rerender(
        <MemoryRouter>
          <SwapRefreshHarness isRefreshing={true} />
        </MemoryRouter>
      );
    });
    expect([tradebox.fromTokenAddress, tradebox.toTokenAddress, tradebox.fromTokenInputValue]).toEqual([
      wsol.address,
      sol.address,
      "1.5",
    ]);
    await act(async () => {
      view.rerender(
        <MemoryRouter>
          <SwapRefreshHarness isRefreshing={false} />
        </MemoryRouter>
      );
    });
    expect([tradebox.fromTokenAddress, tradebox.toTokenAddress, tradebox.fromTokenInputValue]).toEqual([
      wsol.address,
      sol.address,
      "1.5",
    ]);
  });

  it.each([ARBITRUM, SOLANA_NETWORK_ID] as const)(
    "restores Swap on every network and drops TWAP where it is unsupported TRD-110 (%s)",
    (networkId) => {
      seedNetwork(networkId, {
        tradeType: TradeType.Swap,
        indexTokenAddress: ETH_ADDRESS,
        market: MOCK_MARKET_ADDRESS,
      });
      const key = JSON.stringify(getSyntheticsTradeOptionsKey(networkId));
      const saved = JSON.parse(localStorage.getItem(key)!);
      saved.tokens.swapToTokenAddress = BTC_ADDRESS;
      saved.tradeMode = TradeMode.Twap;
      localStorage.setItem(key, JSON.stringify(saved));

      renderTradebox(networkId);
      expect(tradebox.tradeType).toBe(TradeType.Swap);
      expect(tradebox.toTokenAddress).toBe(BTC_ADDRESS);
      expect(tradebox.tradeMode).toBe(networkId === SOLANA_NETWORK_ID ? TradeMode.Market : TradeMode.Twap);
      expect(tradebox.availableTradeModes.flat().includes(TradeMode.Twap)).toBe(networkId !== SOLANA_NETWORK_ID);
    }
  );

  const swapTokensData = { ...TOKENS_DATA, [NATIVE_ETH_ADDRESS]: NATIVE_ETH_TOKEN };
  const swapData = { marketsInfoData: MARKETS_INFO_DATA, tokensData: swapTokensData };

  it.each([
    { networkId: ARBITRUM, order: "tokens and markets together", steps: [{}, swapData] },
    {
      networkId: SOLANA_NETWORK_ID,
      order: "tokens before markets",
      steps: [{}, { tokensData: swapTokensData }, swapData],
    },
  ] satisfies { networkId: NetworkId; order: string; steps: TradeData[] }[])(
    "opens the default swap pair and keeps a saved one when data arrives as $order on $networkId TRD-454",
    ({ networkId, steps }) => {
      const openSwap = () => {
        const view = render(<MemoryRouter />);
        for (const data of steps) {
          view.rerender(
            <MemoryRouter>
              <Harness networkId={networkId} data={data} />
            </MemoryRouter>
          );
          act(() => tradebox.setTradeConfig({ tradeType: TradeType.Swap }));
        }
        const pair = [tradebox.fromTokenAddress, tradebox.toTokenAddress];
        view.unmount();
        return pair;
      };

      expect(openSwap()).toEqual([USDC_ADDRESS, BTC_ADDRESS]);

      // WETH is only in the swap list once its market is loaded
      const saved = readStoredTradeOptions(networkId)!;
      const tokens = { ...saved.tokens, fromTokenAddress: ETH_ADDRESS, swapToTokenAddress: USDC_ADDRESS };
      writeStoredTradeOptions(networkId, { ...saved, tokens });
      expect(openSwap()).toEqual([ETH_ADDRESS, USDC_ADDRESS]);
    }
  );

  it("keeps the Receive token of a swap link that is the current Pay token TRD-454", () => {
    seedNetwork(ARBITRUM, { tradeType: TradeType.Long, indexTokenAddress: BTC_ADDRESS, market: BTC_MARKET_ADDRESS });
    renderTradebox(ARBITRUM);
    act(() => tradebox.setTradeConfig({ tradeType: TradeType.Swap, toTokenAddress: USDC_ADDRESS }));
    expect([tradebox.fromTokenAddress, tradebox.toTokenAddress]).toEqual([BTC_ADDRESS, USDC_ADDRESS]);
  });

  // The app remounts the tree on a network switch (SWRConfig key), a rerender covers the in-place sync effect
  it.each(["remount", "rerender"] as const)(
    "keeps Arbitrum and Solana selections and leverage apart when switching away and back (%s)",
    (switchMode) => {
      seedNetwork(ARBITRUM, { tradeType: TradeType.Short, indexTokenAddress: BTC_ADDRESS, market: BTC_MARKET_ADDRESS });
      localStorage.setItem(JSON.stringify(getLeverageKey(ARBITRUM)), JSON.stringify(5));

      let view = renderTradebox(ARBITRUM);
      const switchTo = (networkId: NetworkId) => {
        if (switchMode === "remount") {
          view.unmount();
          view = renderTradebox(networkId);
        } else {
          view.rerender(
            <MemoryRouter>
              <Harness networkId={networkId} />
            </MemoryRouter>
          );
        }
      };

      expect(tradebox.tradeType).toBe(TradeType.Short);
      expect(tradebox.toTokenAddress).toBe(BTC_ADDRESS);
      expect(tradebox.leverageOption).toBe(5);

      switchTo(SOLANA_NETWORK_ID);

      // empty Solana slot falls back to defaults instead of inheriting Arbitrum values
      expect(tradebox.leverageOption).toBe(2);
      expect(tradebox.toTokenAddress).not.toBe(BTC_ADDRESS);

      act(() => {
        tradebox.setTradeType(TradeType.Long);
        tradebox.setToTokenAddress(ETH_ADDRESS, MOCK_MARKET_ADDRESS);
        tradebox.setLeverageOption(10);
      });

      expect(readStoredTradeOptions(ARBITRUM)?.tradeType).toBe(TradeType.Short);
      expect(readStoredTradeOptions(ARBITRUM)?.tokens.indexTokenAddress).toBe(BTC_ADDRESS);
      expect(readLeverage(ARBITRUM)).toBe(5);

      switchTo(ARBITRUM);

      expect(tradebox.tradeType).toBe(TradeType.Short);
      expect(tradebox.toTokenAddress).toBe(BTC_ADDRESS);
      expect(tradebox.leverageOption).toBe(5);

      switchTo(SOLANA_NETWORK_ID);

      expect(tradebox.tradeType).toBe(TradeType.Long);
      expect(tradebox.toTokenAddress).toBe(ETH_ADDRESS);
      expect(tradebox.leverageOption).toBe(10);
    }
  );

  it("keeps a current-order slippage override until the saved default or network changes TRD-399", () => {
    settingsState.savedAllowedSlippage = 55;
    const view = renderTradebox(SOLANA_NETWORK_ID);
    expect(tradebox.allowedSlippage).toBe(55);

    act(() => tradebox.setAllowedSlippage(120));
    expect(tradebox.allowedSlippage).toBe(120);

    settingsState.savedAllowedSlippage = 75;
    view.rerender(
      <MemoryRouter>
        <Harness networkId={SOLANA_NETWORK_ID} />
      </MemoryRouter>
    );
    expect(tradebox.allowedSlippage).toBe(75);

    act(() => tradebox.setAllowedSlippage(200));
    expect(tradebox.allowedSlippage).toBe(200);

    settingsState.savedAllowedSlippage = 80;
    view.rerender(
      <MemoryRouter>
        <Harness networkId={ARBITRUM} />
      </MemoryRouter>
    );
    expect(tradebox.allowedSlippage).toBe(80);
  });
});

const LONG_TRADE_URL = ["/trade/long"];

describe("useTradeboxState trade type url", () => {
  let root: Root | undefined;
  let history: ReturnType<typeof useHistory>;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  });

  afterEach(() => {
    act(() => root?.unmount());
    root = undefined;
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  // SyntheticsStateContextProvider reads useParams, so every router update re-renders the tradebox state owner
  function RoutedHarness() {
    useParams();
    history = useHistory();
    return <Harness networkId={ARBITRUM} />;
  }

  // lane priorities need a concurrent root, the legacy one renders every update synchronously
  function renderRouted() {
    const view = createRoot(document.createElement("div"));
    root = view;
    act(() =>
      view.render(
        <MemoryRouter initialEntries={LONG_TRADE_URL}>
          <Route path="/trade/:tradeType?">
            <RoutedHarness />
          </Route>
        </MemoryRouter>
      )
    );
  }

  it("replaces the url once when a type change lands on top of a pending tradebox update TRD-285", () => {
    seedNetwork(ARBITRUM, { tradeType: TradeType.Long, indexTokenAddress: ETH_ADDRESS, market: MOCK_MARKET_ADDRESS });
    renderRouted();
    const replace = vi.spyOn(history, "replace");

    // the sync update renders before the pending one, so React keeps its updater and runs it again on every later render
    act(() => {
      tradebox.setTradeMode(TradeMode.Limit);
      flushSync(() => tradebox.setTradeType(TradeType.Short));
    });

    expect(replace).toHaveBeenCalledTimes(1);
    expect(history.location.pathname).toBe("/trade/short");
    expect(tradebox.tradeType).toBe(TradeType.Short);
    expect(tradebox.tradeMode).toBe(TradeMode.Limit);
    expect(readStoredTradeOptions(ARBITRUM)?.tradeType).toBe(TradeType.Short);
  });

  it("ignores setters kept past unmount TRD-285", () => {
    seedNetwork(ARBITRUM, { tradeType: TradeType.Long, indexTokenAddress: ETH_ADDRESS, market: MOCK_MARKET_ADDRESS });
    renderRouted();
    const { setTradeMode, setTradeType } = tradebox;
    const replace = vi.spyOn(history, "replace");
    act(() => root?.unmount());
    root = undefined;
    // a later instance saved its own form in the meantime
    seedNetwork(ARBITRUM, { tradeType: TradeType.Short, indexTokenAddress: BTC_ADDRESS, market: BTC_MARKET_ADDRESS });
    const saved = readStoredTradeOptions(ARBITRUM);

    setTradeMode(TradeMode.Limit);
    setTradeType(TradeType.Swap);

    expect(readStoredTradeOptions(ARBITRUM)).toEqual(saved);
    expect(replace).not.toHaveBeenCalled();
  });
});

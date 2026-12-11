import { act, cleanup, render } from "@testing-library/react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, useHistory, useParams } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getLeverageKey, getSyntheticsTradeOptionsKey } from "config/localStorage";
import { selectTradeboxSelectedOrderKey } from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import { getOrderTradeboxKey, type OrderInfo } from "domain/synthetics/orders";
import { createMockMarketInfo, createMockMarketsData, MOCK_MARKET_ADDRESS } from "domain/testUtils/mockMarketInfo";
import { createMockSyntheticsState, MOCK_ACCOUNT } from "domain/testUtils/mockSyntheticsState";
import { BTC_ADDRESS, BTC_TOKEN, ETH_ADDRESS, ETH_TOKEN, USDC_ADDRESS, USDC_TOKEN } from "domain/testUtils/mockTokens";
import { ARBITRUM, type NetworkId, SOLANA_NETWORK_ID } from "sdk/configs/chains";
import { OrderType } from "sdk/utils/orders/types";
import { TradeMode, TradeType } from "sdk/utils/trade/types";

import {
  INITIAL_SYNTHETICS_TRADE_OPTIONS_STATE,
  readStoredTradeOptions,
  writeStoredTradeOptions,
} from "./tradeboxStorage";
import { useTradeboxState } from "./useTradeboxState";

vi.mock("context/SettingsContext/SettingsContextProvider", () => ({
  useSettings: () => ({ savedAllowedSlippage: 30, savedTwapNumberOfParts: 5, expressOrdersEnabled: false }),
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

// Solana is selected while globals.chainId stays Arbitrum, so both slots see the same markets
function Harness({ networkId }: { networkId: NetworkId }) {
  tradebox = useTradeboxState(ARBITRUM, true, {
    networkId,
    marketsData: MARKETS_DATA,
    marketsInfoData: MARKETS_INFO_DATA,
    tokensData: TOKENS_DATA,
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

  it("moves an incompatible Pay to native SOL, clears the old token amount, and preserves an explicit WSOL selection", async () => {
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
    const data = {
      networkId: SOLANA_NETWORK_ID,
      marketsInfoData: { [market.marketTokenAddress]: marketInfo },
      marketsData: createMockMarketsData([marketInfo]),
      tokensData,
      srcChainId: undefined,
    } satisfies Parameters<typeof useTradeboxState>[2];
    function NoSwapForm() {
      tradebox = useTradeboxState(ARBITRUM, true, data);
      return null;
    }
    writeStoredTradeOptions(SOLANA_NETWORK_ID, {
      ...INITIAL_SYNTHETICS_TRADE_OPTIONS_STATE,
      tradeType: TradeType.Long,
      tokens: { fromTokenAddress: market.shortTokenAddress, indexTokenAddress: market.indexTokenAddress },
      markets: { [market.indexTokenAddress]: { long: market.marketTokenAddress, short: market.marketTokenAddress } },
      collaterals: { [market.marketTokenAddress]: { long: market.shortTokenAddress } },
    });
    render(
      <MemoryRouter>
        <NoSwapForm />
      </MemoryRouter>
    );
    act(() => tradebox.setFromTokenInputValue("123"));
    act(() => tradebox.setCollateralAddress(wrapped));
    expect([tradebox.fromTokenAddress, tradebox.fromTokenInputValue]).toEqual([native, ""]);

    act(() => {
      tradebox.setFromTokenAddress(wrapped);
      tradebox.setFromTokenInputValue("0.12");
    });
    act(() => tradebox.setTradeMode(TradeMode.Limit));
    expect([tradebox.fromTokenAddress, tradebox.fromTokenInputValue]).toEqual([wrapped, "0.12"]);
  });

  it.each([ARBITRUM, SOLANA_NETWORK_ID] as const)(
    "restores and accepts Swap only on supported networks FESOL-15 (%s)",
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

      const expectedType = networkId === SOLANA_NETWORK_ID ? TradeType.Long : TradeType.Swap;
      renderTradebox(networkId);
      expect(tradebox.tradeType).toBe(expectedType);
      expect(tradebox.toTokenAddress).toBe(networkId === SOLANA_NETWORK_ID ? ETH_ADDRESS : BTC_ADDRESS);
      expect(tradebox.tradeMode).toBe(networkId === SOLANA_NETWORK_ID ? TradeMode.Market : TradeMode.Twap);
      expect(JSON.parse(localStorage.getItem(key)!).tradeType).toBe(expectedType);

      act(() => tradebox.setTradeConfig({ tradeType: TradeType.Swap, toTokenAddress: BTC_ADDRESS }));
      expect(tradebox.tradeType).toBe(expectedType);
      expect(tradebox.availableTradeModes.length).toBeGreaterThan(0);
      expect(JSON.parse(localStorage.getItem(key)!).tradeType).toBe(expectedType);
    }
  );

  it.each(["trade type", "trade config", "swap order"] as const)(
    "preserves the Solana Short Limit form when an unsupported Swap is requested via %s",
    (entry) => {
      seedNetwork(SOLANA_NETWORK_ID, {
        tradeType: TradeType.Short,
        indexTokenAddress: ETH_ADDRESS,
        market: MOCK_MARKET_ADDRESS,
      });
      renderTradebox(SOLANA_NETWORK_ID);
      act(() => {
        tradebox.setTradeMode(TradeMode.Limit);
        tradebox.setFromTokenInputValue("123");
      });
      const previous = readStoredTradeOptions(SOLANA_NETWORK_ID);
      expect(tradebox.tradeType).toBe(TradeType.Short);
      expect(tradebox.tradeMode).toBe(TradeMode.Limit);

      act(() => {
        if (entry === "trade type") {
          tradebox.setTradeType(TradeType.Swap);
        } else if (entry === "trade config") {
          tradebox.setTradeConfig({ tradeType: TradeType.Swap, toTokenAddress: BTC_ADDRESS });
        } else {
          tradebox.setActiveOrder({
            orderType: OrderType.LimitSwap,
            isTwap: false,
            isSwap: true,
            isLong: true,
            marketAddress: MOCK_MARKET_ADDRESS,
            swapPath: [MOCK_MARKET_ADDRESS],
            initialCollateralTokenAddress: USDC_ADDRESS,
            initialCollateralToken: USDC_TOKEN,
            targetCollateralToken: BTC_TOKEN,
          } as OrderInfo);
        }
      });

      expect(tradebox.tradeType).toBe(TradeType.Short);
      expect(tradebox.tradeMode).toBe(TradeMode.Limit);
      expect(tradebox.fromTokenInputValue).toBe("123");
      expect(tradebox.toTokenAddress).toBe(ETH_ADDRESS);
      expect(readStoredTradeOptions(SOLANA_NETWORK_ID)).toEqual(previous);
    }
  );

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

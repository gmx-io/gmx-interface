import { ReactNode, useEffect, useMemo, useState } from "react";
import { SWRConfig } from "swr";
import { maxUint256 } from "viem";

import { ARBITRUM } from "config/chains";
import {
  getExpressOrdersEnabledKey,
  getGasPaymentTokenAddressKey,
  getLeverageKey,
  getSyntheticsTradeOptionsKey,
  TRADEBOX_SIZE_DENOMINATION_KEY,
} from "config/localStorage";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import { selectSetShouldFallbackToInternalSwap } from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { useExternalSwapHandler } from "domain/synthetics/externalSwaps/useExternalSwapHandler";
import type { MarketsInfoData } from "domain/synthetics/markets";
import type { PositionsInfoData } from "domain/synthetics/positions";
import type { TokenData, TokensData } from "domain/synthetics/tokens";
import type { StoredTradeOptions } from "domain/synthetics/trade/tradeboxStorage";
import { CtAppProviders } from "domain/testUtils/CtAppProviders";
import { MOCK_L1_EXPRESS_ORDER_GAS_REFERENCE } from "domain/testUtils/mockChainData";
import { createMockMarketInfo, MOCK_MARKET_ADDRESS, SECOND_ETH_MARKET_ADDRESS } from "domain/testUtils/mockMarketInfo";
import { createMockPositionInfo } from "domain/testUtils/mockPositionInfo";
import { createMockSubaccount } from "domain/testUtils/mockSubaccount";
import { MOCK_ACCOUNT, mockWagmiConfig as wagmiConfig } from "domain/testUtils/mockSyntheticsState";
import { MockSyntheticsStateProvider, DEFAULT_MOCK_TOKENS_DATA } from "domain/testUtils/MockSyntheticsStateProvider";
import { ETH_ADDRESS, ETH_TOKEN, NATIVE_ETH_ADDRESS, USDC_ADDRESS } from "domain/testUtils/mockTokens";
import { expandDecimals } from "lib/numbers";
import { getMarketByLabel } from "sdk/configs/markets";
import { getTokenBySymbol } from "sdk/configs/tokens";
import { TradeMode, TradeType } from "sdk/utils/trade/types";

import { ActiveFormScope } from "components/ActiveFormScope/ActiveFormScope";

import { useIsCurtainOpen } from "../Curtain";
import { TradeBox } from "../TradeBox";
import { TradeBoxHeaderTabs } from "../TradeBoxHeaderTabs";

const EXPRESS_FEE_ALLOWANCE = {
  isLoaded: true,
  isLoading: false,
  tokensAllowanceData: { [ETH_ADDRESS]: maxUint256, [USDC_ADDRESS]: maxUint256 },
};
const EXPRESS_ON_FEATURES = { relayRouterEnabled: true, subaccountRelayRouterEnabled: true };

/** Mounts the external swap quote machinery, which lives in SyntheticsPage rather than TradeBox. */
const SWAP_QUOTE_REFRESH = { refreshInterval: 5_000 };
const ARB_USDC_MARKET_LABEL = "ARB/USD [ARB-USDC]";
const arbUsdcMarket = getMarketByLabel(ARBITRUM, ARB_USDC_MARKET_LABEL);
const arbToken = {
  ...getTokenBySymbol(ARBITRUM, "ARB"),
  prices: { minPrice: expandDecimals(113_360, 24), maxPrice: expandDecimals(113_360, 24) },
  balance: expandDecimals(90_000, 18),
  walletBalance: expandDecimals(90_000, 18),
} satisfies TokenData;

function ExternalSwapHandlerHost() {
  useExternalSwapHandler();
  return null;
}

/** Test backdoor: arms the internal-swap fallback latch, which in prod is set by a failed external-swap order. */
function ExternalSwapLatchControl() {
  const setShouldFallbackToInternalSwap = useSelector(selectSetShouldFallbackToInternalSwap);
  return (
    <button data-qa="test-external-swap-latch" onClick={() => setShouldFallbackToInternalSwap(true)}>
      arm external swap latch
    </button>
  );
}

/** Test backdoor: switches the gas payment token back to USDC (the conflicting one in gas-conflict scenarios). */
function SetConflictingGasTokenControl() {
  const { setGasPaymentTokenAddress } = useSettings();
  return (
    <button data-qa="test-set-conflicting-gas-token" onClick={() => setGasPaymentTokenAddress(USDC_ADDRESS)}>
      set conflicting gas token
    </button>
  );
}

/** Turns the "External swaps" setting off through the real settings context. */
function ExternalSwapsSettingOff({ children }: { children: ReactNode }) {
  const { externalSwapsEnabled, setExternalSwapsEnabled } = useSettings();

  useEffect(() => {
    if (externalSwapsEnabled) {
      setExternalSwapsEnabled(false);
    }
  }, [externalSwapsEnabled, setExternalSwapsEnabled]);

  if (externalSwapsEnabled) {
    return null;
  }

  return <>{children}</>;
}

/** Test backdoor: opens the mobile curtain and shows its state; in prod the Curtain around the TradeBox owns it. */
function MobileCurtainState() {
  const [isCurtainOpen, setIsCurtainOpen] = useIsCurtainOpen();

  useEffect(() => {
    setIsCurtainOpen(true);
  }, [setIsCurtainOpen]);

  return <div data-qa="test-curtain-open">{String(isCurtainOpen)}</div>;
}

/** Writes localStorage entries synchronously before children mount, so stateful hooks pick them up on init. */
function SeedLocalStorage({ entries, children }: { entries: Array<[string, string]>; children: ReactNode }) {
  // eslint-disable-next-line react/hook-use-state
  useState(() => {
    for (const [key, value] of entries) {
      localStorage.setItem(key, value);
    }
    return true;
  });

  return <>{children}</>;
}

/** Turns the leverage slider setting off through the real settings context. */
function ManualLeverageMode({ children }: { children: ReactNode }) {
  const { isLeverageSliderEnabled, setIsLeverageSliderEnabled } = useSettings();

  useEffect(() => {
    if (isLeverageSliderEnabled) {
      setIsLeverageSliderEnabled(false);
    }
  }, [isLeverageSliderEnabled, setIsLeverageSliderEnabled]);

  if (isLeverageSliderEnabled) {
    return null;
  }

  return <>{children}</>;
}

/** Enables the "set acceptable price impact" setting through the real settings context. */
function AcceptablePriceImpactSetting({ children }: { children: ReactNode }) {
  const { isSetAcceptablePriceImpactEnabled, setIsSetAcceptablePriceImpactEnabled } = useSettings();

  useEffect(() => {
    if (!isSetAcceptablePriceImpactEnabled) {
      setIsSetAcceptablePriceImpactEnabled(true);
    }
  }, [isSetAcceptablePriceImpactEnabled, setIsSetAcceptablePriceImpactEnabled]);

  if (!isSetAcceptablePriceImpactEnabled) {
    return null;
  }

  return <>{children}</>;
}

export type TradeBoxStoryProps = {
  /** Connect the wagmi mock account before mounting */
  connected?: boolean;
  /** Render the TradeBox as on mobile, inside an open curtain */
  isMobile?: boolean;
  /** Seed an existing 2x ETH/USD long (1 ETH, 1000 USDC collateral); implies connected */
  withPosition?: boolean;
  /** Make the seeded position a short instead of a long */
  positionIsShort?: boolean;
  /** Override the seeded position's liquidation price, in USD (default: ~1050 long / ~2950 short) */
  positionLiqPriceUsd?: number;
  /** Turn the leverage slider setting off: margin and size become independent inputs */
  manualLeverage?: boolean;
  /** Enable the "set acceptable price impact" setting (off by default) */
  acceptableImpactSetting?: boolean;
  /**
   * Market fixture variant: capped long open interest ($1500); a drained ETH side (no internal USDC->ETH swap
   * liquidity -> external route required); an expensive internal swap (~30bps fees -> external route optional);
   * or expensive + partial ETH side (internal route exists but can't fill $1000 -> external route rescues it)
   */
  marketScenario?:
    | "cappedLongOI"
    | "drainedEthPool"
    | "drainedUsdcPool"
    | "feeOnlyEthPool"
    | "expensiveInternalSwap"
    | "expensivePartialEthPool";
  /** Mount useExternalSwapHandler (lives in SyntheticsPage, not TradeBox), enabling external swap quoting */
  withExternalSwapHandler?: boolean;
  refreshExternalQuotes?: boolean;
  withArbSwapMarket?: boolean;
  /** Render a test button that arms the internal-swap fallback latch (prod sets it on a failed external-swap order) */
  withExternalSwapLatchControl?: boolean;
  /** Turn the "External swaps" setting off (on by default) */
  externalSwapsSettingOff?: boolean;
  /** Make express trading available: enables the relay-router features */
  expressOn?: boolean;
  withExpressFeeEstimate?: boolean;
  inactiveForm?: boolean;
  expressOrdersDisabled?: boolean;
  /** Activate One-Click Trading via a mock subaccount (implies nothing else — combine with expressOn) */
  withOneClickSubaccount?: boolean;
  /** Render a test button that switches the gas payment token back to conflicting USDC */
  withGasTokenControl?: boolean;
  /** Seed stored trade options with a Swap of the given pair (token addresses) */
  seedSwapPair?: { from: string; to: string };
  /** Seed a Long/Market position paying WETH with USDC collateral: the increase needs a WETH->USDC collateral swap */
  seedIncreaseCollateralSwap?: boolean;
  /** Zero out only the WETH balance (e.g. to leave no viable gas-token candidate) */
  zeroWethBalance?: boolean;
  usdcWalletBalance?: string;
  /**
   * Blow up gas-token balances so the standard out-of-balance gas switcher never fires. The mock token
   * prices use a 30-dec-per-whole-token convention, which skews the express fee estimate (in token units)
   * by orders of magnitude — with realistic balances it would silently switch the gas token mid-test.
   */
  hugeGasTokenBalances?: boolean;
  /** Add a second ETH/USD pool (WETH-WETH, cheaper fees) next to the default one */
  withSecondEthPool?: boolean;
  /** Seed an existing long that uses WETH collateral (selected default is USDC); implies connected */
  withWethCollateralPosition?: boolean;
  /** Zero out all wallet balances */
  zeroBalances?: boolean;
  /** Seed the stored trade mode */
  seedTradeMode?: TradeMode;
  /** Seed a remembered explicit pool pick (the second ETH pool) for both directions */
  seedUserSelectedSecondEthPool?: boolean;
  /** Seed stored trade options with native ETH as the pay token (Long/Market) */
  seedPayNativeEth?: boolean;
  /** Seed stored trade options with a native ETH -> WETH swap (wrap) */
  seedSwapWrap?: boolean;
  /** Seed the stored leverage option (e.g. 150 to test clamping) */
  seedLeverageOption?: number;
  /** Seed the persisted size display denomination */
  seedSizeDisplayMode?: "token" | "usd";
  /** Seed the saved wallet gas payment token (e.g. a valid token missing from tokensData) */
  seedGasPaymentTokenAddress?: string;
};

/**
 * Mounts the trade widget (header tabs + TradeBox, as in TradeBoxResponsiveContainer)
 * with the production provider stack over mock fixtures.
 */
export function TradeBoxStory({
  connected = false,
  isMobile = false,
  withPosition = false,
  positionIsShort = false,
  positionLiqPriceUsd,
  manualLeverage = false,
  acceptableImpactSetting = false,
  marketScenario,
  withExternalSwapHandler = false,
  refreshExternalQuotes = false,
  withArbSwapMarket = false,
  withExternalSwapLatchControl = false,
  externalSwapsSettingOff = false,
  expressOn = false,
  withExpressFeeEstimate = false,
  inactiveForm = false,
  expressOrdersDisabled = false,
  withOneClickSubaccount = false,
  withGasTokenControl = false,
  seedSwapPair,
  seedIncreaseCollateralSwap = false,
  zeroWethBalance = false,
  usdcWalletBalance,
  hugeGasTokenBalances = false,
  withSecondEthPool = false,
  withWethCollateralPosition = false,
  zeroBalances = false,
  seedPayNativeEth = false,
  seedSwapWrap = false,
  seedLeverageOption,
  seedSizeDisplayMode,
  seedTradeMode,
  seedUserSelectedSecondEthPool = false,
  seedGasPaymentTokenAddress,
}: TradeBoxStoryProps) {
  const isConnected = connected || withPosition || withWethCollateralPosition;

  const positionMarketInfo = useMemo(() => {
    if (!withPosition && !withWethCollateralPosition) {
      return undefined;
    }

    return createMockMarketInfo(
      undefined,
      positionIsShort
        ? { shortInterestUsd: expandDecimals(2000, 30), shortInterestInTokens: expandDecimals(1, 18) }
        : { longInterestUsd: expandDecimals(2000, 30), longInterestInTokens: expandDecimals(1, 18) }
    );
  }, [positionIsShort, withPosition, withWethCollateralPosition]);

  const marketsInfoData = useMemo<MarketsInfoData | undefined>(() => {
    // the fixture's default impact (2e-5 at exponent 2) moves the price ~1 % on a $50k order, so the
    // resulting-position cap would bind on impact; the manual-leverage tests want a market-like impact
    const primaryMarket =
      positionMarketInfo ??
      createMockMarketInfo(undefined, manualLeverage ? { positionImpactFactorNegative: expandDecimals(3, 20) } : {});

    if (withArbSwapMarket) {
      const swapSettings = {
        swapImpactFactorPositive: 0n,
        swapImpactFactorNegative: 0n,
        swapFeeFactorForBalanceWasImproved: expandDecimals(3, 27),
        swapFeeFactorForBalanceWasNotImproved: expandDecimals(3, 27),
      };
      return {
        [MOCK_MARKET_ADDRESS]: {
          ...primaryMarket,
          ...swapSettings,
          ...(marketScenario === "drainedEthPool" ? { longPoolAmount: 0n } : {}),
        },
        [arbUsdcMarket.marketTokenAddress]: createMockMarketInfo(arbToken, {
          ...swapSettings,
          marketTokenAddress: arbUsdcMarket.marketTokenAddress,
          indexTokenAddress: arbToken.address,
          longTokenAddress: arbToken.address,
          name: ARB_USDC_MARKET_LABEL,
          longPoolAmount: expandDecimals(90_000, 18),
          maxLongPoolAmount: expandDecimals(200_000, 18),
        }),
      };
    }

    if (marketScenario === "cappedLongOI") {
      const data: MarketsInfoData = {
        [MOCK_MARKET_ADDRESS]: { ...primaryMarket, maxOpenInterestLong: expandDecimals(1500, 30) },
      };
      return data;
    }

    if (marketScenario === "drainedEthPool") {
      // No ETH in the pool: the internal USDC->ETH swap route can't fill anything -> external route is required.
      const data: MarketsInfoData = {
        [MOCK_MARKET_ADDRESS]: { ...primaryMarket, longPoolAmount: 0n },
      };
      return data;
    }

    if (marketScenario === "drainedUsdcPool") {
      // No USDC in the pool: the internal WETH->USDC swap route can't fill anything -> external route is required.
      const data: MarketsInfoData = {
        [MOCK_MARKET_ADDRESS]: { ...primaryMarket, shortPoolAmount: 0n },
      };
      return data;
    }

    if (
      marketScenario === "feeOnlyEthPool" ||
      marketScenario === "expensivePartialEthPool" ||
      marketScenario === "expensiveInternalSwap"
    ) {
      // ~30bps swap fee: the internal route's total fees breach the -15bps external-swap
      // threshold, so the external route becomes "optional" (used when it quotes better).
      const expensiveFees = {
        swapFeeFactorForBalanceWasImproved: expandDecimals(3, 27),
        swapFeeFactorForBalanceWasNotImproved: expandDecimals(3, 27),
      };
      const data: MarketsInfoData = {
        [MOCK_MARKET_ADDRESS]: {
          ...primaryMarket,
          ...expensiveFees,
          ...(withExpressFeeEstimate
            ? {
                indexToken: { ...primaryMarket.indexToken, hasPriceFeedProvider: true },
                longToken: { ...primaryMarket.longToken, hasPriceFeedProvider: true },
                shortToken: { ...primaryMarket.shortToken, hasPriceFeedProvider: true },
              }
            : {}),
          // Partial variant: 0.2 ETH in the pool can't fill a $1000 swap -> only the external route can.
          ...(marketScenario === "expensivePartialEthPool" ? { longPoolAmount: expandDecimals(2, 17) } : {}),
          ...(marketScenario === "feeOnlyEthPool" ? { longPoolAmount: expandDecimals(4, 15) } : {}),
        },
      };
      return data;
    }

    if (withSecondEthPool) {
      const secondPool = createMockMarketInfo(undefined, {
        marketTokenAddress: SECOND_ETH_MARKET_ADDRESS,
        shortTokenAddress: ETH_ADDRESS,
        shortToken: ETH_TOKEN,
        isSameCollaterals: true,
        name: "ETH/USD [WETH-WETH]",
        shortPoolAmount: expandDecimals(1000, 18),
        maxShortPoolAmount: expandDecimals(10000, 18),
        // cheaper than the default pool
        positionFeeFactorForBalanceWasImproved: expandDecimals(1, 25),
        positionFeeFactorForBalanceWasNotImproved: expandDecimals(2, 25),
        positionImpactFactorNegative: 0n,
        swapImpactFactorNegative: 0n,
      });
      const data: MarketsInfoData = {
        [MOCK_MARKET_ADDRESS]: primaryMarket,
        [SECOND_ETH_MARKET_ADDRESS]: secondPool,
      };
      return data;
    }

    if (positionMarketInfo || manualLeverage) {
      return { [MOCK_MARKET_ADDRESS]: primaryMarket };
    }

    return undefined;
  }, [
    manualLeverage,
    marketScenario,
    positionMarketInfo,
    withArbSwapMarket,
    withExpressFeeEstimate,
    withSecondEthPool,
  ]);

  const tokensData: TokensData | undefined = useMemo(() => {
    if (withArbSwapMarket) return { ...DEFAULT_MOCK_TOKENS_DATA, [arbToken.address]: arbToken };

    if (usdcWalletBalance !== undefined) {
      const balance = BigInt(usdcWalletBalance);
      return {
        ...DEFAULT_MOCK_TOKENS_DATA,
        [USDC_ADDRESS]: { ...DEFAULT_MOCK_TOKENS_DATA[USDC_ADDRESS], balance, walletBalance: balance },
        ...(zeroWethBalance
          ? { [ETH_ADDRESS]: { ...DEFAULT_MOCK_TOKENS_DATA[ETH_ADDRESS], balance: 0n, walletBalance: 0n } }
          : {}),
      };
    }

    if (zeroBalances) {
      return Object.fromEntries(
        Object.entries(DEFAULT_MOCK_TOKENS_DATA).map(([address, token]) => [
          address,
          { ...token, balance: 0n, walletBalance: 0n },
        ])
      );
    }

    if (zeroWethBalance) {
      return {
        ...DEFAULT_MOCK_TOKENS_DATA,
        [ETH_ADDRESS]: { ...DEFAULT_MOCK_TOKENS_DATA[ETH_ADDRESS], balance: 0n, walletBalance: 0n },
      };
    }

    if (hugeGasTokenBalances) {
      const huge = expandDecimals(1, 30);
      return Object.fromEntries(
        Object.entries(DEFAULT_MOCK_TOKENS_DATA).map(([address, token]) => [
          address,
          { ...token, balance: huge, walletBalance: huge },
        ])
      );
    }

    return undefined;
  }, [zeroBalances, zeroWethBalance, hugeGasTokenBalances, usdcWalletBalance, withArbSwapMarket]);

  const positionsInfoData: PositionsInfoData | undefined = useMemo(() => {
    if (!withPosition && !withWethCollateralPosition) {
      return undefined;
    }
    const position = createMockPositionInfo({
      account: MOCK_ACCOUNT,
      marketInfo: positionMarketInfo,
      collateralToken: withWethCollateralPosition ? ETH_TOKEN : undefined,
      isLong: !positionIsShort,
      liquidationPrice: positionLiqPriceUsd === undefined ? undefined : expandDecimals(positionLiqPriceUsd, 30),
    });
    return { [position.key]: position };
  }, [positionIsShort, positionLiqPriceUsd, positionMarketInfo, withPosition, withWethCollateralPosition]);

  const mockSubaccount = useMemo(
    () => (withOneClickSubaccount ? createMockSubaccount() : undefined),
    [withOneClickSubaccount]
  );

  const seedEntries = useMemo(() => {
    const entries: Array<[string, string]> = [];

    if (seedSwapPair) {
      const storedOptions: StoredTradeOptions = {
        tradeType: TradeType.Swap,
        tradeMode: TradeMode.Market,
        tokens: {
          fromTokenAddress: seedSwapPair.from,
          swapToTokenAddress: seedSwapPair.to,
          indexTokenAddress: ETH_ADDRESS,
        },
        markets: { [ETH_ADDRESS]: { long: MOCK_MARKET_ADDRESS, short: MOCK_MARKET_ADDRESS } },
        collaterals: {},
        isFromTokenGmxAccount: false,
      };
      entries.push([JSON.stringify(getSyntheticsTradeOptionsKey(ARBITRUM)), JSON.stringify(storedOptions)]);
    }

    if (seedIncreaseCollateralSwap) {
      const storedOptions: StoredTradeOptions = {
        tradeType: TradeType.Long,
        tradeMode: TradeMode.Market,
        tokens: { fromTokenAddress: ETH_ADDRESS, indexTokenAddress: ETH_ADDRESS },
        markets: { [ETH_ADDRESS]: { long: MOCK_MARKET_ADDRESS, short: MOCK_MARKET_ADDRESS } },
        collaterals: { [MOCK_MARKET_ADDRESS]: { long: USDC_ADDRESS } },
        isFromTokenGmxAccount: false,
      };
      entries.push([JSON.stringify(getSyntheticsTradeOptionsKey(ARBITRUM)), JSON.stringify(storedOptions)]);
    }

    if (seedPayNativeEth || seedSwapWrap || seedTradeMode !== undefined || seedUserSelectedSecondEthPool) {
      const fromTokenAddress = seedPayNativeEth || seedSwapWrap ? NATIVE_ETH_ADDRESS : USDC_ADDRESS;
      const storedOptions: StoredTradeOptions = {
        tradeType: seedSwapWrap ? TradeType.Swap : TradeType.Long,
        tradeMode: seedTradeMode ?? TradeMode.Market,
        tokens: seedSwapWrap
          ? { fromTokenAddress: NATIVE_ETH_ADDRESS, swapToTokenAddress: ETH_ADDRESS, indexTokenAddress: ETH_ADDRESS }
          : { fromTokenAddress, indexTokenAddress: ETH_ADDRESS },
        markets: { [ETH_ADDRESS]: { long: MOCK_MARKET_ADDRESS, short: MOCK_MARKET_ADDRESS } },
        collaterals: {},
        isFromTokenGmxAccount: false,
      };

      if (seedUserSelectedSecondEthPool) {
        storedOptions.userSelectedMarkets = {
          [ETH_ADDRESS]: { long: SECOND_ETH_MARKET_ADDRESS, short: SECOND_ETH_MARKET_ADDRESS },
        };
      }

      entries.push([JSON.stringify(getSyntheticsTradeOptionsKey(ARBITRUM)), JSON.stringify(storedOptions)]);
    }

    if (seedLeverageOption !== undefined) {
      entries.push([JSON.stringify(getLeverageKey(ARBITRUM)), JSON.stringify(seedLeverageOption)]);
    }

    if (seedSizeDisplayMode !== undefined) {
      entries.push([JSON.stringify(TRADEBOX_SIZE_DENOMINATION_KEY), JSON.stringify(seedSizeDisplayMode)]);
    }

    if (seedGasPaymentTokenAddress !== undefined) {
      entries.push([
        JSON.stringify(getGasPaymentTokenAddressKey(ARBITRUM, MOCK_ACCOUNT)),
        JSON.stringify(seedGasPaymentTokenAddress),
      ]);
    }

    if (expressOrdersDisabled) {
      entries.push([JSON.stringify(getExpressOrdersEnabledKey(ARBITRUM, MOCK_ACCOUNT)), "false"]);
    }

    return entries;
  }, [
    seedSwapPair,
    seedIncreaseCollateralSwap,
    seedPayNativeEth,
    seedSwapWrap,
    seedLeverageOption,
    seedSizeDisplayMode,
    seedTradeMode,
    seedUserSelectedSecondEthPool,
    seedGasPaymentTokenAddress,
    expressOrdersDisabled,
  ]);

  let content = (
    <MockSyntheticsStateProvider
      positionsInfoData={positionsInfoData}
      marketsInfoData={marketsInfoData}
      tokensData={tokensData}
      features={expressOn ? EXPRESS_ON_FEATURES : undefined}
      l1ExpressOrderGasReference={withExpressFeeEstimate ? MOCK_L1_EXPRESS_ORDER_GAS_REFERENCE : undefined}
      gasPaymentTokenAllowance={withExpressFeeEstimate ? EXPRESS_FEE_ALLOWANCE : undefined}
      subaccount={mockSubaccount}
    >
      {withExternalSwapHandler &&
        (refreshExternalQuotes ? (
          <SWRConfig value={SWAP_QUOTE_REFRESH}>
            <ExternalSwapHandlerHost />
          </SWRConfig>
        ) : (
          <ExternalSwapHandlerHost />
        ))}
      {withExternalSwapLatchControl && <ExternalSwapLatchControl />}
      {withGasTokenControl && <SetConflictingGasTokenControl />}
      {isMobile && <MobileCurtainState />}
      <div className="text-body-medium flex flex-col rounded-8">
        <TradeBoxHeaderTabs />
        <ActiveFormScope formId="tradebox">
          <TradeBox isMobile={isMobile} activeFormId={inactiveForm ? "inactive-tradebox" : "tradebox"} />
        </ActiveFormScope>
      </div>
    </MockSyntheticsStateProvider>
  );

  if (seedEntries.length > 0) {
    content = <SeedLocalStorage entries={seedEntries}>{content}</SeedLocalStorage>;
  }

  if (manualLeverage) {
    content = <ManualLeverageMode>{content}</ManualLeverageMode>;
  }

  if (externalSwapsSettingOff) {
    content = <ExternalSwapsSettingOff>{content}</ExternalSwapsSettingOff>;
  }

  if (acceptableImpactSetting) {
    content = <AcceptablePriceImpactSetting>{content}</AcceptablePriceImpactSetting>;
  }

  return (
    <CtAppProviders wagmiConfig={wagmiConfig} autoConnect={isConnected}>
      {content}
    </CtAppProviders>
  );
}

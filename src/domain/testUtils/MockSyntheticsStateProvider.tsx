import { ReactNode, useMemo } from "react";

import { ARBITRUM, isSolanaNetwork, type SourceChainId } from "config/chains";
import type { PoolsDetailsState } from "context/PoolsDetailsContext/PoolsDetailsContext";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import { useSubaccountContext } from "context/SubaccountContext/SubaccountContextProvider";
import type { SyntheticsState } from "context/SyntheticsStateContext/SyntheticsStateContextProvider";
import { latestStateRef, StateCtx } from "context/SyntheticsStateContext/utils";
import { useTokenPermitsContext } from "context/TokenPermitsContext/TokenPermitsContextProvider";
import { useInitExternalSwapState } from "domain/synthetics/externalSwaps/useInitExternalSwapState";
import type { FeaturesSettings } from "domain/synthetics/features/useDisabledFeatures";
import type { MarketsInfoData } from "domain/synthetics/markets";
import { EMPTY_ORDER_CHANGES_RESULT } from "domain/synthetics/orderChanges/useOrderChangesRequest";
import type { OrdersInfoData } from "domain/synthetics/orders";
import { EvmOrderTxnSenderProvider } from "domain/synthetics/orders/EvmOrderTxnSenderProvider";
import { useOrderEditorState } from "domain/synthetics/orders/useOrderEditorState";
import type { PositionsInfoData } from "domain/synthetics/positions";
import type { TokensData } from "domain/synthetics/tokens";
import { useConfirmationBoxState } from "domain/synthetics/trade/useConfirmationBoxState";
import { usePositionEditorState } from "domain/synthetics/trade/usePositionEditorState";
import { usePositionSellerState } from "domain/synthetics/trade/usePositionSellerState";
import { useTradeboxState } from "domain/synthetics/trade/useTradeboxState";
import { useChainId } from "lib/chains";
import { useSolanaWalletSession } from "lib/wallets/solanaWalletSession";
import useWallet from "lib/wallets/useWallet";
import type { L1ExpressOrderGasReference } from "sdk/utils/fees/types";

import { MOCK_GAS_LIMITS, MOCK_GAS_PRICE, MOCK_ORDER_CHANGE_CONFIG, MOCK_POSITIONS_CONSTANTS } from "./mockChainData";
import { createMockMarketInfo, createMockMarketsData, MOCK_MARKET_ADDRESS } from "./mockMarketInfo";
import { noop } from "./mockSyntheticsState";
import { ETH_ADDRESS, ETH_TOKEN, NATIVE_ETH_ADDRESS, NATIVE_ETH_TOKEN, USDC_ADDRESS, USDC_TOKEN } from "./mockTokens";

export const DEFAULT_MOCK_TOKENS_DATA: TokensData = {
  [USDC_ADDRESS]: USDC_TOKEN,
  [ETH_ADDRESS]: ETH_TOKEN,
  [NATIVE_ETH_ADDRESS]: NATIVE_ETH_TOKEN,
};

export const DEFAULT_MOCK_MARKETS_INFO_DATA: MarketsInfoData = {
  [MOCK_MARKET_ADDRESS]: createMockMarketInfo(),
};

const EMPTY_POSITIONS_INFO_DATA: PositionsInfoData = {};
const EMPTY_ORDERS_INFO_DATA: OrdersInfoData = {};
const ENABLED_FEATURES: FeaturesSettings = {
  relayRouterEnabled: true,
  subaccountRelayRouterEnabled: true,
  withdrawalSwapEnabled: true,
  glvWithdrawalSwapEnabled: true,
};
const EMPTY_CLAIMS: SyntheticsState["claims"] = {
  accruedPositionPriceImpactFees: [],
  claimablePositionPriceImpactFees: [],
};

export type MockSyntheticsStateProviderProps = {
  children: ReactNode;
  accountOverride?: string;
  tokensData?: TokensData;
  marketsInfoData?: MarketsInfoData;
  positionsInfoData?: PositionsInfoData;
  ordersInfoData?: OrdersInfoData;
  uiFeeFactor?: bigint;
  isFirstOrder?: boolean;
  features?: Partial<FeaturesSettings>;
  subaccount?: SyntheticsState["subaccountState"]["subaccount"];
  srcChainId?: SourceChainId;
  l1ExpressOrderGasReference?: L1ExpressOrderGasReference;
  closingPositionKey?: string;
  claims?: SyntheticsState["claims"];
  poolsDetails?: PoolsDetailsState;
  depositMarketTokensData?: TokensData;
  gasPaymentTokenAllowance?: SyntheticsState["gasPaymentTokenAllowance"];
};

/**
 * Prod-like SyntheticsState for component tests: chain data is static mock data,
 * interactive parts come from the real hooks, so derived selectors compute through
 * the production pipeline. Requires the app provider stack (see TradeBox.ct.stories.tsx).
 */
export function MockSyntheticsStateProvider({
  children,
  accountOverride,
  tokensData = DEFAULT_MOCK_TOKENS_DATA,
  marketsInfoData = DEFAULT_MOCK_MARKETS_INFO_DATA,
  positionsInfoData = EMPTY_POSITIONS_INFO_DATA,
  ordersInfoData = EMPTY_ORDERS_INFO_DATA,
  uiFeeFactor = 0n,
  isFirstOrder = false,
  features,
  subaccount,
  srcChainId,
  l1ExpressOrderGasReference,
  closingPositionKey,
  claims = EMPTY_CLAIMS,
  poolsDetails,
  depositMarketTokensData,
  gasPaymentTokenAllowance,
}: MockSyntheticsStateProviderProps) {
  const chainId = ARBITRUM;
  const { networkId } = useChainId();
  const { account: evmAccount, signer } = useWallet();
  const { address: solanaAccount } = useSolanaWalletSession();
  const walletAccount = isSolanaNetwork(networkId) ? solanaAccount : evmAccount;
  const viewedAccount = accountOverride ?? walletAccount;
  const settings = useSettings();
  const realSubaccountState = useSubaccountContext();
  const subaccountState = useMemo(
    () => (subaccount ? { ...realSubaccountState, subaccount } : realSubaccountState),
    [realSubaccountState, subaccount]
  );
  const tokenPermitsState = useTokenPermitsContext();
  const externalSwapState = useInitExternalSwapState();
  const orderEditorState = useOrderEditorState(ordersInfoData, { viewedAccount, walletAccount, networkId, srcChainId });
  const positionSellerState = usePositionSellerState(chainId, undefined, undefined, networkId);
  const positionEditorState = usePositionEditorState(chainId, undefined);
  const confirmationBoxState = useConfirmationBoxState();

  const marketsData = useMemo(() => createMockMarketsData(Object.values(marketsInfoData)), [marketsInfoData]);

  const tradeboxState = useTradeboxState(chainId, true, {
    networkId,
    walletAccount,
    marketsData,
    marketsInfoData,
    tokensData,
    positionsInfoData,
    ordersInfoData,
    srcChainId,
    jitLiquidityMap: undefined,
  });

  const state = useMemo(() => {
    const s: SyntheticsState = {
      pageType: "trade",
      globals: {
        chainId,
        srcChainId,
        account: viewedAccount,
        signer,
        markets: { marketsData, marketsAddresses: Object.keys(marketsData) },
        marketsInfo: { marketsInfoData, isLoading: false },
        positionsInfo: { isLoading: false, positionsInfoData },
        tokensDataResult: {
          tokensData,
          pricesUpdatedAt: undefined,
          isGmxAccountBalancesLoaded: true,
          isWalletBalancesLoaded: true,
          isBalancesLoaded: true,
          error: undefined,
        },
        ordersInfo: { ordersInfoData, count: Object.keys(ordersInfoData).length, isLoading: false },
        orderChanges: { ...EMPTY_ORDER_CHANGES_RESULT, config: MOCK_ORDER_CHANGE_CONFIG },
        positionsConstants: MOCK_POSITIONS_CONSTANTS,
        uiFeeFactor,
        userReferralInfo: undefined,
        proDiscountFactor: undefined,
        depositMarketTokensData,
        progressiveDepositMarketTokensData: undefined,
        multichainMarketTokensBalancesResult: { tokenBalances: {}, isLoading: false },
        glvInfo: { glvs: undefined, glvData: undefined, isLoading: false },

        closingPositionKey,
        setClosingPositionKey: noop,
        closingPositionOrderOption: undefined,

        keepLeverage: true,
        setKeepLeverage: noop,

        missedCoinsModalPlace: undefined,
        setMissedCoinsModalPlace: noop,

        gasLimits: MOCK_GAS_LIMITS,
        gasPrice: MOCK_GAS_PRICE,

        lastWeekAccountStats: undefined,
        lastMonthAccountStats: undefined,
        accountStats: undefined,
        isCandlesLoaded: false,
        setIsCandlesLoaded: noop,
        isLargeAccount: false,
        isFirstOrder,
        blockTimestampData: undefined,

        oracleSettings: undefined,

        jitLiquidityData: { jitLiquidityMap: undefined },
        closedMarkets: undefined,
        accountWhitelistsResult: { accountWhitelists: undefined },
        usdgBoostAprResult: { usdgBoostAprResponse: undefined },
      },
      claims,
      // page-scoped, unrelated to trading widgets
      leaderboard: {} as SyntheticsState["leaderboard"],
      settings,
      subaccountState,
      tradebox: tradeboxState,
      externalSwap: externalSwapState,
      tokenPermitsState,
      orderEditor: orderEditorState,
      positionSeller: positionSellerState,
      positionEditor: positionEditorState,
      confirmationBox: confirmationBoxState,
      poolsDetails,
      // populate if the component under test grows feature-gated or oracle-based behavior
      features: features && { ...ENABLED_FEATURES, ...features },
      uiFlags: undefined,
      gasPaymentTokenAllowance,
      gasPaymentTokensOnchainState: undefined,
      gasPaymentTokenReplacements: {},
      setGasPaymentTokenReplacement: () => undefined,
      l1ExpressOrderGasReference,
    };

    return s;
  }, [
    chainId,
    srcChainId,
    viewedAccount,
    signer,
    marketsData,
    marketsInfoData,
    tokensData,
    positionsInfoData,
    ordersInfoData,
    uiFeeFactor,
    isFirstOrder,
    features,
    l1ExpressOrderGasReference,
    closingPositionKey,
    claims,
    poolsDetails,
    depositMarketTokensData,
    gasPaymentTokenAllowance,
    settings,
    subaccountState,
    tokenPermitsState,
    tradeboxState,
    externalSwapState,
    orderEditorState,
    positionSellerState,
    positionEditorState,
    confirmationBoxState,
  ]);

  latestStateRef.current = state;

  return (
    <StateCtx.Provider value={state}>
      {isSolanaNetwork(networkId) ? children : <EvmOrderTxnSenderProvider>{children}</EvmOrderTxnSenderProvider>}
    </StateCtx.Provider>
  );
}

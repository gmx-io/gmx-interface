import { ReactNode, useMemo, useState } from "react";
import { Redirect, useLocation, useRouteMatch } from "react-router-dom";
import { zeroAddress } from "viem";
import { useAccount } from "wagmi";

import { ARBITRUM, SOURCE_BASE_MAINNET } from "config/chains";
import {
  getCollateralCloseDestinationKey,
  getExpressOrdersEnabledKey,
  getSyntheticsTradeOptionsKey,
  SELECTED_NETWORK_LOCAL_STORAGE_KEY,
  SELECTED_NETWORK_WAS_APP_SELECTED_LOCAL_STORAGE_KEY,
  SET_ACCEPTABLE_PRICE_IMPACT_ENABLED_KEY,
} from "config/localStorage";
import { useGmxAccountDepositViewTokenAddress, useGmxAccountModalOpen } from "context/GmxAccountContext/hooks";
import type { PoolsDetailsState } from "context/PoolsDetailsContext/PoolsDetailsContext";
import { selectAccount } from "context/SyntheticsStateContext/selectors/globalSelectors";
import { selectSetEditingOrderState } from "context/SyntheticsStateContext/selectors/orderEditorSelectors";
import { selectPositionEditorSetEditingPositionKey } from "context/SyntheticsStateContext/selectors/positionEditorSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import type { RebateInfoItem } from "domain/synthetics/fees/useRebatesInfo";
import type { MarketInfo, MarketsInfoData } from "domain/synthetics/markets";
import { Mode, Operation, type GmPaySource } from "domain/synthetics/markets/types";
import type { OrderInfo, OrdersInfoData } from "domain/synthetics/orders";
import type { PositionInfo, PositionsInfoData } from "domain/synthetics/positions";
import type { TokenData, TokensData } from "domain/synthetics/tokens";
import type { StoredTradeOptions } from "domain/synthetics/trade/useTradeboxState";
import { CtAppProviders } from "domain/testUtils/CtAppProviders";
import { MOCK_L1_EXPRESS_ORDER_GAS_REFERENCE } from "domain/testUtils/mockChainData";
import { createMockMarketInfo, MOCK_MARKET_ADDRESS, SECOND_ETH_MARKET_ADDRESS } from "domain/testUtils/mockMarketInfo";
import { createMockPositionInfo } from "domain/testUtils/mockPositionInfo";
import { createMockSubaccount } from "domain/testUtils/mockSubaccount";
import { MOCK_ACCOUNT, mockMultichainWagmiConfig, mockWagmiConfig, noop } from "domain/testUtils/mockSyntheticsState";
import { DEFAULT_MOCK_TOKENS_DATA, MockSyntheticsStateProvider } from "domain/testUtils/MockSyntheticsStateProvider";
import { ETH_ADDRESS, NATIVE_ETH_ADDRESS, USDC_ADDRESS } from "domain/testUtils/mockTokens";
import { useChainId } from "lib/chains";
import { expandDecimals } from "lib/numbers";
import { getGasPaymentTokens } from "sdk/configs/express";
import { getToken, getWrappedToken } from "sdk/configs/tokens";
import { DecreasePositionSwapType, OrderType, type Order } from "sdk/utils/orders/types";
import { getOrderInfo } from "sdk/utils/orders/utils";
import { TradeMode, TradeType } from "sdk/utils/trade/types";

import { ActiveFormScope } from "components/ActiveFormScope/ActiveFormScope";
import { ClaimablePositionPriceImpactRebateModal } from "components/ClaimablePositionPriceImpactRebateModal/ClaimablePositionPriceImpactRebateModal";
import { ClaimModal } from "components/ClaimModal/ClaimModal";
import { GmSwapBoxDepositWithdrawal } from "components/GmSwap/GmSwapBox/GmDepositWithdrawalBox/GmDepositWithdrawalBox";
import type { FocusedInput } from "components/GmSwap/GmSwapBox/GmDepositWithdrawalBox/types";
import { ResponsiveOrderList } from "components/OrderEditor/__tests__/ResponsiveOrderList";
import { OrderEditorContainer } from "components/OrderEditorContainer/OrderEditorContainer";
import { AddTPSLModal } from "components/OrdersModal/AddTPSLModal";
import { PositionEditor } from "components/PositionEditor/PositionEditor";
import { PositionSeller } from "components/PositionSeller/PositionSeller";
import { SettleAccruedFundingFeeModal } from "components/SettleAccruedFundingFeeModal/SettleAccruedFundingFeeModal";
import { TradeBox } from "components/TradeBox/TradeBox";

const EXPRESS_FEATURES = { relayRouterEnabled: true, subaccountRelayRouterEnabled: true };
const SURFACES_WITHOUT_APPROVE_STEP: NetworkFeeSurface[] = ["addTpsl", "orderEditor"];

function getGasPaymentTokenAllowance(getAmount: (address: string) => bigint) {
  return {
    tokensAllowanceData: Object.fromEntries(
      getGasPaymentTokens(ARBITRUM).map((address) => [address, getAmount(address)])
    ),
    isLoaded: true,
    isLoading: false,
  };
}

/**
 * Mock token prices use a 30-dec-per-whole-token convention, which skews Express fee estimates in
 * token units by orders of magnitude (see TradeBox.ct.stories): huge balances keep every gas token viable.
 */
const HUGE_BALANCE = expandDecimals(1, 30);

export type NetworkFeeSurface =
  | "tradeBox"
  | "close"
  | "editMargin"
  | "addTpsl"
  | "settle"
  | "orderEditor"
  | "stopLossEditor"
  | "responsiveOrderEditor"
  | "pinnedAccountOrderEditor"
  | "claimFunding"
  | "claimRebates"
  | "gmBuy";

export type NetworkFeeSurfaceStoryProps = {
  surface: NetworkFeeSurface;
  hasTwapExit?: boolean;
  /** Express available (relay features + sponsored calls) and the Express setting on; off = Classic */
  express?: boolean;
  /** Editor only: observe an authorized subaccount request, then reject it without producing a signature. */
  holdEditorOneClickRequest?: boolean;
  enableEditorPriceImpact?: boolean;
  /** Classic with the relay features still on, as prod Arbitrum is */
  classicWithRelay?: boolean;
  /** Connect on Base: srcChainId is set and the GMX Account pays every fee */
  multichain?: boolean;
  /** Close position: send the remaining margin to the GMX Account (Express only) */
  receiveToGmxAccount?: boolean;
  /** Close position: a second limit order deposits margin without changing the position size. */
  pendingMarginDeposit?: boolean;
  /** Edit margin: deposit collateral from the GMX Account balance (Express only) */
  collateralFromGmxAccount?: boolean;
  /** Zero every balance, native ETH and GMX Account included: no gas token can pay an Express fee */
  zeroBalances?: boolean;
  /** Trade box: the wallet holds exactly the 1000 USDC margin the test enters and nothing else, so no gas token is left for the Express fee */
  marginOnlyBalances?: boolean;
  /** Settle: fund the wallet and the GMX Account separately (`nativeOnly` = the wallet holds ETH but no gas token) */
  balances?: BalanceShape;
  /** Add TP/SL and the order editor have no approve step: an unapproved gas payment token sends a Classic transaction */
  isGasPaymentTokenApproved?: boolean;
  /** GM buy: which balance funds the deposit (`settlementChain` = wallet, `gmxAccount` = GMX Account) */
  gmPaySource?: GmPaySource;
  /** Approve only these gas payment tokens (addresses), on every surface; the spec mirrors them on the mock chain */
  approvedGasPaymentTokens?: string[];
  /** Trade box: wrap native ETH into WETH (Swap) or pay with WETH (Long) */
  tradeBoxPay?: "wrap" | "weth";
};

type Fixtures = {
  tokensData: TokensData;
  marketTokensData: TokensData;
  marketsInfoData: MarketsInfoData;
  positionsInfoData: PositionsInfoData;
  ordersInfoData: OrdersInfoData;
  position: PositionInfo;
  order: OrderInfo;
  claims: { accruedPositionPriceImpactFees: RebateInfoItem[]; claimablePositionPriceImpactFees: RebateInfoItem[] };
};

type Balances = "huge" | "zero" | "marginOnly" | "nativeOnly";
export type BalanceShape = { wallet: Balances; gmxAccount: Balances };

const MARGIN_ONLY_USDC_BALANCE = expandDecimals(1000, 6);

function getMockBalance(address: string, balances: Balances): bigint {
  switch (balances) {
    case "huge":
      return HUGE_BALANCE;
    case "zero":
      return 0n;
    case "marginOnly":
      return address === USDC_ADDRESS ? MARGIN_ONLY_USDC_BALANCE : 0n;
    case "nativeOnly":
      return address === NATIVE_ETH_ADDRESS ? HUGE_BALANCE : 0n;
  }
}

/**
 * Express fee swaps (gas token -> WETH) only route through markets whose tokens have a price feed
 * provider, which prod learns from the tokens api; the default fixtures carry no such flag.
 * The default fixtures also label WETH "ETH" for market names; fee rows must not confuse the wrapped
 * token with the native one, so WETH keeps its real symbol here.
 */
function buildTokensData(balances: BalanceShape): TokensData {
  return Object.fromEntries(
    Object.entries(DEFAULT_MOCK_TOKENS_DATA).map(([address, token]) => {
      const walletAmount = getMockBalance(address, balances.wallet);
      const gmxAccountAmount = getMockBalance(address, balances.gmxAccount);

      return [
        address,
        {
          ...token,
          ...(address === ETH_ADDRESS ? { symbol: "WETH", name: "Wrapped Ethereum" } : {}),
          balance: walletAmount,
          walletBalance: walletAmount,
          gmxAccountBalance: gmxAccountAmount,
          hasPriceFeedProvider: true,
        },
      ];
    })
  );
}

const GM_TOKEN_PRICE = expandDecimals(15, 29); // $1.5 per GM

function createGmTokenData(marketAddress: string): TokenData {
  return {
    address: marketAddress,
    name: "GMX Market",
    symbol: "GM",
    decimals: 18,
    prices: { minPrice: GM_TOKEN_PRICE, maxPrice: GM_TOKEN_PRICE },
    balance: expandDecimals(1000, 18),
    walletBalance: expandDecimals(1000, 18),
    gmxAccountBalance: expandDecimals(1000, 18),
    // pool value / GM price; mint math divides by it
    totalSupply: expandDecimals(2_600_000, 18),
    isMarketToken: true,
  } as TokenData;
}

/**
 * The GM box state prod builds from the route and the market-token requests; the setters are local
 * state so the box's own inputs and pay-source switch keep working.
 */
function useMockPoolsDetailsState({
  glvOrMarketAddress,
  paySource,
  marketTokensData,
}: {
  glvOrMarketAddress: string;
  paySource: GmPaySource;
  marketTokensData: TokensData;
}): PoolsDetailsState {
  const [operation, setOperation] = useState<Operation>(Operation.Deposit);
  const [mode, setMode] = useState<Mode>(Mode.Single);
  const [focusedInput, setFocusedInput] = useState<FocusedInput>("first");
  const [paySourceState, setPaySourceState] = useState<GmPaySource>(paySource);
  const [firstTokenAddress, setFirstTokenAddress] = useState<PoolsDetailsState["firstTokenAddress"]>(
    USDC_ADDRESS as PoolsDetailsState["firstTokenAddress"]
  );
  const [secondTokenAddress, setSecondTokenAddress] = useState<PoolsDetailsState["secondTokenAddress"]>(undefined);
  const [firstTokenInputValue, setFirstTokenInputValue] = useState("");
  const [secondTokenInputValue, setSecondTokenInputValue] = useState("");
  const [marketOrGlvTokenInputValue, setMarketOrGlvTokenInputValue] = useState("");
  const [isMarketForGlvSelectedManually, setIsMarketForGlvSelectedManually] = useState(false);
  const [isFirstTokenPinned, setIsFirstTokenPinned] = useState(false);
  const [isTransitRoute, setIsTransitRoute] = useState(false);
  const [transitAmountOut, setTransitAmountOut] = useState<bigint | undefined>(undefined);
  const [transitFeeAmount, setTransitFeeAmount] = useState<bigint | undefined>(undefined);
  const [conversionRoutePreference, setConversionRoutePreference] =
    useState<PoolsDetailsState["conversionRoutePreference"]>("auto");

  return useMemo(
    () => ({
      glvOrMarketAddress,
      selectedMarketAddressForGlv: undefined,
      operation,
      mode,
      withdrawalMarketTokensData: marketTokensData,
      focusedInput,
      paySource: paySourceState,
      firstTokenAddress,
      secondTokenAddress,
      firstTokenInputValue,
      secondTokenInputValue,
      marketOrGlvTokenInputValue,
      isMarketForGlvSelectedManually,
      isFirstTokenPinned,
      isTransitRoute,
      transitAmountOut,
      transitFeeAmount,
      conversionRoutePreference,
      multichainTokensResult: {
        tokenChainDataArray: [],
        isPriceDataLoading: false,
        isBalanceDataLoading: false,
      },
      setOperation,
      setMode,
      setGlvOrMarketAddress: noop,
      setSelectedMarketAddressForGlv: noop,
      setFocusedInput,
      setPaySource: setPaySourceState,
      setFirstTokenAddress,
      setSecondTokenAddress,
      setFirstTokenInputValue,
      setSecondTokenInputValue,
      setMarketOrGlvTokenInputValue,
      setIsMarketForGlvSelectedManually,
      setIsFirstTokenPinned,
      setIsTransitRoute,
      setTransitAmountOut,
      setTransitFeeAmount,
      setConversionRoutePreference,
    }),
    [
      conversionRoutePreference,
      paySourceState,
      firstTokenAddress,
      firstTokenInputValue,
      focusedInput,
      glvOrMarketAddress,
      isMarketForGlvSelectedManually,
      isFirstTokenPinned,
      isTransitRoute,
      marketOrGlvTokenInputValue,
      marketTokensData,
      mode,
      operation,
      secondTokenAddress,
      secondTokenInputValue,
      transitAmountOut,
      transitFeeAmount,
    ]
  );
}

function createEditorOrder({
  stopLoss,
  marketsInfoData,
  tokensData,
}: {
  stopLoss: boolean;
  marketsInfoData: MarketsInfoData;
  tokensData: TokensData;
}): OrderInfo {
  const order: Order = {
    key: "0x" + "11".repeat(32),
    account: MOCK_ACCOUNT,
    cancellationReceiver: zeroAddress,
    callbackContract: zeroAddress,
    initialCollateralTokenAddress: USDC_ADDRESS,
    marketAddress: MOCK_MARKET_ADDRESS,
    decreasePositionSwapType: DecreasePositionSwapType.NoSwap,
    receiver: MOCK_ACCOUNT,
    swapPath: [],
    // contract prices carry 30 - indexToken.decimals precision
    contractAcceptablePrice: stopLoss ? 0n : expandDecimals(1900, 12),
    contractTriggerPrice: expandDecimals(1800, 12),
    callbackGasLimit: 0n,
    // below the current requirement, so the editor shows the additional-network-fee row
    executionFee: expandDecimals(1, 12),
    initialCollateralDeltaAmount: stopLoss ? 0n : expandDecimals(1000, 6),
    minOutputAmount: 0n,
    sizeDeltaUsd: expandDecimals(stopLoss ? 2500 : 2000, 30),
    updatedAtTime: 0n,
    isFrozen: false,
    isLong: true,
    orderType: stopLoss ? OrderType.StopLossDecrease : OrderType.LimitIncrease,
    shouldUnwrapNativeToken: false,
    autoCancel: false,
    data: [],
    uiFeeReceiver: zeroAddress,
    uiFeeFactor: 0n,
    validFromTime: 0n,
    srcChainId: 0n,
  };

  const orderInfo = getOrderInfo({ marketsInfoData, tokensData, wrappedNativeToken: getWrappedToken(ARBITRUM), order });

  if (!orderInfo) {
    throw new Error("Unable to build the mock order info");
  }

  return orderInfo;
}

function createFixtures(
  balances: BalanceShape,
  { surface, pendingMarginDeposit, hasTwapExit }: NetworkFeeSurfaceStoryProps
): Fixtures {
  const tokensData = buildTokensData(balances);

  const ethToken = tokensData[ETH_ADDRESS];
  const usdcToken = tokensData[USDC_ADDRESS];
  const marketInfo: MarketInfo = createMockMarketInfo(ethToken, {
    longToken: ethToken,
    shortToken: usdcToken,
    claimableFundingAmountLong: expandDecimals(1, 16),
    claimableFundingAmountShort: expandDecimals(25, 6),
  });
  // a second ETH-USDC pool, so the shift box has somewhere to shift to
  const secondMarketInfo: MarketInfo = createMockMarketInfo(ethToken, {
    marketTokenAddress: SECOND_ETH_MARKET_ADDRESS,
    longToken: ethToken,
    shortToken: usdcToken,
    name: "ETH/USD [ETH-USDC] 2",
  });
  const marketsInfoData: MarketsInfoData = {
    [MOCK_MARKET_ADDRESS]: marketInfo,
    [SECOND_ETH_MARKET_ADDRESS]: secondMarketInfo,
  };
  const marketTokensData: TokensData = {
    [MOCK_MARKET_ADDRESS]: createGmTokenData(MOCK_MARKET_ADDRESS),
    [SECOND_ETH_MARKET_ADDRESS]: createGmTokenData(SECOND_ETH_MARKET_ADDRESS),
  };

  const basePosition = createMockPositionInfo({ account: MOCK_ACCOUNT, marketInfo, collateralToken: usdcToken });
  const position: PositionInfo = {
    ...basePosition,
    // above the Settle modal's preselection threshold, so the position is checked on open
    pendingClaimableFundingFeesUsd: expandDecimals(50, 30),
    lastSrcChainId: 0n,
  };
  const positionsInfoData: PositionsInfoData = { [position.key]: position };

  const order = createEditorOrder({ marketsInfoData, tokensData, stopLoss: surface === "stopLossEditor" });
  const ordersInfoData: OrdersInfoData = { [order.key]: order };
  if (surface === "close" && pendingMarginDeposit) {
    const key = "0x" + "22".repeat(32);
    ordersInfoData[key] = { ...order, key, sizeDeltaUsd: 0n, autoCancel: true };
  }

  if (hasTwapExit && !order.isSwap && !order.isTwap) {
    const parts = [false, true].map((autoCancel, i) => ({
      ...order,
      key: "0x" + (i + 3).toString().repeat(64),
      orderType: OrderType.LimitDecrease,
      autoCancel,
    }));
    const group = {
      ...parts[0],
      key: "twap-exit",
      isTwap: true as const,
      twapId: "1",
      numberOfParts: 2,
      orders: parts,
    };
    ordersInfoData[group.key] = group;
  }

  const rebate: RebateInfoItem = {
    factor: expandDecimals(1, 30),
    value: expandDecimals(5, 6),
    valueByFactor: expandDecimals(5, 6),
    reductionFactor: 0n,
    marketAddress: MOCK_MARKET_ADDRESS,
    tokenAddress: USDC_ADDRESS,
    timeKey: "1000",
    id: "rebate-1",
  };

  return {
    tokensData,
    marketTokensData,
    marketsInfoData,
    positionsInfoData,
    ordersInfoData,
    position,
    order,
    claims: { accruedPositionPriceImpactFees: [], claimablePositionPriceImpactFees: [rebate] },
  };
}

const OPEN_CONTROL_STYLE = { position: "fixed", top: 0, left: 0, zIndex: 2000 } as const;

/**
 * Opens the edit-margin modal the way the positions list does. Click-driven: the position editor
 * state clears its key in a mount effect, so a mount-time effect in a child would be overwritten.
 */
function OpenPositionEditorControl({
  positionKey,
  collateralFromGmxAccount,
}: {
  positionKey: string;
  collateralFromGmxAccount: boolean;
}) {
  const setEditingPositionKey = useSelector(selectPositionEditorSetEditingPositionKey);
  const setIsCollateralTokenFromGmxAccount = useSelector((s) => s.positionEditor.setIsCollateralTokenFromGmxAccount);

  return (
    <button
      type="button"
      data-qa="open-position-editor"
      style={OPEN_CONTROL_STYLE}
      onClick={() => {
        setIsCollateralTokenFromGmxAccount(collateralFromGmxAccount);
        setEditingPositionKey(positionKey);
      }}
    >
      Open position editor
    </button>
  );
}

/** The deposit CTA only changes the GMX Account modal state; the modal itself is not mounted here, so the state is echoed as text (view + preselected token symbol). */
function GmxAccountDepositProbe() {
  const [modalOpen] = useGmxAccountModalOpen();
  const [depositTokenAddress] = useGmxAccountDepositViewTokenAddress();

  return (
    <div data-qa="gmx-account-deposit-probe">
      {String(modalOpen)} {depositTokenAddress ? getToken(ARBITRUM, depositTokenAddress).symbol : ""}
    </div>
  );
}

const SECOND_EDITOR_ORDER_KEY = "0x" + "33".repeat(32);

function PinnedAccountWalletControls() {
  const viewedAccount = useSelector(selectAccount);
  const { pathname } = useLocation();
  const { address, connector } = useAccount();
  return (
    <>
      <output data-qa="pinned-editor-path">{pathname}</output>
      <output data-qa="viewed-editor-account">{viewedAccount}</output>
      <output data-qa="connected-editor-account">{address}</output>
      <button
        type="button"
        data-qa="other-editor-wallet"
        onClick={() => connector?.onAccountsChanged(["0x1111111111111111111111111111111111111111"])}
      >
        Use other wallet
      </button>
      <button type="button" data-qa="owner-editor-wallet" onClick={() => connector?.onAccountsChanged([MOCK_ACCOUNT])}>
        Use owner wallet
      </button>
    </>
  );
}

/** Opens the order editor the way the orders list does: the editor mounts only once an order is being edited. */
function OrderEditorSurface({ orderKey, responsive = false }: { orderKey: string; responsive?: boolean }) {
  const setEditingOrderState = useSelector(selectSetEditingOrderState);

  return (
    <>
      <GmxAccountDepositProbe />
      <button
        type="button"
        data-qa="open-order-editor"
        style={OPEN_CONTROL_STYLE}
        onClick={() => setEditingOrderState({ orderKey, source: "PositionsList" })}
      >
        Open order editor
      </button>
      {responsive && (
        <button
          type="button"
          onClick={() => setEditingOrderState({ orderKey: SECOND_EDITOR_ORDER_KEY, source: "PositionsList" })}
        >
          Open other order
        </button>
      )}
      {responsive ? <ResponsiveOrderList /> : <OrderEditorContainer />}
    </>
  );
}

function SurfaceState({
  surface,
  express,
  holdEditorOneClickRequest,
  classicWithRelay,
  multichain,
  gmPaySource,
  isGasPaymentTokenApproved,
  approvedGasPaymentTokens,
  fixtures,
  children,
}: {
  surface: NetworkFeeSurface;
  express: boolean;
  holdEditorOneClickRequest: boolean;
  classicWithRelay: boolean;
  multichain: boolean;
  gmPaySource: GmPaySource;
  isGasPaymentTokenApproved: boolean;
  approvedGasPaymentTokens: string[] | undefined;
  fixtures: Fixtures;
  children: ReactNode;
}) {
  const { srcChainId } = useChainId();
  const pinnedAccount = useRouteMatch<{ account: string }>("/traders/:account")?.params.account;
  const isExpressAvailable = express || classicWithRelay || multichain;
  const [signatureRequest, setSignatureRequest] = useState<{ count: number; reject?: () => void }>({ count: 0 });
  const editorSubaccount = useMemo(() => {
    if (!holdEditorOneClickRequest) return undefined;
    const subaccount = createMockSubaccount();
    subaccount.signer = {
      address: subaccount.address,
      signMessage: async () => {
        throw new Error("Unexpected personal-sign request");
      },
      signTypedData: () => {
        const { promise, reject } = Promise.withResolvers<string>();
        setSignatureRequest(({ count }) => ({
          count: count + 1,
          reject: () => reject(new Error("One-click request rejected by fixture")),
        }));
        return promise;
      },
    };
    return subaccount;
  }, [holdEditorOneClickRequest]);
  const gasPaymentTokenAllowance = useMemo(() => {
    if (approvedGasPaymentTokens) {
      return getGasPaymentTokenAllowance((address) => (approvedGasPaymentTokens.includes(address) ? HUGE_BALANCE : 0n));
    }

    return SURFACES_WITHOUT_APPROVE_STEP.includes(surface)
      ? getGasPaymentTokenAllowance(() => (isGasPaymentTokenApproved ? HUGE_BALANCE : 0n))
      : undefined;
  }, [approvedGasPaymentTokens, isGasPaymentTokenApproved, surface]);
  const poolsDetails = useMockPoolsDetailsState({
    glvOrMarketAddress: MOCK_MARKET_ADDRESS,
    paySource: gmPaySource,
    marketTokensData: fixtures.marketTokensData,
  });

  const orders = useMemo(
    () =>
      surface === "responsiveOrderEditor"
        ? { ...fixtures.ordersInfoData, [SECOND_EDITOR_ORDER_KEY]: { ...fixtures.order, key: SECOND_EDITOR_ORDER_KEY } }
        : fixtures.ordersInfoData,
    [fixtures, surface]
  );

  if (surface === "pinnedAccountOrderEditor" && !pinnedAccount) {
    return <Redirect to={`/traders/${MOCK_ACCOUNT}`} />;
  }

  return (
    <MockSyntheticsStateProvider
      accountOverride={surface === "pinnedAccountOrderEditor" ? pinnedAccount : undefined}
      tokensData={fixtures.tokensData}
      marketsInfoData={fixtures.marketsInfoData}
      positionsInfoData={fixtures.positionsInfoData}
      ordersInfoData={orders}
      features={isExpressAvailable ? EXPRESS_FEATURES : undefined}
      subaccount={editorSubaccount}
      srcChainId={multichain ? srcChainId : undefined}
      l1ExpressOrderGasReference={MOCK_L1_EXPRESS_ORDER_GAS_REFERENCE}
      closingPositionKey={surface === "close" ? fixtures.position.key : undefined}
      claims={fixtures.claims}
      poolsDetails={poolsDetails}
      depositMarketTokensData={fixtures.marketTokensData}
      gasPaymentTokenAllowance={gasPaymentTokenAllowance}
    >
      {holdEditorOneClickRequest && (
        <button
          type="button"
          className="fixed right-8 top-8"
          disabled={!signatureRequest.reject}
          onClick={() => {
            signatureRequest.reject?.();
            setSignatureRequest(({ count }) => ({ count }));
          }}
        >
          Reject held one-click request ({signatureRequest.count})
        </button>
      )}
      {children}
    </MockSyntheticsStateProvider>
  );
}

function Surface({
  surface,
  fixtures,
  collateralFromGmxAccount,
}: {
  surface: NetworkFeeSurface;
  fixtures: Fixtures;
  collateralFromGmxAccount: boolean;
}) {
  switch (surface) {
    case "tradeBox":
      return (
        <div className="text-body-medium flex flex-col rounded-8">
          <ActiveFormScope formId="tradebox">
            <TradeBox isMobile={false} activeFormId="tradebox" />
          </ActiveFormScope>
        </div>
      );
    case "close":
      return <PositionSeller />;
    case "editMargin":
      return (
        <>
          <OpenPositionEditorControl
            positionKey={fixtures.position.key}
            collateralFromGmxAccount={collateralFromGmxAccount}
          />
          <PositionEditor />
        </>
      );
    case "addTpsl":
      return <AddTPSLModal isVisible setIsVisible={noop} position={fixtures.position} initialTpPriceInput="2200" />;
    case "settle":
      return <SettleAccruedFundingFeeModal allowedSlippage={50} isVisible onClose={noop} />;
    case "stopLossEditor":
    case "orderEditor":
      return <OrderEditorSurface orderKey={fixtures.order.key} />;
    case "responsiveOrderEditor":
      return <OrderEditorSurface orderKey={fixtures.order.key} responsive />;
    case "pinnedAccountOrderEditor":
      return (
        <>
          <PinnedAccountWalletControls />
          <OrderEditorSurface orderKey={fixtures.order.key} />
        </>
      );
    case "claimFunding":
      return <ClaimModal isVisible onClose={noop} setPendingTxns={noop} />;
    case "claimRebates":
      return <ClaimablePositionPriceImpactRebateModal isVisible onClose={noop} />;
    case "gmBuy":
      return <GmSwapBoxDepositWithdrawal />;
  }
}

export function NetworkFeeSurfaceStory({
  surface,
  hasTwapExit = false,
  express = false,
  holdEditorOneClickRequest = false,
  enableEditorPriceImpact = false,
  classicWithRelay = false,
  multichain = false,
  receiveToGmxAccount = false,
  collateralFromGmxAccount = false,
  zeroBalances = false,
  marginOnlyBalances = false,
  balances: balancesProp,
  gmPaySource = "settlementChain",
  isGasPaymentTokenApproved = true,
  approvedGasPaymentTokens,
  pendingMarginDeposit = false,
  tradeBoxPay,
}: NetworkFeeSurfaceStoryProps) {
  // eslint-disable-next-line react/hook-use-state
  useState(() => {
    localStorage.setItem(
      JSON.stringify(getExpressOrdersEnabledKey(ARBITRUM, MOCK_ACCOUNT)),
      express || multichain ? "true" : "false"
    );
    if (enableEditorPriceImpact) {
      localStorage.setItem(JSON.stringify([ARBITRUM, SET_ACCEPTABLE_PRICE_IMPACT_ENABLED_KEY]), "true");
    }

    if (receiveToGmxAccount) {
      localStorage.setItem(JSON.stringify(getCollateralCloseDestinationKey(ARBITRUM, MOCK_ACCOUNT)), "true");
    }

    if (tradeBoxPay) {
      const storedOptions: StoredTradeOptions = {
        tradeType: tradeBoxPay === "wrap" ? TradeType.Swap : TradeType.Long,
        tradeMode: TradeMode.Market,
        tokens: {
          fromTokenAddress: tradeBoxPay === "wrap" ? NATIVE_ETH_ADDRESS : ETH_ADDRESS,
          swapToTokenAddress: tradeBoxPay === "wrap" ? ETH_ADDRESS : undefined,
          indexTokenAddress: ETH_ADDRESS,
        },
        markets: { [ETH_ADDRESS]: { long: MOCK_MARKET_ADDRESS, short: MOCK_MARKET_ADDRESS } },
        collaterals: {},
        isFromTokenGmxAccount: false,
      };
      localStorage.setItem(JSON.stringify(getSyntheticsTradeOptionsKey(ARBITRUM)), JSON.stringify(storedOptions));
    }

    if (multichain) {
      localStorage.setItem(SELECTED_NETWORK_LOCAL_STORAGE_KEY, String(SOURCE_BASE_MAINNET));
      localStorage.setItem(SELECTED_NETWORK_WAS_APP_SELECTED_LOCAL_STORAGE_KEY, "true");
    }

    return true;
  });

  const fixtures = useMemo(() => {
    const sharedBalances: Balances = zeroBalances ? "zero" : marginOnlyBalances ? "marginOnly" : "huge";

    return createFixtures(balancesProp ?? { wallet: sharedBalances, gmxAccount: sharedBalances }, {
      surface,
      pendingMarginDeposit,
      hasTwapExit,
    });
  }, [balancesProp, hasTwapExit, marginOnlyBalances, pendingMarginDeposit, surface, zeroBalances]);

  return (
    <CtAppProviders
      wagmiConfig={multichain ? mockMultichainWagmiConfig : mockWagmiConfig}
      connectChainId={multichain ? SOURCE_BASE_MAINNET : undefined}
    >
      <SurfaceState
        surface={surface}
        express={express}
        holdEditorOneClickRequest={holdEditorOneClickRequest}
        classicWithRelay={classicWithRelay}
        multichain={multichain}
        gmPaySource={gmPaySource}
        isGasPaymentTokenApproved={isGasPaymentTokenApproved}
        approvedGasPaymentTokens={approvedGasPaymentTokens}
        fixtures={fixtures}
      >
        <Surface surface={surface} fixtures={fixtures} collateralFromGmxAccount={collateralFromGmxAccount} />
      </SurfaceState>
    </CtAppProviders>
  );
}

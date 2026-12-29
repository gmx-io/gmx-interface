import { Plural, t, Trans } from "@lingui/macro";
import cx from "classnames";
import uniq from "lodash/uniq";
import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { Address } from "viem";

import { isSolanaNetwork } from "config/chains";
import { getSyntheticsListSectionKey } from "config/localStorage";
import { usePendingTxns } from "context/PendingTxnsContext/PendingTxnsContext";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import {
  useAccount,
  useClosingPositionKeyState,
  useTokensData,
} from "context/SyntheticsStateContext/hooks/globalsHooks";
import { useCancellableOrderKeys } from "context/SyntheticsStateContext/hooks/orderChangesHooks";
import { useCancellingOrdersKeysState } from "context/SyntheticsStateContext/hooks/orderEditorHooks";
import { useOrderErrorsCount } from "context/SyntheticsStateContext/hooks/orderHooks";
import { selectChartToken } from "context/SyntheticsStateContext/selectors/chartSelectors";
import { selectClaimablesCount } from "context/SyntheticsStateContext/selectors/claimsSelectors";
import {
  selectOrdersInfoData,
  selectPositionsInfoData,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import { selectOrdersCount } from "context/SyntheticsStateContext/selectors/orderSelectors";
import {
  selectTradeboxIsWrapOrUnwrap,
  selectTradeboxMaxLiquidityPath,
  selectTradeboxSetActiveOrder,
  selectTradeboxSetActivePosition,
  selectTradeboxState,
  selectTradeboxTradeFlags,
} from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import { useCalcSelector, useSelector } from "context/SyntheticsStateContext/utils";
import { getIsSolanaUnwrapAll } from "domain/solana/solanaSwap";
import { useExternalSwapHandler } from "domain/synthetics/externalSwaps/useExternalSwapHandler";
import {
  isLimitDecreaseOrderType,
  isLimitIncreaseOrderType,
  isStopIncreaseOrderType,
  isStopLossOrderType,
  isTwapOrder,
} from "domain/synthetics/orders";
import { OrderTxnOrigin } from "domain/synthetics/orders/orderBatch";
import { OrderTypeFilterValue } from "domain/synthetics/orders/ordersFilters";
import type { OrderInfo, PositionOrderInfo } from "domain/synthetics/orders/types";
import { useDelayedEntryCancelFollowUp } from "domain/synthetics/orders/useDelayedEntryCancelFollowUp";
import { useIsCurrentOrderTxnTarget } from "domain/synthetics/orders/useOrderTxnSender";
import { useSendCancelOrdersTxn } from "domain/synthetics/orders/useSendCancelOrdersTxn";
import { useSetOrdersAutoCancelByQueryParams } from "domain/synthetics/orders/useSetOrdersAutoCancelByQueryParams";
import { useSwitchToCancelText } from "domain/synthetics/orders/useSwitchToCancelText";
import {
  ClosingPoolOrdersView,
  useViewClosingPoolOrdersByQueryParams,
} from "domain/synthetics/orders/useViewClosingPoolOrdersByQueryParams";
import { getPositionKey, type PositionInfo } from "domain/synthetics/positions";
import { TradeMode } from "domain/synthetics/trade";
import { OrderOption } from "domain/synthetics/trade/usePositionSellerState";
import { useTradeParamsProcessor } from "domain/synthetics/trade/useTradeParamsProcessor";
import { useShareSuccessClosedPosition } from "domain/synthetics/tradeHistory/useShareSuccessClosedPosition";
import { getMidPrice } from "domain/tokens";
import { useChainId } from "lib/chains";
import { defined } from "lib/guards";
import { helperToast } from "lib/helperToast";
import { getPageTitle } from "lib/legacy";
import { useLocalStorageSerializeKey } from "lib/localStorage";
import { reportHandledRejection } from "lib/metrics/reportHandledRejection";
import { useMeasureComponentMountTime } from "lib/metrics/useMeasureComponentMountTime";
import { formatUsdPrice } from "lib/numbers";
import { EMPTY_ARRAY, getByKey } from "lib/objects";
import { useBreakpoints } from "lib/useBreakpoints";
import { getPageOutdatedError, useHasOutdatedUi } from "lib/useHasOutdatedUi";
import { getIsMobileUserAgent } from "lib/wallets/useIsMetamaskMobile";
import useWallet from "lib/wallets/useWallet";
import { getTokenVisualMultiplier } from "sdk/configs/tokens";
import { getOrderKeys, isOrderForPosition } from "sdk/utils/orders";

import { AppHeader } from "components/AppHeader/AppHeader";
import AppPageLayout from "components/AppPageLayout/AppPageLayout";
import Badge, { BadgeIndicator } from "components/Badge/Badge";
import Checkbox from "components/Checkbox/Checkbox";
import { Claims } from "components/Claims/Claims";
import ErrorBoundary from "components/Errors/ErrorBoundary";
import { BulkCancelExcludedTooltip } from "components/OrderChangeStatus/OrderChangeStatus";
import { OrderList } from "components/OrderList/OrderList";
import { OrdersModal, type TpSlTabType } from "components/OrdersModal/OrdersModal";
import { PositionEditor } from "components/PositionEditor/PositionEditor";
import { PositionList } from "components/PositionList/PositionList";
import { PositionSeller } from "components/PositionSeller/PositionSeller";
import { SwapCard } from "components/SwapCard/SwapCard";
import type { MarketFilterLongShortItemData } from "components/TableMarketFilter/MarketFilterLongShort";
import Tabs from "components/Tabs/Tabs";
import { useIsCurtainOpen } from "components/TradeBox/Curtain";
import { TradeBoxResponsiveContainer } from "components/TradeBox/TradeBoxResponsiveContainer";
import { TradeHistory } from "components/TradeHistory/TradeHistory";
import ShareClosedPosition from "components/TradeHistory/TradeHistoryRow/ShareClosedPosition";
import { Chart } from "components/TVChart/Chart";
import ChartHeader from "components/TVChart/ChartHeader";
import type { OpenChartTPSLModalParams } from "components/TVChartContainer/useChartContextMenu";
import { TokenListTesterPanel } from "components/TokenBalanceRow/tester/TokenListTesterPanel"; // rewards-tester

import logoIcon from "img/logo-icon.svg";
import LogoText from "img/logo-text.svg?react";

export type Props = {
  openSettings: () => void;
};

enum ListSection {
  Positions = "Positions",
  Orders = "Orders",
  Trades = "Trades",
  Claims = "Claims",
}

type OrdersModalState = {
  isVisible: boolean;
  positionKey?: string;
  isLong?: boolean;
  indexToken?: PositionOrderInfo["indexToken"];
  initialTpPriceInput?: string;
  initialSlPriceInput?: string;
  initialView?: "list" | "add";
  initialTab?: TpSlTabType;
};

export function SyntheticsPage(p: Props) {
  const { openSettings } = p;
  const { chainId, networkId } = useChainId();
  const isSolana = isSolanaNetwork(networkId);
  const { account } = useWallet();
  const historyAccount = useAccount();
  const calcSelector = useCalcSelector();
  const { setPendingTxns } = usePendingTxns();
  useDelayedEntryCancelFollowUp();

  const {
    tradeAction: shareSuccessTradeAction,
    isShareModalOpen: isShareSuccessModalOpen,
    setIsShareModalOpen: setIsShareSuccessModalOpen,
    doNotShowAgain: shareSuccessDoNotShowAgain,
    onDoNotShowAgainChange: handleShareSuccessDoNotShowAgainChange,
    onShareAction: handleShareSuccessShareAction,
  } = useShareSuccessClosedPosition({ chainId, account });

  useExternalSwapHandler();

  const [isSettling, setIsSettling] = useState(false);
  const [listSection, setListSection] = useLocalStorageSerializeKey(
    getSyntheticsListSectionKey(chainId),
    ListSection.Positions
  );

  const [viewPositionHistory, setViewPositionHistory] =
    useState<Pick<PositionInfo, "contractKey" | "increasedAtTime" | "tradeId" | "updatedAtSlot">>();

  const tabsContentTabletRef = useRef<HTMLDivElement>(null);

  const [, setClosingPositionKeyRaw] = useClosingPositionKeyState();
  const setClosingPositionKey = useCallback(
    (key: string | undefined, orderOption?: OrderOption) =>
      requestAnimationFrame(() => setClosingPositionKeyRaw(key, orderOption)),
    [setClosingPositionKeyRaw]
  );

  const setActivePosition = useSelector(selectTradeboxSetActivePosition);
  const setActiveOrder = useSelector(selectTradeboxSetActiveOrder);

  useTradeParamsProcessor();
  useSetOrdersAutoCancelByQueryParams();

  const { chartToken } = useSelector(selectChartToken);

  const { errors: ordersErrorsCount, warnings: ordersWarningsCount } = useOrderErrorsCount();
  const ordersCount = useSelector(selectOrdersCount);
  const positionsCount = useSelector((s) => Object.keys(selectPositionsInfoData(s) || {}).length);
  const totalClaimables = useSelector(selectClaimablesCount);

  const { savedAllowedSlippage, shouldShowPositionLines, setShouldShowPositionLines } = useSettings();

  const {
    isCancelOrdersProcessing,
    selectedOrderKeys,
    cancellableOrderKeys,
    setSelectedOrderKeys,
    deselectAfterCancel,
    onCancelSelectedOrders,
    onCancelOrder,
    marketsDirectionsFilter,
    setMarketsDirectionsFilter,
    orderTypesFilter,
    setOrderTypesFilter,
  } = useOrdersControl();
  const switchToCancelText = useSwitchToCancelText();

  const { maxLiquidity: swapOutLiquidity } = useSelector(selectTradeboxMaxLiquidityPath);
  const tokensData = useTokensData();
  const { fromTokenAddress, toTokenAddress } = useSelector(selectTradeboxState);
  const fromToken = getByKey(tokensData, fromTokenAddress);
  const toToken = getByKey(tokensData, toTokenAddress);

  const [selectedPositionOrderKey, setSelectedPositionOrderKey] = useState<string>();
  const [ordersModalState, setOrdersModalState] = useState<OrdersModalState>({
    isVisible: false,
  });

  const ordersModalPosition = useSelector((s) => getByKey(selectPositionsInfoData(s), ordersModalState.positionKey));

  const handlePositionListOrdersClick = useCallback(
    (positionKey: string, orderKey: string | undefined) => {
      setListSection(ListSection.Orders);
      startTransition(() => {
        setSelectedPositionOrderKey(orderKey);

        if (orderKey) {
          setSelectedOrderKeys([orderKey]);
          setMarketsDirectionsFilter([]);
          setOrderTypesFilter([]);
        }
      });
    },
    [setListSection, setMarketsDirectionsFilter, setOrderTypesFilter, setSelectedOrderKeys]
  );

  const handleViewPositionHistory = useCallback(
    (position: Pick<PositionInfo, "contractKey" | "increasedAtTime" | "tradeId" | "updatedAtSlot">) => {
      setListSection(ListSection.Trades);
      setViewPositionHistory(position);
    },
    [setListSection]
  );

  const handleViewPositionHistoryConsumed = useCallback(() => {
    setViewPositionHistory(undefined);
  }, []);

  const { isSwap, isTwap } = useSelector(selectTradeboxTradeFlags);
  const isWrapOrUnwrap = useSelector(selectTradeboxIsWrapOrUnwrap);
  const showSwapCard =
    isSwap && !isTwap && !(isSolana && (isWrapOrUnwrap || getIsSolanaUnwrapAll({ isSolana, isSwap, fromToken })));

  const handleViewClosingPoolOrders = useCallback(
    ({ marketAddresses, orderTypes, orderKeys }: ClosingPoolOrdersView) => {
      setListSection(ListSection.Orders);
      setMarketsDirectionsFilter(
        marketAddresses.map((marketAddress) => ({ marketAddress: marketAddress as Address, direction: "any" }))
      );
      setOrderTypesFilter(orderTypes);
      setSelectedOrderKeys(orderKeys);
      tabsContentTabletRef.current?.scrollIntoView({ behavior: "smooth" });
    },
    [setListSection, setMarketsDirectionsFilter, setOrderTypesFilter, setSelectedOrderKeys]
  );

  useViewClosingPoolOrdersByQueryParams(handleViewClosingPoolOrders);

  useEffect(() => {
    // Trust Wallet's mobile browser uses the page title as the dApp name when connecting.
    if (getIsMobileUserAgent() && (window.ethereum?.isTrust || window.ethereum?.isTrustWallet)) {
      document.title = t`GMX | decentralized perpetual exchange`;
      return;
    }

    if (!chartToken) return;

    const averagePrice = getMidPrice(chartToken.prices);
    const currentTokenPriceStr =
      formatUsdPrice(averagePrice, {
        visualMultiplier: isSwap ? 1 : chartToken.visualMultiplier,
      }) || "...";

    const prefix = isSwap ? "" : getTokenVisualMultiplier(chartToken);

    const title = getPageTitle(
      currentTokenPriceStr +
        ` | ${prefix}${chartToken?.symbol}${chartToken?.symbol ? " " : ""}${chartToken?.isStable ? "" : "USD"}`
    );
    document.title = title;
  }, [chartToken, isSwap]);

  const [, setIsCurtainOpen] = useIsCurtainOpen();

  const onSelectPositionClick = useCallback(
    (key: string, tradeMode?: TradeMode, showCurtain = false) => {
      const positionsInfoData = calcSelector(selectPositionsInfoData);
      const position = getByKey(positionsInfoData, key);

      if (!position) return;

      setActivePosition(getByKey(positionsInfoData, key), tradeMode);
      if (showCurtain) {
        setIsCurtainOpen(true);
      }
    },
    [calcSelector, setActivePosition, setIsCurtainOpen]
  );

  const onSelectOrderClick = useCallback(
    (orderKey: string) => {
      const ordersInfoData = calcSelector(selectOrdersInfoData);
      const order = getByKey(ordersInfoData, orderKey);

      if (!order) return;

      if (isTwapOrder(order)) return;

      const initialTab: TpSlTabType | undefined = isLimitDecreaseOrderType(order.orderType)
        ? "takeProfit"
        : isStopLossOrderType(order.orderType)
          ? "stopLoss"
          : isLimitIncreaseOrderType(order.orderType) || isStopIncreaseOrderType(order.orderType)
            ? "all"
            : undefined;

      if (initialTab === undefined) {
        setActiveOrder(order);
        return;
      }

      const positionsInfoData = calcSelector(selectPositionsInfoData);
      const matchingPositionKey = Object.keys(positionsInfoData ?? {}).find((positionKey) =>
        isOrderForPosition(order, positionKey)
      );

      if (matchingPositionKey) {
        setOrdersModalState({
          isVisible: true,
          positionKey: matchingPositionKey,
          initialView: "list",
          initialTab,
        });
      } else {
        const positionOrder = order as PositionOrderInfo;

        const isTriggerDecrease =
          isLimitDecreaseOrderType(positionOrder.orderType) || isStopLossOrderType(positionOrder.orderType);
        const collateralAddress = isTriggerDecrease
          ? positionOrder.initialCollateralTokenAddress
          : positionOrder.targetCollateralToken.isNative
            ? positionOrder.targetCollateralToken.wrappedAddress ?? positionOrder.targetCollateralToken.address
            : positionOrder.targetCollateralToken.address;

        const derivedPositionKey = getPositionKey(
          positionOrder.account,
          positionOrder.marketAddress,
          collateralAddress,
          positionOrder.isLong
        );
        setOrdersModalState({
          isVisible: true,
          positionKey: derivedPositionKey,
          isLong: positionOrder.isLong,
          indexToken: positionOrder.indexToken,
          initialView: "list",
          initialTab,
        });
      }
    },
    [calcSelector, setActiveOrder]
  );

  const onOpenChartTPSLModal = useCallback((params: OpenChartTPSLModalParams) => {
    setOrdersModalState({
      isVisible: true,
      positionKey: params.positionKey,
      initialTpPriceInput: params.action === "takeProfit" ? params.triggerPrice : undefined,
      initialSlPriceInput: params.action === "stopLoss" ? params.triggerPrice : undefined,
    });
  }, []);

  const handleOrdersModalVisibility = useCallback((visible: boolean) => {
    setOrdersModalState(
      visible
        ? (prev) => ({
            ...prev,
            isVisible: true,
          })
        : {
            isVisible: false,
          }
    );
  }, []);

  const renderOrdersTabTitle = useCallback(() => {
    if (!ordersCount) {
      return (
        <div>
          <Trans>Orders</Trans>
        </div>
      );
    }

    let indicator: BadgeIndicator | undefined = undefined;

    if (ordersWarningsCount > 0 && !ordersErrorsCount) {
      indicator = "warning";
    }

    if (ordersErrorsCount > 0) {
      indicator = "error";
    }

    return (
      <div className="flex gap-4">
        <Trans>Orders</Trans>
        <Badge indicator={indicator}>{ordersCount}</Badge>
      </div>
    );
  }, [ordersCount, ordersErrorsCount, ordersWarningsCount]);

  const tabLabels = useMemo(
    () => ({
      [ListSection.Positions]: (
        <div className="flex gap-4">
          <Trans>Positions</Trans>
          <Badge>{positionsCount}</Badge>
        </div>
      ),
      [ListSection.Orders]: renderOrdersTabTitle(),
      [ListSection.Trades]: <Trans>Trades</Trans>,
      [ListSection.Claims]:
        totalClaimables > 0 ? (
          <div className="flex gap-4">
            <Trans>Claims</Trans>
            <Badge>{totalClaimables}</Badge>
          </div>
        ) : (
          <Trans>Claims</Trans>
        ),
    }),
    [positionsCount, renderOrdersTabTitle, totalClaimables]
  );
  const tabsOptions = useMemo(
    () =>
      Object.values(ListSection).map((value) => ({
        value,
        label: tabLabels[value],
      })),
    [tabLabels]
  );

  const handleTabChange = useCallback(
    (section: ListSection) => {
      if (tabsContentTabletRef.current) {
        tabsContentTabletRef.current.scrollIntoView({ behavior: "smooth" });
      }
      setListSection(section);
      startTransition(() => {
        setOrderTypesFilter([]);
        setMarketsDirectionsFilter([]);
        setSelectedOrderKeys([]);
        setSelectedPositionOrderKey(undefined);
      });
    },
    [setListSection, setMarketsDirectionsFilter, setOrderTypesFilter, setSelectedOrderKeys]
  );

  useMeasureComponentMountTime({ metricType: "syntheticsPage", onlyForLocation: "/trade" });

  const { isTablet, isMobile } = useBreakpoints();

  const actions = (
    <div className="ml-auto flex shrink-0 items-center gap-12 px-12 py-8 empty:hidden">
      {listSection === ListSection.Orders && (
        <div className="flex flex-col items-end text-[13px] font-medium empty:hidden">
          {/* Reserves the width of the longest text: a wrap on selection would move the list under the cursor */}
          {!isTablet && ordersCount > 0 && (
            <span aria-hidden className="invisible h-0">
              {switchToCancelText ?? (
                <Plural value={ordersCount > 99 ? 999 : 99} one="Cancel order" other="Cancel # orders" />
              )}
            </span>
          )}
          {cancellableOrderKeys.length > 0 && (
            <BulkCancelExcludedTooltip excludedCount={selectedOrderKeys.length - cancellableOrderKeys.length}>
              <button
                className="text-[13px] font-medium tabular-nums text-typography-secondary hover:text-slate-400"
                disabled={isCancelOrdersProcessing}
                type="button"
                onClick={onCancelSelectedOrders}
              >
                {switchToCancelText ?? (
                  <Plural value={cancellableOrderKeys.length} one="Cancel order" other="Cancel # orders" />
                )}
              </button>
            </BulkCancelExcludedTooltip>
          )}
        </div>
      )}
      {[ListSection.Positions, ListSection.Orders].includes(listSection as ListSection) && (
        <Checkbox
          isChecked={shouldShowPositionLines}
          setIsChecked={setShouldShowPositionLines}
          className={cx("muted chart-positions text-[13px]", { active: shouldShowPositionLines })}
        >
          <span className="font-medium">
            <Trans>Chart positions</Trans>
          </span>
        </Checkbox>
      )}
    </div>
  );

  return (
    <AppPageLayout
      title={t`Trade`}
      header={
        <AppHeader
          leftContent={
            isTablet ? (
              <Link to="/" className="flex items-center gap-5 p-8 max-md:p-[4.5px]">
                <img src={logoIcon} alt={t`GMX logo`} />
                <LogoText className="max-md:hidden" />
              </Link>
            ) : (
              <ChartHeader />
            )
          }
        />
      }
      className="max-lg:pb-40"
      contentClassName="max-w-[none] md:pb-0 md:pt-0"
      pageWrapperClassName="!pl-0 max-lg:!pl-8 max-md:!pl-0"
    >
      {isTablet ? <ChartHeader /> : null}
      <div className="flex gap-8 pt-0 max-lg:flex-col lg:grow">
        <div className="Exchange-left flex grow flex-col gap-8">
          <Chart onOpenChartTPSLModal={onOpenChartTPSLModal} isResizable={!isTablet} />
          {!isTablet && (
            <div className="flex grow flex-col overflow-hidden rounded-8" data-qa="trade-table-large">
              <Tabs
                options={tabsOptions}
                selectedValue={listSection}
                onChange={handleTabChange}
                type="block"
                className="flex-wrap bg-slate-900"
                tabsWrapperClassName="!w-auto overflow-x-auto scrollbar-hide"
                qa="exchange-list-tabs"
                rightContent={actions}
              />

              {listSection === ListSection.Positions && (
                <ErrorBoundary id="SyntheticsPage-PositionList" variant="block">
                  <PositionList
                    showOtherNetworkNotificationsNote
                    onOrdersClick={handlePositionListOrdersClick}
                    onViewPositionHistory={handleViewPositionHistory}
                    onSelectPositionClick={onSelectPositionClick}
                    onClosePositionClick={setClosingPositionKey}
                    openSettings={openSettings}
                    onCancelOrder={onCancelOrder}
                  />
                </ErrorBoundary>
              )}
              {listSection === ListSection.Orders && (
                <ErrorBoundary id="SyntheticsPage-OrderList" variant="block">
                  <OrderList
                    selectedOrdersKeys={selectedOrderKeys}
                    setSelectedOrderKeys={setSelectedOrderKeys}
                    onDeselectAfterCancel={deselectAfterCancel}
                    selectedPositionOrderKey={selectedPositionOrderKey}
                    setSelectedPositionOrderKey={setSelectedPositionOrderKey}
                    marketsDirectionsFilter={marketsDirectionsFilter}
                    setMarketsDirectionsFilter={setMarketsDirectionsFilter}
                    orderTypesFilter={orderTypesFilter}
                    setOrderTypesFilter={setOrderTypesFilter}
                    onCancelSelectedOrders={onCancelSelectedOrders}
                    onSelectOrderClick={onSelectOrderClick}
                  />
                </ErrorBoundary>
              )}
              {listSection === ListSection.Trades && (
                <ErrorBoundary id="SyntheticsPage-TradeHistory" variant="block">
                  <TradeHistory
                    account={historyAccount}
                    viewPositionHistory={viewPositionHistory}
                    onViewPositionHistoryConsumed={handleViewPositionHistoryConsumed}
                  />
                </ErrorBoundary>
              )}
              {listSection === ListSection.Claims && (
                <ErrorBoundary id="SyntheticsPage-Claims" variant="block">
                  <Claims
                    setIsSettling={setIsSettling}
                    isSettling={isSettling}
                    setPendingTxns={setPendingTxns}
                    allowedSlippage={savedAllowedSlippage}
                  />
                </ErrorBoundary>
              )}
            </div>
          )}
        </div>

        {isTablet ? (
          <>
            <div className="absolute">
              <TradeBoxResponsiveContainer />
            </div>
            {showSwapCard && <SwapCard maxLiquidityUsd={swapOutLiquidity} fromToken={fromToken} toToken={toToken} />}
          </>
        ) : (
          <div className="w-[40rem] shrink-0">
            <TradeBoxResponsiveContainer />

            {showSwapCard && (
              <div className="mt-8 flex flex-col gap-12">
                <SwapCard maxLiquidityUsd={swapOutLiquidity} fromToken={fromToken} toToken={toToken} />
              </div>
            )}
          </div>
        )}

        {isTablet && (
          <div
            className="flex w-full flex-col overflow-clip rounded-8"
            data-qa="trade-table-small"
            ref={tabsContentTabletRef}
          >
            <div className="shrink-0 overflow-x-auto scrollbar-hide">
              <Tabs
                options={tabsOptions}
                selectedValue={listSection}
                onChange={handleTabChange}
                type="block"
                className={cx("w-[max(100%,420px)] min-w-min rounded-t-8 bg-slate-900", {
                  "mb-8 rounded-b-8": [ListSection.Positions, ListSection.Orders].includes(listSection as ListSection),
                })}
                regularOptionClassname={cx({
                  "first:rounded-l-8 last:rounded-r-8": [ListSection.Positions, ListSection.Orders].includes(
                    listSection as ListSection
                  ),
                })}
                rightContent={!isMobile ? actions : undefined}
              />
            </div>

            {listSection === ListSection.Positions && (
              <ErrorBoundary id="SyntheticsPage-PositionList-Mobile" variant="block" wrapperClassName="rounded-t-8">
                <PositionList
                  showOtherNetworkNotificationsNote
                  onOrdersClick={handlePositionListOrdersClick}
                  onViewPositionHistory={handleViewPositionHistory}
                  onSelectPositionClick={onSelectPositionClick}
                  onClosePositionClick={setClosingPositionKey}
                  openSettings={openSettings}
                  onCancelOrder={onCancelOrder}
                />
              </ErrorBoundary>
            )}
            {listSection === ListSection.Orders && (
              <ErrorBoundary id="SyntheticsPage-OrderList-Mobile" variant="block" wrapperClassName="rounded-t-8">
                <OrderList
                  selectedOrdersKeys={selectedOrderKeys}
                  setSelectedOrderKeys={setSelectedOrderKeys}
                  onDeselectAfterCancel={deselectAfterCancel}
                  selectedPositionOrderKey={selectedPositionOrderKey}
                  setSelectedPositionOrderKey={setSelectedPositionOrderKey}
                  marketsDirectionsFilter={marketsDirectionsFilter}
                  setMarketsDirectionsFilter={setMarketsDirectionsFilter}
                  orderTypesFilter={orderTypesFilter}
                  setOrderTypesFilter={setOrderTypesFilter}
                  onCancelSelectedOrders={onCancelSelectedOrders}
                  onSelectOrderClick={onSelectOrderClick}
                />
              </ErrorBoundary>
            )}
            {listSection === ListSection.Trades && (
              <ErrorBoundary id="SyntheticsPage-TradeHistory-Mobile" variant="block" wrapperClassName="rounded-t-8">
                <TradeHistory
                  account={historyAccount}
                  viewPositionHistory={viewPositionHistory}
                  onViewPositionHistoryConsumed={handleViewPositionHistoryConsumed}
                />
              </ErrorBoundary>
            )}
            {listSection === ListSection.Claims && (
              <ErrorBoundary id="SyntheticsPage-Claims-Mobile" variant="block" wrapperClassName="rounded-t-8">
                <Claims
                  setIsSettling={setIsSettling}
                  isSettling={isSettling}
                  setPendingTxns={setPendingTxns}
                  allowedSlippage={savedAllowedSlippage}
                />
              </ErrorBoundary>
            )}
          </div>
        )}
      </div>
      {ordersModalState.isVisible && (
        <OrdersModal
          isVisible={ordersModalState.isVisible}
          setIsVisible={handleOrdersModalVisibility}
          position={ordersModalPosition}
          positionKey={ordersModalState.positionKey}
          isLong={ordersModalState.isLong}
          indexToken={ordersModalState.indexToken}
          initialView={ordersModalState.initialView ?? "add"}
          initialTpPriceInput={ordersModalState.initialTpPriceInput}
          initialSlPriceInput={ordersModalState.initialSlPriceInput}
          initialTab={ordersModalState.initialTab}
        />
      )}
      <PositionSeller
        onOpenTpSl={(positionKey) => setOrdersModalState({ isVisible: true, positionKey, initialView: "add" })}
      />
      <PositionEditor />
      <TokenListTesterPanel /> {/* rewards-tester */}
      {shareSuccessTradeAction ? (
        <ShareClosedPosition
          tradeAction={shareSuccessTradeAction}
          isShareModalOpen={isShareSuccessModalOpen}
          setIsShareModalOpen={setIsShareSuccessModalOpen}
          doNotShowAgain={shareSuccessDoNotShowAgain}
          onDoNotShowAgainChange={handleShareSuccessDoNotShowAgainChange}
          onShareAction={handleShareSuccessShareAction}
          shareSource="auto-prompt"
        />
      ) : null}
    </AppPageLayout>
  );
}

function useOrdersControl() {
  const [cancellingOrdersKeys, setCanellingOrdersKeys] = useCancellingOrdersKeysState();
  const [selectedOrderKeysRaw, setSelectedOrderKeysRaw] = useState<string[]>(EMPTY_ARRAY);
  const hasOutdatedUi = useHasOutdatedUi();
  const sendCancelOrdersTxn = useSendCancelOrdersTxn();
  const isCurrentTable = useIsCurrentOrderTxnTarget({
    origin: OrderTxnOrigin.Cancel,
    target: { orderKey: undefined, positionKey: undefined },
    isOpen: true,
  });
  const deselectAfterCancel = useCallback(
    (key?: string) => {
      if (!isCurrentTable()) return;
      setSelectedOrderKeysRaw((current) => {
        if (current !== selectedOrderKeysRaw) return current;
        return key === undefined ? EMPTY_ARRAY : current.filter((k) => k !== key);
      });
    },
    [isCurrentTable, selectedOrderKeysRaw]
  );

  const isCancelOrdersProcessing = cancellingOrdersKeys.length > 0;

  const [marketsDirectionsFilter, setMarketsDirectionsFilter] = useState<MarketFilterLongShortItemData[]>([]);
  const [orderTypesFilter, setOrderTypesFilter] = useState<OrderTypeFilterValue[]>([]);
  const ordersInfoData = useSelector(selectOrdersInfoData);

  const selectedOrderKeys = useMemo(
    () => selectedOrderKeysRaw.filter((key) => getByKey(ordersInfoData, key)),
    [ordersInfoData, selectedOrderKeysRaw]
  );
  const cancellableOrderKeys = useCancellableOrderKeys(selectedOrderKeys);

  const onCancelSelectedOrders = useCallback(
    async function cancelSelectedOrders() {
      if (hasOutdatedUi) {
        helperToast.error(getPageOutdatedError());
        return;
      }
      const orders = cancellableOrderKeys.map((key) => getByKey(ordersInfoData, key)).filter(defined) as OrderInfo[];

      const orderKeys = orders.flatMap(getOrderKeys);
      setCanellingOrdersKeys((p) => uniq(p.concat(orderKeys)));

      try {
        const tx = await sendCancelOrdersTxn({ orders, collateralSymbol: undefined });
        const txnResult = await tx?.wait();
        if (txnResult?.status === "success") {
          deselectAfterCancel();
        }
      } catch (error) {
        reportHandledRejection("syntheticsPage.cancelSelected")(error);
      } finally {
        setCanellingOrdersKeys((p) => p.filter((e) => !orderKeys.includes(e)));
      }
    },
    [
      deselectAfterCancel,
      hasOutdatedUi,
      ordersInfoData,
      cancellableOrderKeys,
      sendCancelOrdersTxn,
      setCanellingOrdersKeys,
    ]
  );

  const onCancelOrder = useCallback(
    async function cancelOrder(key: string) {
      if (hasOutdatedUi) {
        helperToast.error(getPageOutdatedError());
        return;
      }
      const order = getByKey(ordersInfoData, key);
      if (!order) return;

      const orderKeys = getOrderKeys(order);

      setCanellingOrdersKeys((p) => uniq(p.concat(orderKeys)));

      try {
        await sendCancelOrdersTxn({
          orders: [order],
          collateralSymbol: order.initialCollateralToken.symbol,
          onDeselect: () => deselectAfterCancel(key),
        });
      } catch (error) {
        reportHandledRejection("syntheticsPage.cancel")(error);
      } finally {
        setCanellingOrdersKeys((prev) => prev.filter((k) => !orderKeys.includes(k)));
      }
    },
    [deselectAfterCancel, hasOutdatedUi, ordersInfoData, sendCancelOrdersTxn, setCanellingOrdersKeys]
  );

  return {
    isCancelOrdersProcessing,
    onCancelSelectedOrders,
    onCancelOrder,
    selectedOrderKeys,
    cancellableOrderKeys,
    deselectAfterCancel,
    setSelectedOrderKeys: setSelectedOrderKeysRaw,
    marketsDirectionsFilter,
    setMarketsDirectionsFilter,
    orderTypesFilter,
    setOrderTypesFilter,
  };
}

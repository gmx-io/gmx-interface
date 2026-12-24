import { Trans } from "@lingui/macro";
import { memo, useCallback, useMemo, useState } from "react";
import { useAsyncFn, useMedia } from "react-use";

import { useIsPositionsLoading, usePositionsInfoData } from "context/SyntheticsStateContext/hooks/globalsHooks";
import { usePositionEditorPositionState } from "context/SyntheticsStateContext/hooks/positionEditorHooks";
import {
  selectChainId,
  selectPositionsInfoError,
  selectRefetchPositions,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import { selectPositionsInfoDataSortedByMarket } from "context/SyntheticsStateContext/selectors/positionsSelectors";
import { selectShowPnlAfterFees } from "context/SyntheticsStateContext/selectors/settingsSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { PositionInfo } from "domain/synthetics/positions";
import type { PositionsLifecycleFees } from "domain/synthetics/positions/lifetimeFees";
import { usePositionsLifecycleFees } from "domain/synthetics/positions/usePositionsLifecycleFees";
import { TradeMode } from "domain/synthetics/trade";
import { useChainId } from "lib/chains";
import { getByKey } from "lib/objects";
import { userAnalytics } from "lib/userAnalytics";
import { SharePositionClickEvent } from "lib/userAnalytics/types";
import useWallet from "lib/wallets/useWallet";

import { AlertInfo } from "components/AlertInfo/AlertInfo";
import Button from "components/Button/Button";
import { EmptyTableContent } from "components/EmptyTableContent/EmptyTableContent";
import { OrderEditorContainer } from "components/OrderEditorContainer/OrderEditorContainer";
import { PositionItem } from "components/PositionItem/PositionItem";
import PositionShare from "components/PositionShare/PositionShare";
import { OtherNetworkNotificationsNote } from "components/PwaInstall/OtherNetworkNotificationsNote";
import { Sorter, useSorterHandlers } from "components/Sorter/Sorter";
import { Table, TableTh, TableTheadTr } from "components/Table/Table";
import { TableScrollFadeContainer } from "components/TableScrollFade/TableScrollFade";

import { type PositionSortField, sortPositionsByField } from "./sortPositionsByField";
import { SymbolSortDropdown } from "./SymbolSortDropdown";

type Props = {
  /** The trade page shows a note when notifications are on and the network is not Arbitrum. */
  showOtherNetworkNotificationsNote?: boolean;
  onSelectPositionClick: (key: string, tradeMode?: TradeMode, showCurtain?: boolean) => void;
  onClosePositionClick: (key: string) => void;
  onOrdersClick: (positionKey: string, orderKey: string | undefined) => void;
  onViewPositionHistory?: (
    position: Pick<PositionInfo, "contractKey" | "increasedAtTime" | "tradeId" | "updatedAtSlot">
  ) => void;
  onCancelOrder: (key: string) => void;
  openSettings: () => void;
  hideActions?: boolean;
  hideOrderActions?: boolean;
};

export function PositionList(p: Props) {
  const {
    onClosePositionClick,
    onOrdersClick,
    onViewPositionHistory,
    onSelectPositionClick,
    onCancelOrder,
    hideActions,
    hideOrderActions,
  } = p;
  const positionsInfoData = usePositionsInfoData();
  const chainId = useSelector(selectChainId);
  // The Arbitrum-only notifications note needs the selected network: chainId stays on Arbitrum while Solana is selected.
  const { networkId } = useChainId();
  const showPnlAfterFees = useSelector(selectShowPnlAfterFees);
  const [isPositionShareModalOpen, setIsPositionShareModalOpen] = useState(false);
  const [positionToShareKey, setPositionToShareKey] = useState<string>();
  const positionToShare = getByKey(positionsInfoData, positionToShareKey);
  const defaultPositions = useSelector(selectPositionsInfoDataSortedByMarket);
  const { orderBy, direction, getSorterProps } = useSorterHandlers<PositionSortField>("position-list");

  const positions = useMemo(
    () => sortPositionsByField(defaultPositions, orderBy, direction, showPnlAfterFees),
    [defaultPositions, orderBy, direction, showPnlAfterFees]
  );
  const lifecycleFees = usePositionsLifecycleFees(chainId, positions);

  const handleSharePositionClick = useCallback((positionKey: string) => {
    userAnalytics.pushEvent<SharePositionClickEvent>({
      event: "SharePositionAction",
      data: {
        action: "SharePositionClick",
      },
    });
    setPositionToShareKey(positionKey);
    setIsPositionShareModalOpen(true);
  }, []);
  const [, setEditingPositionKey] = usePositionEditorPositionState();
  const isLoading = useIsPositionsLoading();
  const positionsInfoError = useSelector(selectPositionsInfoError);
  const refetchPositions = useSelector(selectRefetchPositions);
  const [{ loading: isRetrying }, retryPositions] = useAsyncFn(async () => {
    await refetchPositions?.();
  }, [refetchPositions]);
  const retryButton = refetchPositions && (
    <Button variant="link" onClick={retryPositions} disabled={isRetrying}>
      <Trans>Retry</Trans>
    </Button>
  );
  const hasCachedPositions = Object.keys(positionsInfoData ?? {}).length > 0;
  const positionsEmptyText =
    positionsInfoError && !hasCachedPositions ? (
      <>
        <Trans>Could not load open positions</Trans>
        {retryButton}
      </>
    ) : (
      <Trans>No open positions</Trans>
    );
  const isMobile = useMedia("(max-width: 1024px)");

  return (
    <div className="flex grow flex-col">
      {positionsInfoError && hasCachedPositions && (
        <AlertInfo type="warning" compact textColor="text-warning-text">
          <Trans>Could not refresh open positions. This list may be out of date.</Trans>
          {retryButton}
        </AlertInfo>
      )}
      {p.showOtherNetworkNotificationsNote ? (
        <OtherNetworkNotificationsNote networkId={networkId} hasPositions={positions.length > 0} isMobile={isMobile} />
      ) : null}
      {isMobile && (
        <>
          <EmptyTableContent isLoading={isLoading} isEmpty={positions.length === 0} emptyText={positionsEmptyText} />
          <div className="grid grid-cols-1 gap-8 min-[800px]:grid-cols-2">
            {!isLoading &&
              positions.map((position) => (
                <PositionItemWrapper
                  key={position.key}
                  position={position}
                  lifecycleFees={lifecycleFees}
                  onEditCollateralClick={setEditingPositionKey}
                  onClosePositionClick={onClosePositionClick}
                  onOrdersClick={onOrdersClick}
                  onSelectPositionClick={onSelectPositionClick}
                  isLarge={false}
                  onViewPositionHistory={onViewPositionHistory}
                  onShareClick={handleSharePositionClick}
                  hideActions={hideActions}
                  hideOrderActions={hideOrderActions}
                  onCancelOrder={onCancelOrder}
                />
              ))}
          </div>
        </>
      )}

      {!isMobile && (
        <TableScrollFadeContainer
          disableScrollFade={positions.length === 0}
          hideControls
          className="flex grow flex-col bg-slate-900"
        >
          {/* Without the TP/SL and action columns, 1060px is enough for every header in every language */}
          <Table className={hideActions ? "!w-[max(100%,1060px)] table-fixed" : "!w-[max(100%,1260px)] table-fixed"}>
            <thead className="text-body-medium">
              <TableTheadTr>
                <TableTh className="w-[13%]">
                  <SymbolSortDropdown {...getSorterProps("symbol")} />
                </TableTh>
                <TableTh className="w-[11%]">
                  <Sorter {...getSorterProps("size")} showOnHover>
                    <Trans>SIZE</Trans>
                  </Sorter>
                </TableTh>
                <TableTh className="w-[14%]">
                  <Sorter {...getSorterProps("netValue")} showOnHover>
                    <Trans>NET VALUE</Trans>
                  </Sorter>
                </TableTh>
                <TableTh className="w-[10.5%]">
                  <Sorter {...getSorterProps("collateral")} showOnHover>
                    <Trans>MARGIN</Trans>
                  </Sorter>
                </TableTh>
                <TableTh className="w-[11%]">
                  <Sorter {...getSorterProps("entryPrice")} showOnHover>
                    <Trans>ENTRY PRICE</Trans>
                  </Sorter>
                </TableTh>
                <TableTh className="w-[9%]">
                  <Sorter {...getSorterProps("markPrice")} showOnHover>
                    <Trans>MARK PRICE</Trans>
                  </Sorter>
                </TableTh>
                <TableTh className="w-[13%]">
                  <Sorter {...getSorterProps("liqPrice")} showOnHover>
                    <Trans>LIQUIDATION PRICE</Trans>
                  </Sorter>
                </TableTh>
                {!hideActions && (
                  <TableTh className="w-[8%] text-left">
                    <Trans>TP/SL</Trans>
                  </TableTh>
                )}
                {!p.hideActions && <TableTh className="PositionItem-actions-cell w-[10.5%]" />}
              </TableTheadTr>
            </thead>
            <tbody>
              {!isLoading &&
                positions.map((position) => (
                  <PositionItemWrapper
                    key={position.key}
                    position={position}
                    lifecycleFees={lifecycleFees}
                    onEditCollateralClick={setEditingPositionKey}
                    onClosePositionClick={onClosePositionClick}
                    onOrdersClick={onOrdersClick}
                    onSelectPositionClick={onSelectPositionClick}
                    isLarge
                    onViewPositionHistory={onViewPositionHistory}
                    onShareClick={handleSharePositionClick}
                    hideActions={hideActions}
                    hideOrderActions={hideOrderActions}
                    onCancelOrder={onCancelOrder}
                  />
                ))}
            </tbody>
          </Table>

          <EmptyTableContent isLoading={isLoading} isEmpty={positions.length === 0} emptyText={positionsEmptyText} />
        </TableScrollFadeContainer>
      )}
      {positionToShare && (
        <PositionShare
          key={positionToShare.key}
          pnlAfterFeesUsd={showPnlAfterFees ? positionToShare.pnlAfterAllFees : positionToShare.pnl}
          setIsPositionShareModalOpen={setIsPositionShareModalOpen}
          isPositionShareModalOpen={isPositionShareModalOpen}
          entryPrice={positionToShare.entryPrice}
          indexToken={positionToShare.indexToken}
          isLong={positionToShare.isLong}
          leverageWithoutPnl={positionToShare.leverageWithoutPnl}
          leverageWithPnl={positionToShare.leverageWithPnl}
          markPrice={positionToShare.markPrice}
          account={positionToShare.account}
          pnlAfterFeesPercentage={
            showPnlAfterFees ? positionToShare.pnlAfterAllFeesPercentage : positionToShare.pnlPercentage
          }
          chainId={chainId}
          shareSource="positions-list"
        />
      )}
      <OrderEditorContainer />
    </div>
  );
}

const PositionItemWrapper = memo(
  ({
    position,
    lifecycleFees,
    hideActions,
    isLarge,
    onClosePositionClick,
    onEditCollateralClick,
    onOrdersClick,
    onViewPositionHistory,
    onSelectPositionClick,
    onShareClick,
    onCancelOrder,
    hideOrderActions,
  }: {
    position: PositionInfo;
    lifecycleFees: PositionsLifecycleFees | undefined;
    onEditCollateralClick: (positionKey: string) => void;
    onClosePositionClick: (positionKey: string) => void;
    onOrdersClick: (positionKey: string, orderKey: string | undefined) => void;
    onViewPositionHistory?: Props["onViewPositionHistory"];
    onSelectPositionClick: (positionKey: string, tradeMode: TradeMode | undefined, showCurtain?: boolean) => void;
    isLarge: boolean;
    onShareClick: (positionKey: string) => void;
    hideActions: boolean | undefined;
    onCancelOrder: (orderKey: string) => void;
    hideOrderActions: boolean | undefined;
  }) => {
    const { account } = useWallet();
    const showPnlAfterFees = useSelector(selectShowPnlAfterFees);
    const handleEditCollateralClick = useCallback(
      () => onEditCollateralClick(position.key),
      [onEditCollateralClick, position.key]
    );
    const handleClosePositionClick = useCallback(
      () => onClosePositionClick(position.key),
      [onClosePositionClick, position.key]
    );

    const handleSelectPositionClick = useCallback(
      (tradeMode?: TradeMode, showCurtain?: boolean) => onSelectPositionClick(position.key, tradeMode, showCurtain),
      [onSelectPositionClick, position.key]
    );
    const handleShareClick = useCallback(() => onShareClick(position.key), [onShareClick, position.key]);
    const handleCancelOrder = useCallback((orderKey: string) => onCancelOrder(orderKey), [onCancelOrder]);
    const handleOrdersClick = useCallback(
      (orderKey: string | undefined) => {
        onOrdersClick(position.key, orderKey);
      },
      [onOrdersClick, position.key]
    );
    const handleViewPositionHistory = useCallback(
      () =>
        onViewPositionHistory?.({
          contractKey: position.contractKey,
          increasedAtTime: position.increasedAtTime,
          tradeId: position.tradeId,
          updatedAtSlot: position.updatedAtSlot,
        }),
      [onViewPositionHistory, position.contractKey, position.increasedAtTime, position.tradeId, position.updatedAtSlot]
    );

    const isPositionOwner = account === position.account;

    return (
      <PositionItem
        position={position}
        lifecycleFees={lifecycleFees}
        onEditCollateralClick={handleEditCollateralClick}
        onClosePositionClick={handleClosePositionClick}
        onOrdersClick={handleOrdersClick}
        onSelectPositionClick={handleSelectPositionClick}
        showPnlAfterFees={showPnlAfterFees}
        isLarge={isLarge}
        hideActions={hideActions}
        hideOrderActions={hideOrderActions}
        onCancelOrder={handleCancelOrder}
        onShareClick={isPositionOwner ? handleShareClick : undefined}
        onViewPositionHistory={onViewPositionHistory ? handleViewPositionHistory : undefined}
      />
    );
  }
);

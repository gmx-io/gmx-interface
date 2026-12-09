import { Trans, t } from "@lingui/macro";
import cx from "classnames";
import { ReactNode, memo, useCallback, useEffect, useMemo, useState } from "react";

import type { SortDirection } from "context/SorterContext/types";
import { useTokenInfo } from "context/SyntheticsStateContext/hooks/globalsHooks";
import {
  useLeaderboardChainId,
  useLeaderboardIsCompetition,
} from "context/SyntheticsStateContext/hooks/leaderboardHooks";
import { useMarketInfo } from "context/SyntheticsStateContext/hooks/marketHooks";
import {
  makeSelectPositionConstants,
  selectUserReferralInfo,
} from "context/SyntheticsStateContext/selectors/globalSelectors";
import { makeSelectMarketPriceDecimals } from "context/SyntheticsStateContext/selectors/statsSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { LeaderboardPosition, RemoteData } from "domain/synthetics/leaderboard";
import { MIN_COLLATERAL_USD_IN_LEADERBOARD } from "domain/synthetics/leaderboard/constants";
import { getMarketIndexName, getMarketPoolName } from "domain/synthetics/markets";
import { getLiquidationPrice } from "domain/synthetics/positions";
import { useDebounce } from "lib/debounce/useDebounce";
import { useLocalStorageSerializeKey } from "lib/localStorage";
import { calculateDisplayDecimals, formatUsd } from "lib/numbers";

import AddressView from "components/AddressView/AddressView";
import { AmountWithUsdBalance } from "components/AmountWithUsd/AmountWithUsd";
import { EmptyTableContent } from "components/EmptyTableContent/EmptyTableContent";
import { LeverageValue } from "components/NumericValue/LeverageValue";
import { NumericValue } from "components/NumericValue/NumericValue";
import { UsdValue } from "components/NumericValue/UsdValue";
import { BottomTablePagination } from "components/Pagination/BottomTablePagination";
import { TopPositionsSkeleton } from "components/Skeleton/Skeleton";
import { Sorter, useSorterHandlers } from "components/Sorter/Sorter";
import { TableTd, TableTh, TableTheadTr, TableTr } from "components/Table/Table";
import {
  MarketFilterLongShort,
  MarketFilterLongShortItemData,
} from "components/TableMarketFilter/MarketFilterLongShort";
import { TableScrollFadeContainer } from "components/TableScrollFade/TableScrollFade";
import TokenIcon from "components/TokenIcon/TokenIcon";
import StandardTooltip, { type StandardTooltipPosition } from "components/Tooltip/StandardTooltip";
import { TooltipContent, TooltipDivider, TooltipRow, TooltipRows } from "components/Tooltip/TooltipBlocks";

import { filterLeaderboardPositions } from "./leaderboardPositionFilters";
import { formatDeltaUsdSignedParts, getSignedValueClassName } from "./shared";

function getWinnerRankClassname(rank: number | null) {
  if (rank === null) return undefined;
  if (rank <= 3) return `LeaderboardRank-${rank}`;

  return undefined;
}

type LeaderboardPositionField = keyof LeaderboardPosition;

const PER_PAGE = 20;
const LEADERBOARD_POSITION_FILTER_DIRECTIONS = ["long", "short"] as const;

export function LeaderboardPositionsTable({
  positions,
  searchAddress,
}: {
  positions: RemoteData<LeaderboardPosition>;
  searchAddress: string | undefined;
}) {
  const { isLoading, data } = positions;
  const [page, setPage] = useState(1);
  const [positionFilters, setPositionFilters] = useState<MarketFilterLongShortItemData[]>([]);
  const chainId = useLeaderboardChainId();
  const availableMarketAddresses = useMemo(() => Array.from(new Set(data.map((position) => position.market))), [data]);
  const { orderBy, direction, getSorterProps } = useSorterHandlers<LeaderboardPositionField>(
    "leaderboard-positions-table",
    {
      orderBy: "qualifyingPnl",
      direction: "desc",
    }
  );
  const term = useDebounce(searchAddress, 300);

  useEffect(() => {
    setPage(1);
  }, [term]);

  useEffect(() => {
    setPositionFilters((current) => (current.length ? [] : current));
    setPage(1);
  }, [chainId]);

  const handlePositionFiltersChange = useCallback((nextPositionFilters: MarketFilterLongShortItemData[]) => {
    setPositionFilters(nextPositionFilters);
    setPage(1);
  }, []);

  const sorted = useMemo(() => {
    return [...data].sort((a, b) => {
      let key = orderBy;
      if (key === "unspecified" || direction === "unspecified") {
        key = "qualifyingPnl";
      }

      const directionMultiplier = direction === "asc" ? -1 : 1;

      if (typeof a[key] === "bigint" && typeof b[key] === "bigint") {
        return directionMultiplier * ((a[key] as bigint) > (b[key] as bigint) ? -1 : 1);
      } else if (typeof a[key] === "number" && typeof b[key] === "number") {
        return directionMultiplier * (a[key] > b[key] ? -1 : 1);
      } else {
        return 1;
      }
    });
  }, [data, direction, orderBy]);

  const positionFilteredStats = useMemo(
    () => filterLeaderboardPositions(sorted, positionFilters),
    [positionFilters, sorted]
  );

  const filteredStats = useMemo(() => {
    const q = term.toLowerCase().trim();
    return positionFilteredStats.filter((a) => a.account.toLowerCase().indexOf(q) >= 0);
  }, [positionFilteredStats, term]);

  const indexFrom = (page - 1) * PER_PAGE;
  const rowsData = useMemo(
    () =>
      filteredStats.slice(indexFrom, indexFrom + PER_PAGE).map((position) => ({
        position,
        rank: position.rank,
      })),
    [filteredStats, indexFrom]
  );

  const pageCount = Math.ceil(filteredStats.length / PER_PAGE);
  const isEmpty = !isLoading && !rowsData.length;

  const content = isLoading ? (
    <TopPositionsSkeleton count={PER_PAGE} />
  ) : isEmpty ? null : (
    <>
      {rowsData.map(({ position: position, rank }) => {
        return <TableRow key={position.key} position={position} rank={rank} />;
      })}
      {rowsData.length < PER_PAGE && <TopPositionsSkeleton invisible count={PER_PAGE - rowsData.length} />}
    </>
  );

  return (
    <div className="rounded-b-8 bg-slate-900">
      <TableScrollFadeContainer>
        <table className="w-full min-w-[1050px] table-fixed">
          <thead>
            <TableTheadTr className="text-body-medium">
              <TableHeaderCell
                title={t`RANK`}
                width={9.5}
                tooltip={
                  <Trans>
                    Only positions with over{" "}
                    {formatUsd(MIN_COLLATERAL_USD_IN_LEADERBOARD, {
                      displayDecimals: 0,
                    })}{" "}
                    in capital used are ranked.
                    <br />
                    <br />
                    The capital used is calculated as the highest value of [
                    <i>sum of margin of open positions - realized PnL + period start pending PnL</i>].
                  </Trans>
                }
                tooltipPosition="bottom-start"
              />
              <TableHeaderCell title={t`ADDRESS`} width={17.5} tooltipPosition="bottom-end" />
              <TableHeaderCell
                {...getSorterProps("qualifyingPnl")}
                title={t`PNL ($)`}
                width={12}
                tooltip={t`Total realized and unrealized PnL for the period. Includes price impact and fees.`}
                tooltipPosition="bottom-end"
              />
              <TableTh className="w-[14.5%]">
                <MarketFilterLongShort
                  label={t`POSITION`}
                  allowedDirections={LEADERBOARD_POSITION_FILTER_DIRECTIONS}
                  availableMarketAddresses={availableMarketAddresses}
                  value={positionFilters}
                  onChange={handlePositionFiltersChange}
                />
              </TableTh>
              <TableHeaderCell {...getSorterProps("entryPrice")} title={t`ENTRY PRICE`} width={13} />
              <TableHeaderCell {...getSorterProps("sizeInUsd")} title={t`SIZE`} width={11} />
              <TableHeaderCell {...getSorterProps("leverage")} title={t`LEV.`} width={7} />
              <TableHeaderCell title={t`LIQUIDATION PRICE`} width={15.5} />
            </TableTheadTr>
          </thead>
          <tbody>{content}</tbody>
        </table>
      </TableScrollFadeContainer>
      <EmptyTableContent isLoading={false} isEmpty={isEmpty} emptyText={<Trans>No results found</Trans>} />
      <BottomTablePagination page={page} pageCount={pageCount} onPageChange={setPage} />
    </div>
  );
}

const TableHeaderCell = memo(
  ({
    breakpoint,
    title,
    direction,
    onChange,
    tooltip,
    tooltipPosition,
    width,
  }: {
    title: string;
    tooltip?: ReactNode;
    tooltipPosition?: StandardTooltipPosition;
    onChange?: (direction: SortDirection) => void;
    width?: number | ((breakpoint?: string) => number);
    breakpoint?: string;
    direction?: SortDirection;
  }) => {
    const style =
      width !== undefined
        ? {
            width: `${typeof width === "function" ? width(breakpoint) : width}%`,
          }
        : undefined;

    const isSortable = onChange !== undefined;

    if (isSortable) {
      return (
        <TableTh style={style}>
          <Sorter direction={direction!} onChange={onChange}>
            {tooltip ? (
              <StandardTooltip
                handle={<span>{title}</span>}
                position={tooltipPosition || "bottom"}
                content={tooltip}
                variant="iconStroke"
              />
            ) : (
              <span>{title}</span>
            )}
          </Sorter>
        </TableTh>
      );
    }

    return (
      <TableTh style={style}>
        {tooltip ? (
          <StandardTooltip
            handle={<span>{title}</span>}
            position={tooltipPosition || "bottom"}
            content={tooltip}
            variant="iconStroke"
          />
        ) : (
          <span>{title}</span>
        )}
      </TableTh>
    );
  }
);

const TableRow = memo(({ position, rank }: { position: LeaderboardPosition; rank: number | null }) => {
  const renderPnlTooltipContent = useCallback(() => <LeaderboardPnlTooltipContent position={position} />, [position]);
  const { minCollateralUsd } = useSelector(makeSelectPositionConstants(position.market));
  const userReferralInfo = useSelector(selectUserReferralInfo);

  const collateralToken = useTokenInfo(position.collateralToken);
  const marketInfo = useMarketInfo(position.market);
  const indexToken = marketInfo?.indexToken;

  const liquidationPrice = useMemo(() => {
    if (!collateralToken || !marketInfo || minCollateralUsd === undefined) return undefined;

    return getLiquidationPrice({
      marketInfo,
      collateralToken,
      sizeInUsd: position.sizeInUsd,
      sizeInTokens: position.sizeInTokens,
      collateralUsd: position.collateralUsd,
      collateralAmount: position.collateralAmount,
      minCollateralUsd,
      pendingImpactAmount: 0n,
      pendingBorrowingFeesUsd: position.unrealizedFees - position.closingFeeUsd,
      pendingFundingFeesUsd: 0n,
      isLong: position.isLong,
      userReferralInfo,
      // other traders' pro tiers aren't loaded, and the viewer's tier isn't theirs
      proDiscountFactor: undefined,
    });
  }, [
    collateralToken,
    marketInfo,
    minCollateralUsd,
    position.closingFeeUsd,
    position.collateralAmount,
    position.collateralUsd,
    position.isLong,
    position.sizeInTokens,
    position.sizeInUsd,
    position.unrealizedFees,
    userReferralInfo,
  ]);

  const marketDecimals = useSelector(makeSelectMarketPriceDecimals(marketInfo?.indexTokenAddress));

  const indexName = marketInfo ? getMarketIndexName(marketInfo) : "";
  const poolName = marketInfo ? getMarketPoolName(marketInfo) : "";

  const renderPositionTooltip = useCallback(() => {
    return (
      <>
        <div className="mr-5 inline-flex items-start leading-1">
          <span>{indexName}</span>
          <span className="subtext">[{poolName}]</span>
        </div>
        <span className={cx(position.isLong ? "positive" : "negative")}>{position.isLong ? t`Long` : t`Short`}</span>
      </>
    );
  }, [indexName, poolName, position.isLong]);

  const renderSizeTooltip = useCallback(() => {
    return (
      <TooltipRow
        label={t`Margin`}
        value={
          <AmountWithUsdBalance
            amount={position.collateralAmount}
            decimals={collateralToken?.decimals ?? 0}
            symbol={collateralToken?.symbol}
            usd={position.collateralUsd}
            isStable={collateralToken?.isStable}
          />
        }
      />
    );
  }, [collateralToken, position.collateralAmount, position.collateralUsd]);

  const renderNaLiquidationTooltip = useCallback(() => t`No liquidation price. Margin covers any losses.`, []);

  const renderLiquidationTooltip = useCallback(() => {
    const markPrice = indexToken?.prices.maxPrice;
    const shouldRenderPriceChangeToLiq = markPrice !== undefined && liquidationPrice !== undefined;
    return (
      <TooltipRows>
        <TooltipRow
          label={t`Mark price`}
          value={
            <UsdValue
              usd={markPrice}
              displayDecimals={calculateDisplayDecimals(markPrice, undefined, marketInfo?.indexToken.visualMultiplier)}
              visualMultiplier={marketInfo?.indexToken.visualMultiplier}
            />
          }
        />
        {shouldRenderPriceChangeToLiq && (
          <TooltipRow
            label={t`Price change to liquidation`}
            value={
              <UsdValue
                usd={liquidationPrice - markPrice}
                maxThreshold="1000000"
                displayDecimals={calculateDisplayDecimals(
                  markPrice,
                  undefined,
                  marketInfo?.indexToken.visualMultiplier
                )}
                visualMultiplier={marketInfo?.indexToken.visualMultiplier}
              />
            }
          />
        )}
      </TooltipRows>
    );
  }, [indexToken?.prices.maxPrice, liquidationPrice, marketInfo?.indexToken.visualMultiplier]);

  return (
    <TableTr hoverable={true} key={position.key}>
      <TableTd className="relative">
        <span className={cx("numbers", getWinnerRankClassname(rank))}>
          <RankInfo rank={rank} hasSomeCapital />
        </span>
      </TableTd>
      <TableTd>
        <div className="flex [&_.AddressView]:flex">
          <AddressView size={20} address={position.account} breakpoint="XL" />
        </div>
      </TableTd>
      <TableTd>
        <StandardTooltip
          handle={<NumericValue parts={formatDeltaUsdSignedParts(position.qualifyingPnl)} className="numbers" />}
          handleClassName={getSignedValueClassName(position.qualifyingPnl)}
          position="bottom"
          renderContent={renderPnlTooltipContent}
        />
      </TableTd>
      <TableTd>
        {/* The icon sits outside the tooltip handle, so the dotted line starts under the market name */}
        <div className="flex items-center">
          {indexToken ? (
            <TokenIcon className="PositionList-token-icon" symbol={indexToken.symbol} displaySize={20} />
          ) : null}
          <StandardTooltip
            handle={
              <span>
                <span>
                  {marketInfo ? getMarketIndexName({ indexToken: marketInfo?.indexToken, isSpotOnly: false }) : null}
                </span>

                <span className={cx("TopPositionsDirection", position.isLong ? "positive" : "negative")}>
                  {position.isLong ? t`Long` : t`Short`}
                </span>
              </span>
            }
            position="bottom"
            renderContent={renderPositionTooltip}
          />
        </div>
      </TableTd>
      <TableTd className="numbers">
        <UsdValue
          usd={position.entryPrice}
          displayDecimals={marketDecimals}
          visualMultiplier={marketInfo?.indexToken.visualMultiplier}
        />
      </TableTd>
      <TableTd>
        <StandardTooltip
          handle={<UsdValue usd={position.sizeInUsd} className="numbers" />}
          position="bottom-end"
          renderContent={renderSizeTooltip}
        />
      </TableTd>
      <TableTd className="numbers">
        <LeverageValue leverage={position.leverage} />
      </TableTd>
      <TableTd className="text-right">
        {liquidationPrice ? (
          <StandardTooltip
            position="bottom-end"
            renderContent={renderLiquidationTooltip}
            handle={
              <UsdValue
                usd={liquidationPrice}
                maxThreshold="1000000"
                displayDecimals={marketDecimals}
                visualMultiplier={marketInfo?.indexToken.visualMultiplier}
                className="numbers"
              />
            }
          />
        ) : (
          <StandardTooltip
            position="bottom-end"
            renderContent={renderNaLiquidationTooltip}
            handle={t`N/A`}
            handleClassName="numbers"
          />
        )}
      </TableTd>
    </TableTr>
  );
});

const RankInfo = memo(({ rank, hasSomeCapital }: { rank: number | null; hasSomeCapital: boolean }) => {
  const isCompetition = useLeaderboardIsCompetition();

  const message = useMemo(() => {
    if (rank !== null) return null;

    let msg = t`You have not traded during the selected period`;
    if (hasSomeCapital)
      msg = t`Minimum capital used of ${formatUsd(MIN_COLLATERAL_USD_IN_LEADERBOARD, {
        displayDecimals: 0,
      })} required to qualify for rankings`;
    else if (isCompetition) msg = t`No eligible trades during the competition window`;
    return msg;
  }, [hasSomeCapital, isCompetition, rank]);
  const tooltipContent = useCallback(() => message, [message]);

  if (rank === null)
    return (
      <StandardTooltip handleClassName="text-typography-secondary" handle={t`N/A`} renderContent={tooltipContent} />
    );

  return <span className="font-medium text-typography-secondary numbers">{rank}</span>;
});

const LeaderboardPnlTooltipContent = memo(({ position }: { position: LeaderboardPosition }) => {
  const [isPnlAfterFees] = useLocalStorageSerializeKey("leaderboardPnlAfterFees", true);
  const realizedFees = useMemo(() => position.realizedFees * -1n, [position.realizedFees]);
  const realizedPnl = useMemo(
    () => (isPnlAfterFees ? position.realizedPnl + realizedFees + position.realizedPriceImpact : position.realizedPnl),
    [position.realizedPnl, position.realizedPriceImpact, isPnlAfterFees, realizedFees]
  );

  const unrealizedFees = useMemo(() => position.unrealizedFees * -1n, [position.unrealizedFees]);
  const unrealizedPnl = useMemo(
    () => (isPnlAfterFees ? position.unrealizedPnl + unrealizedFees : position.unrealizedPnl),
    [position.unrealizedPnl, isPnlAfterFees, unrealizedFees]
  );

  return (
    <TooltipContent>
      <TooltipRows>
        <TooltipRow
          label={t`Realized PnL`}
          value={<NumericValue parts={formatDeltaUsdSignedParts(realizedPnl)} />}
          valueClassName={getSignedValueClassName(realizedPnl)}
        />
        <TooltipRow
          label={t`Unrealized PnL`}
          value={<NumericValue parts={formatDeltaUsdSignedParts(unrealizedPnl)} />}
          valueClassName={getSignedValueClassName(unrealizedPnl)}
        />
      </TooltipRows>
      {!isPnlAfterFees && (
        <>
          <TooltipDivider />
          <TooltipRows>
            <TooltipRow
              label={t`Realized fees`}
              value={<NumericValue parts={formatDeltaUsdSignedParts(realizedFees)} />}
              valueClassName={getSignedValueClassName(realizedFees)}
            />
            <TooltipRow
              label={t`Unrealized fees`}
              value={<NumericValue parts={formatDeltaUsdSignedParts(unrealizedFees)} />}
              valueClassName={getSignedValueClassName(unrealizedFees)}
            />
          </TooltipRows>
          <TooltipDivider />
          <TooltipRow
            label={t`Realized price impact`}
            value={<NumericValue parts={formatDeltaUsdSignedParts(position.realizedPriceImpact)} />}
            valueClassName={getSignedValueClassName(position.realizedPriceImpact)}
          />
        </>
      )}
    </TooltipContent>
  );
});

import { MessageDescriptor } from "@lingui/core";
import { msg, t } from "@lingui/macro";
import { useLingui } from "@lingui/react";
import cx from "classnames";
import React, { useCallback, useMemo } from "react";

import { getExplorerUrl } from "config/chains";
import { selectChainId } from "context/SyntheticsStateContext/selectors/globalSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { ClaimFundingFeeAction, ClaimType } from "domain/synthetics/claimHistory";
import { getMarketIndexName, getMarketPoolName } from "domain/synthetics/markets";

import { AmountWithUsdBalance } from "components/AmountWithUsd/AmountWithUsd";
import ExternalLink from "components/ExternalLink/ExternalLink";
import { MarketWithDirectionLabel } from "components/MarketWithDirectionLabel/MarketWithDirectionLabel";
import { NumericValue } from "components/NumericValue/NumericValue";
import { TableTd, TableTr } from "components/Table/Table";
import TokenIcon from "components/TokenIcon/TokenIcon";
import StandardTooltip from "components/Tooltip/StandardTooltip";
import { TooltipContent, TooltipRow, TooltipText, TooltipTitle } from "components/Tooltip/TooltipBlocks";
import {
  formatTradeActionTimestamp,
  formatTradeActionTimestampUTC,
} from "components/TradeHistory/TradeHistoryRow/utils/shared";

import NewLink20ReactComponent from "img/ic_new_link_20.svg?react";

import { getFormattedTotalClaimAction } from "./getFormattedTotalClaimAction";

export type ClaimFundingFeesHistoryRowProps = {
  claimAction: ClaimFundingFeeAction;
};

export const claimFundingFeeEventTitles: Record<ClaimFundingFeeAction["eventName"], MessageDescriptor> = {
  [ClaimType.SettleFundingFeeCancelled]: msg`Failed settlement of funding fees`,
  [ClaimType.SettleFundingFeeCreated]: msg`Requested settlement of funding fees`,
  [ClaimType.SettleFundingFeeExecuted]: msg`Settled funding fees`,
};

export function ClaimFundingFeesHistoryRow({ claimAction }: ClaimFundingFeesHistoryRowProps) {
  const chainId = useSelector(selectChainId);
  const { _ } = useLingui();

  const eventTitleDescriptor = claimFundingFeeEventTitles[claimAction.eventName];

  const formattedTimestamp = useMemo(() => formatTradeActionTimestamp(claimAction.timestamp), [claimAction.timestamp]);

  const renderIsoTimestamp = useCallback(() => {
    return <TooltipRow label="UTC" value={formatTradeActionTimestampUTC(claimAction.timestamp)} />;
  }, [claimAction.timestamp]);

  const marketContent = useMemo(() => {
    if (claimAction.eventName === ClaimType.SettleFundingFeeCreated) {
      const formattedMarketNames = (
        <div className="leading-2">
          {claimAction.markets.map((market, index) => (
            <React.Fragment key={index}>
              {index !== 0 && ", "}
              <MarketWithDirectionLabel
                indexName={getMarketIndexName(market)}
                tokenSymbol={market.indexToken.symbol}
                isLong={claimAction.isLongOrders[index]}
              />
            </React.Fragment>
          ))}
        </div>
      );

      return (
        <StandardTooltip
          handle={formattedMarketNames}
          renderContent={() => (
            <TooltipContent>
              {claimAction.markets.map((market, index) => {
                const indexName = getMarketIndexName(market);
                const poolName = getMarketPoolName(market);
                const isLong = claimAction.isLongOrders[index];
                return (
                  <TooltipText key={`${market.name}/${isLong}`}>
                    {isLong ? t`Long` : t`Short`} {indexName}
                    <span className="subtext">[{poolName}]</span>
                  </TooltipText>
                );
              })}
            </TooltipContent>
          )}
        />
      );
    }

    if (claimAction.eventName === ClaimType.SettleFundingFeeCancelled) {
      const indexName = getMarketIndexName(claimAction.markets[0]);
      return (
        // The icon sits before the tooltip handle, so the dotted line starts at the market name
        <div className="flex items-center gap-4">
          <TokenIcon className="size-20" displaySize={20} symbol={claimAction.markets[0].indexToken.symbol} />
          <StandardTooltip
            handle={
              <MarketWithDirectionLabel
                indexName={indexName}
                tokenSymbol={claimAction.markets[0].indexToken.symbol}
                isLong={claimAction.isLongOrders[0]}
                withIcon={false}
              />
            }
            renderContent={() => (
              <TooltipContent>
                {claimAction.markets.map((market, index) => {
                  const indexName = getMarketIndexName(market);
                  const poolName = getMarketPoolName(market);
                  const isLong = claimAction.isLongOrders[index];
                  return (
                    <TooltipText key={`${market.name}/${isLong}`}>
                      {isLong ? t`Long` : t`Short`} {indexName}
                      <span className="subtext">[{poolName}]</span>
                    </TooltipText>
                  );
                })}
              </TooltipContent>
            )}
          />
        </div>
      );
    }

    if (claimAction.eventName === ClaimType.SettleFundingFeeExecuted) {
      const indexName = getMarketIndexName(claimAction.markets[0]);

      const positionName = (
        <MarketWithDirectionLabel
          indexName={indexName}
          tokenSymbol={claimAction.markets[0].indexToken.symbol}
          isLong={claimAction.isLongOrders[0]}
        />
      );

      return positionName;
    }

    return null;
  }, [claimAction.eventName, claimAction.isLongOrders, claimAction.markets]);

  const sizeContent = useMemo(() => {
    if (
      claimAction.eventName === ClaimType.SettleFundingFeeCreated ||
      claimAction.eventName === ClaimType.SettleFundingFeeCancelled
    ) {
      return "-";
    }

    const amounts = (
      <TooltipContent>
        {claimAction.claimItems.map(
          (
            { marketInfo: market, longTokenAmount, shortTokenAmount, longTokenAmountUsd, shortTokenAmountUsd },
            index
          ) => {
            const indexName = getMarketIndexName(market);
            const poolName = getMarketPoolName(market);

            return (
              <div
                key={market.indexTokenAddress}
                className={cx("flex flex-col gap-2", index > 0 && "border-t border-fill-accent pt-8")}
              >
                <TooltipTitle>
                  {indexName}
                  <span className="subtext">[{poolName}]</span>
                </TooltipTitle>
                <TooltipText>
                  {longTokenAmount > 0 && (
                    <div>
                      <AmountWithUsdBalance
                        amount={longTokenAmount}
                        decimals={market.longToken.decimals}
                        symbol={market.longToken.symbol}
                        usd={longTokenAmountUsd}
                        isStable={market.longToken.isStable}
                      />
                    </div>
                  )}
                  {shortTokenAmount > 0 && (
                    <div>
                      <AmountWithUsdBalance
                        amount={shortTokenAmount}
                        decimals={market.shortToken.decimals}
                        symbol={market.shortToken.symbol}
                        usd={shortTokenAmountUsd}
                        isStable={market.shortToken.isStable}
                      />
                    </div>
                  )}
                </TooltipText>
              </div>
            );
          }
        )}
      </TooltipContent>
    );

    const formattedTotalUsd = getFormattedTotalClaimAction(claimAction);

    return (
      <StandardTooltip
        content={amounts}
        handle={<NumericValue parts={formattedTotalUsd} />}
        handleClassName="numbers"
      />
    );
  }, [claimAction]);

  return (
    <TableTr>
      <TableTd>
        <div className="flex">
          <div className="ClaimHistoryRow-action-handle font-medium">{_(eventTitleDescriptor)}</div>
          <ExternalLink
            className="ClaimHistoryRow-external-link ml-5"
            href={`${getExplorerUrl(chainId)}tx/${claimAction.transactionHash}`}
          >
            <NewLink20ReactComponent />
          </ExternalLink>
        </div>
        <StandardTooltip
          handle={<span className="ClaimHistoryRow-time muted">{formattedTimestamp}</span>}
          renderContent={renderIsoTimestamp}
        />
      </TableTd>
      <TableTd>
        <span>{marketContent}</span>
      </TableTd>
      <TableTd>
        <span>{sizeContent}</span>
      </TableTd>
    </TableTr>
  );
}

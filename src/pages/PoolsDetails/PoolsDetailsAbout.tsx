import { Trans, t } from "@lingui/macro";
import cx from "classnames";
import { useMemo } from "react";

import { isSolanaNetwork } from "config/chains";
import { USD_DECIMALS } from "config/factors";
import { usePoolsData } from "context/PoolsDetailsContext/PoolsDataContext";
import {
  MarketInfo,
  getMarketIndexName,
  getPoolUsdWithoutPnl,
  getStrictestMaxPoolUsdForDeposit,
} from "domain/synthetics/markets";
import { getMintableInfoGlv, getTotalSellableInfoGlv, isGlvInfo } from "domain/synthetics/markets/glv";
import { GlvAndGmMarketsInfoData, GlvOrMarketInfo } from "domain/synthetics/markets/types";
import { TokenData, TokensData, convertToTokenAmount } from "domain/synthetics/tokens";
import { useChainId } from "lib/chains";
import { formatDateTime } from "lib/dates";
import { bigintToNumber } from "lib/numbers";
import { usePoolsIsMobilePage } from "pages/Pools/usePoolsIsMobilePage";

import { AmountWithUsdHuman } from "components/AmountWithUsd/AmountWithUsd";
import { BridgingInfo } from "components/BridgingInfo/BridgingInfo";
import { useMarketMintableTokens } from "components/MarketStats/hooks/useMarketMintableTokens";
import { useMarketSellableToken } from "components/MarketStats/hooks/useMarketSellableToken";
import { AmountHumanValue } from "components/NumericValue/AmountHumanValue";
import { TooltipContent, TooltipRow, TooltipRows, TooltipText } from "components/Tooltip/TooltipBlocks";

import { PoolsDetailsMarketAmount } from "./PoolsDetailsMarketAmount";

export function PoolsDetailsAbout({
  glvOrMarketInfo,
  marketToken,
  marketsInfoData,
  marketTokensData,
}: {
  glvOrMarketInfo: GlvOrMarketInfo | undefined;
  marketToken: TokenData | undefined;
  marketsInfoData: GlvAndGmMarketsInfoData;
  marketTokensData: TokensData | undefined;
}) {
  const { chainId, networkId } = useChainId();
  const isGlv = isGlvInfo(glvOrMarketInfo);
  const sellableInfo = useMarketSellableToken(glvOrMarketInfo, marketToken);
  const mintableInfo = useMarketMintableTokens(
    glvOrMarketInfo,
    marketToken,
    isSolanaNetwork(networkId) ? "maxPrice" : "midPrice"
  );
  const poolsData = usePoolsData();
  const sellable = isSolanaNetwork(networkId)
    ? marketToken && poolsData.sellable?.[marketToken.address]
    : isGlv
      ? getTotalSellableInfoGlv(glvOrMarketInfo, marketsInfoData, marketTokensData)
      : sellableInfo;
  const mintable = isGlv
    ? isSolanaNetwork(networkId)
      ? marketToken && poolsData.mintable?.[marketToken.address]
      : getMintableInfoGlv(glvOrMarketInfo, marketTokensData)
    : mintableInfo;

  const isMobile = usePoolsIsMobilePage();

  const marketName = glvOrMarketInfo ? getMarketIndexName(glvOrMarketInfo) : "";

  const exposedToLabel = glvOrMarketInfo?.isSameCollaterals
    ? glvOrMarketInfo?.longToken?.symbol
    : `${glvOrMarketInfo?.longToken?.symbol} and ${glvOrMarketInfo?.shortToken?.symbol}`;

  return (
    <div className="flex flex-col gap-16">
      <div className="text-body-medium text-typography-secondary">
        {isGlv ? (
          <Trans>
            Auto-rebalancing vault of GM tokens that accrues fees from leverage trading and swaps. Backed by{" "}
            {glvOrMarketInfo?.longToken?.symbol} and {glvOrMarketInfo?.shortToken?.symbol}.
          </Trans>
        ) : (
          <Trans>
            Accrues fees from leverage trading and swaps for the {marketName} market. Exposed to {exposedToLabel} as
            shown.
          </Trans>
        )}
      </div>

      {!isSolanaNetwork(networkId) && (
        <BridgingInfo chainId={chainId} tokenSymbol={glvOrMarketInfo?.longToken?.symbol} />
      )}
      {!isSolanaNetwork(networkId) && !glvOrMarketInfo?.isSameCollaterals && (
        <BridgingInfo chainId={chainId} tokenSymbol={glvOrMarketInfo?.shortToken?.symbol} />
      )}

      <div className={cx("flex pt-8", { "flex-col gap-12": isMobile, "flex-row gap-20": !isMobile })}>
        <PoolsDetailsMarketAmount
          label={<Trans>Buyable</Trans>}
          value={
            marketToken?.decimals ? (
              <>
                <AmountHumanValue
                  amount={mintable?.mintableAmount}
                  decimals={marketToken.decimals}
                  displayDecimals={2}
                />{" "}
                {marketToken.symbol}
              </>
            ) : (
              "..."
            )
          }
          valueClassName="text-13"
          secondaryValueClassName="text-12"
          secondaryValue={
            mintable ? (
              <AmountHumanValue amount={mintable.mintableUsd} decimals={USD_DECIMALS} showDollar displayDecimals={2} />
            ) : undefined
          }
          tooltipContent={
            !isGlv ? <BuyableTooltipContent marketInfo={glvOrMarketInfo} mintableInfo={mintableInfo} /> : undefined
          }
        />
        <PoolsDetailsMarketAmount
          label={<Trans>Sellable</Trans>}
          value={
            marketToken?.decimals ? (
              <>
                <AmountHumanValue amount={sellable?.totalAmount} decimals={marketToken.decimals} displayDecimals={2} />{" "}
                {marketToken.symbol}
              </>
            ) : (
              "..."
            )
          }
          valueClassName="text-13"
          secondaryValueClassName="text-12"
          secondaryValue={
            sellable ? (
              <AmountHumanValue amount={sellable.totalUsd} decimals={USD_DECIMALS} showDollar displayDecimals={2} />
            ) : undefined
          }
          tooltipContent={
            isSolanaNetwork(networkId) ? (
              <TooltipContent>
                <TooltipText>
                  <Trans>Maximum liquidity available under the pool's reserve and trader PnL limits.</Trans>
                </TooltipText>
              </TooltipContent>
            ) : !isGlv ? (
              <SellableTooltipContent marketInfo={glvOrMarketInfo} sellableInfo={sellableInfo} />
            ) : undefined
          }
        />

        {isGlv && (
          <PoolsDetailsMarketAmount
            label={<Trans>Last rebalance</Trans>}
            value={
              glvOrMarketInfo?.shiftLastExecutedAt
                ? glvOrMarketInfo?.shiftLastExecutedAt === 0n
                  ? "-"
                  : formatDateTime(bigintToNumber(glvOrMarketInfo.shiftLastExecutedAt, 0))
                : "..."
            }
            valueClassName="text-13"
            secondaryValueClassName="text-12"
          />
        )}
      </div>
    </div>
  );
}

const SellableTooltipContent = ({
  marketInfo,
  sellableInfo,
}: {
  marketInfo: MarketInfo | undefined;
  sellableInfo: ReturnType<typeof useMarketSellableToken>;
}) => {
  const maxLongSellableTokenAmount = convertToTokenAmount(
    sellableInfo?.maxLongSellableUsd,
    marketInfo?.longToken?.decimals,
    marketInfo?.longToken?.prices?.minPrice
  );

  const maxShortSellableTokenAmount = convertToTokenAmount(
    sellableInfo?.maxShortSellableUsd,
    marketInfo?.shortToken?.decimals,
    marketInfo?.shortToken?.prices?.minPrice
  );

  return (
    <TooltipContent>
      <TooltipText>
        {marketInfo?.isSameCollaterals ? (
          <Trans>
            Sell GM for {marketInfo?.longToken?.symbol} up to the caps below. Remaining tokens are reserved for open
            positions.
          </Trans>
        ) : (
          <Trans>
            Sell GM for {marketInfo?.longToken?.symbol} and {marketInfo?.shortToken?.symbol} up to the caps below.
            Remaining tokens are reserved for open positions.
          </Trans>
        )}
      </TooltipText>
      <TooltipRows>
        {marketInfo?.isSameCollaterals ? (
          <TooltipRow
            label={t`Max ${marketInfo?.longToken.symbol}`}
            value={
              <AmountWithUsdHuman
                amount={(maxLongSellableTokenAmount ?? 0n) + (maxShortSellableTokenAmount ?? 0n)}
                usd={(sellableInfo?.maxLongSellableUsd ?? 0n) + (sellableInfo?.maxShortSellableUsd ?? 0n)}
                decimals={marketInfo?.longToken?.decimals}
                symbol={marketInfo?.longToken?.symbol}
              />
            }
          />
        ) : (
          <>
            <TooltipRow
              label={t`Max ${marketInfo?.longToken.symbol}`}
              value={
                <AmountWithUsdHuman
                  amount={maxLongSellableTokenAmount}
                  usd={sellableInfo?.maxLongSellableUsd}
                  decimals={marketInfo?.longToken?.decimals}
                  symbol={marketInfo?.longToken?.symbol}
                />
              }
            />
            <TooltipRow
              label={t`Max ${marketInfo?.shortToken.symbol}`}
              value={
                <AmountWithUsdHuman
                  amount={maxShortSellableTokenAmount}
                  usd={sellableInfo?.maxShortSellableUsd}
                  decimals={marketInfo?.shortToken?.decimals}
                  symbol={marketInfo?.shortToken?.symbol}
                />
              }
            />
          </>
        )}
      </TooltipRows>
    </TooltipContent>
  );
};

const BuyableTooltipContent = ({
  marketInfo,
  mintableInfo,
}: {
  marketInfo: MarketInfo | undefined;
  mintableInfo: ReturnType<typeof useMarketMintableTokens>;
}) => {
  const { networkId } = useChainId();
  const priceType = isSolanaNetwork(networkId) ? "maxPrice" : "midPrice";
  const longTokenMaxValue = useMemo(() => {
    if (!marketInfo?.longToken) {
      return undefined;
    }

    if (marketInfo?.isSameCollaterals) {
      const poolUsd =
        getPoolUsdWithoutPnl(marketInfo, true, priceType) + getPoolUsdWithoutPnl(marketInfo, false, priceType);
      const maxPoolUsd =
        getStrictestMaxPoolUsdForDeposit(marketInfo, true, priceType) +
        getStrictestMaxPoolUsdForDeposit(marketInfo, false, priceType);

      return {
        amount: (
          <AmountWithUsdHuman
            amount={(mintableInfo?.longDepositCapacityAmount ?? 0n) + (mintableInfo?.shortDepositCapacityAmount ?? 0n)}
            decimals={marketInfo?.longToken?.decimals}
            usd={(mintableInfo?.longDepositCapacityUsd ?? 0n) + (mintableInfo?.shortDepositCapacityUsd ?? 0n)}
          />
        ),
        poolCap: (
          <>
            <AmountHumanValue amount={poolUsd} decimals={USD_DECIMALS} showDollar displayDecimals={2} /> /{" "}
            <AmountHumanValue amount={maxPoolUsd} decimals={USD_DECIMALS} showDollar displayDecimals={2} />
          </>
        ),
      };
    }

    const poolUsd = getPoolUsdWithoutPnl(marketInfo, true, priceType);
    const maxPoolUsd = getStrictestMaxPoolUsdForDeposit(marketInfo, true, priceType);

    return {
      amount: (
        <AmountWithUsdHuman
          amount={mintableInfo?.longDepositCapacityAmount}
          decimals={marketInfo?.longToken?.decimals}
          usd={mintableInfo?.longDepositCapacityUsd}
          symbol={marketInfo?.longToken?.symbol}
        />
      ),
      poolCap: (
        <>
          <AmountHumanValue amount={poolUsd} decimals={USD_DECIMALS} showDollar displayDecimals={2} /> /{" "}
          <AmountHumanValue amount={maxPoolUsd} decimals={USD_DECIMALS} showDollar displayDecimals={2} />
        </>
      ),
    };
  }, [
    marketInfo,
    priceType,
    mintableInfo?.longDepositCapacityAmount,
    mintableInfo?.longDepositCapacityUsd,
    mintableInfo?.shortDepositCapacityAmount,
    mintableInfo?.shortDepositCapacityUsd,
  ]);

  const shortTokenMaxValue = useMemo(() => {
    if (!marketInfo?.shortToken) {
      return undefined;
    }

    const poolUsd = getPoolUsdWithoutPnl(marketInfo, false, priceType);
    const maxPoolUsd = getStrictestMaxPoolUsdForDeposit(marketInfo, false, priceType);

    return {
      amount: (
        <AmountWithUsdHuman
          amount={mintableInfo?.shortDepositCapacityAmount}
          decimals={marketInfo?.shortToken?.decimals}
          usd={mintableInfo?.shortDepositCapacityUsd}
          symbol={marketInfo?.shortToken?.symbol}
        />
      ),
      poolCap: (
        <>
          <AmountHumanValue amount={poolUsd} decimals={USD_DECIMALS} showDollar displayDecimals={2} /> /{" "}
          <AmountHumanValue amount={maxPoolUsd} decimals={USD_DECIMALS} showDollar displayDecimals={2} />
        </>
      ),
    };
  }, [marketInfo, mintableInfo, priceType]);

  const content = (
    <AmountWithUsdHuman
      amount={mintableInfo?.mintableAmount}
      decimals={marketInfo?.longToken?.decimals}
      usd={mintableInfo?.mintableUsd}
      symbol={marketInfo?.longToken?.symbol}
    />
  );

  if (!marketInfo?.longToken || !marketInfo?.shortToken) {
    return content;
  }

  return (
    <TooltipContent>
      <TooltipText>
        {marketInfo?.isSameCollaterals ? (
          <Trans>Buy GM with {marketInfo?.longToken?.symbol} up to the caps below</Trans>
        ) : (
          <Trans>
            Buy GM with {marketInfo?.longToken?.symbol} and {marketInfo?.shortToken?.symbol} up to the caps below
          </Trans>
        )}
      </TooltipText>
      <TooltipRows>
        <TooltipRow label={t`Max ${marketInfo?.longToken?.symbol}`} value={longTokenMaxValue?.amount} />
        <TooltipRow
          label={
            marketInfo.isSameCollaterals
              ? t`Current pool value / max pool cap`
              : getTokenPoolCapLabel(marketInfo.longToken.symbol)
          }
          value={longTokenMaxValue?.poolCap}
        />
        {!marketInfo?.isSameCollaterals && (
          <>
            <TooltipRow label={t`Max ${marketInfo?.shortToken?.symbol}`} value={shortTokenMaxValue?.amount} />
            <TooltipRow
              label={getTokenPoolCapLabel(marketInfo.shortToken.symbol)}
              value={shortTokenMaxValue?.poolCap}
            />
          </>
        )}
      </TooltipRows>
    </TooltipContent>
  );
};

function getTokenPoolCapLabel(symbol: string) {
  return t`Current ${symbol} pool value / max cap`;
}

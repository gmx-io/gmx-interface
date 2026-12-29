import { Trans, t } from "@lingui/macro";
import cx from "classnames";
import { ReactNode, useMemo } from "react";

import { isSolanaNetwork } from "config/chains";
import { BASIS_POINTS_DIVISOR_BIGINT } from "config/factors";
import { DOCS_LINKS, getIncentivesV2Url } from "config/links";
import { useSettings } from "context/SettingsContext/SettingsContextProvider";
import { useShowDebugValues } from "context/SyntheticsStateContext/hooks/settingsHooks";
import { selectMarketsInfoData, selectTokensData } from "context/SyntheticsStateContext/selectors/globalSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { useTradingIncentives } from "domain/synthetics/common/useIncentiveStats";
import { useTradingAirdroppedTokenTitle } from "domain/synthetics/tokens/useAirdroppedTokenTitle";
import { TradeFees, TradeFeesType } from "domain/synthetics/trade";
import { getIsHighSwapImpact } from "domain/synthetics/trade/utils/warnings";
import { useChainId } from "lib/chains";
import { formatAmount, formatPercentage } from "lib/numbers";
import { getPositiveOrNegativeClass } from "lib/utils";
import { MARKETS } from "sdk/configs/markets";
import { getToken, isValidTokenSafe } from "sdk/configs/tokens";
import { bigMath } from "sdk/utils/bigmath";
import type { MarketInfo } from "sdk/utils/markets/types";
import { getTokenData } from "sdk/utils/tokens";
import type { TokensData } from "sdk/utils/tokens/types";

import { DeltaUsdValue } from "components/NumericValue/DeltaUsdValue";
import StandardTooltip from "components/Tooltip/StandardTooltip";
import {
  TooltipContent,
  TooltipFootnote,
  TooltipReadMore,
  TooltipRow,
  TooltipRows,
} from "components/Tooltip/TooltipBlocks";

import sparkleIcon from "img/sparkle.svg";

import { SyntheticsInfoRow } from "../SyntheticsInfoRow";

type Props = TradeFees & {
  shouldShowRebate?: boolean;
  feesType: TradeFeesType | null;
  tradeMath: MarketInfo["tradeMath"];
};

type FeeRow = {
  id: string;
  label: ReactNode;
  value: ReactNode;
  className?: string;
};

function resolveTokenSymbol(
  tokensData: TokensData | undefined,
  chainId: number,
  address: string,
  isGmsol: boolean
): string {
  const token = getTokenData(tokensData, address);
  if (token) {
    return token.symbol;
  }

  if (!isGmsol && isValidTokenSafe(chainId, address)) {
    return getToken(chainId, address).symbol;
  }

  return "";
}

export function TradeFeesRow(p: Props) {
  const { chainId, networkId } = useChainId();
  const isGmsol = p.tradeMath === "gmsol" || isSolanaNetwork(networkId);
  const tokensData = useSelector(selectTokensData);
  const marketsInfoData = useSelector(selectMarketsInfoData);
  const evmTradingIncentives = useTradingIncentives(chainId);
  const tradingIncentives = isGmsol ? null : evmTradingIncentives;
  const incentivesTokenTitle = useTradingAirdroppedTokenTitle();
  const shouldShowRebate = p.shouldShowRebate ?? true;
  const showDebugValues = useShowDebugValues();
  const { breakdownNetPriceImpactEnabled } = useSettings();

  const estimatedRebatesPercentage = tradingIncentives?.estimatedRebatePercent ?? 0n;
  const shouldShowWarning = getIsHighSwapImpact(p.swapPriceImpact);

  const rebateIsApplicable =
    !isGmsol &&
    shouldShowRebate &&
    p.positionFee?.deltaUsd !== undefined &&
    p.positionFee.deltaUsd <= 0 &&
    p.feesType !== "swap";

  const feeRows: FeeRow[] = useMemo(() => {
    const swapPriceImpactRow = (
      p.swapPriceImpact?.deltaUsd === undefined ? undefined : bigMath.abs(p.swapPriceImpact.deltaUsd) > 0
    )
      ? {
          id: "swapPriceImpact",
          label: (
            <>
              <div>{t`Swap price impact`}</div>
              <div>
                <Trans>
                  (
                  {formatPercentage(bigMath.abs(p.swapPriceImpact!.precisePercentage), {
                    displayDecimals: 3,
                    bps: false,
                  })}{" "}
                  of swap amount)
                </Trans>
              </div>
            </>
          ),
          value: <DeltaUsdValue deltaUsd={p.swapPriceImpact!.deltaUsd} />,
          className: getPositiveOrNegativeClass(p.swapPriceImpact!.deltaUsd, "text-green-text"),
        }
      : undefined;

    const externalSwapFeeRow =
      p.externalSwapFee && p.externalSwapFee.deltaUsd !== undefined && p.externalSwapFee.deltaUsd !== 0n
        ? {
            id: `external-swap-${p.externalSwapFee.tokenInAddress}-${p.externalSwapFee.tokenOutAddress}`,
            label: (
              <>
                <div>
                  {t`External swap ${resolveTokenSymbol(tokensData, chainId, p.externalSwapFee.tokenInAddress, isGmsol)} to ${resolveTokenSymbol(tokensData, chainId, p.externalSwapFee.tokenOutAddress, isGmsol)}`}
                </div>
                <div>
                  <Trans>
                    (
                    {formatPercentage(bigMath.abs(p.externalSwapFee.precisePercentage), {
                      displayDecimals: 3,
                      bps: false,
                    })}{" "}
                    of swap amount)
                  </Trans>
                </div>
              </>
            ),
            value: <DeltaUsdValue deltaUsd={p.externalSwapFee.deltaUsd} />,
            className: getPositiveOrNegativeClass(p.externalSwapFee.deltaUsd, "text-green-text"),
          }
        : undefined;

    const swapFeeRows: FeeRow[] =
      p.swapFees?.map((swap) => {
        const indexTokenAddress =
          marketsInfoData?.[swap.marketAddress]?.indexTokenAddress ??
          (!isGmsol ? MARKETS[chainId]?.[swap.marketAddress]?.indexTokenAddress : undefined);

        return {
          id: `swap-${swap.tokenInAddress}-${swap.tokenOutAddress}`,
          label: (
            <>
              <div>
                <Trans>
                  Swap {resolveTokenSymbol(tokensData, chainId, swap.tokenInAddress, isGmsol)} to{" "}
                  {resolveTokenSymbol(tokensData, chainId, swap.tokenOutAddress, isGmsol)}
                </Trans>
                {showDebugValues && indexTokenAddress && (
                  <Trans>in {resolveTokenSymbol(tokensData, chainId, indexTokenAddress, isGmsol)}</Trans>
                )}
              </div>
              <div>
                <Trans>
                  (
                  {formatPercentage(bigMath.abs(swap.precisePercentage), {
                    displayDecimals: 3,
                    bps: false,
                  })}{" "}
                  of swap amount)
                </Trans>
              </div>
            </>
          ),
          value: <DeltaUsdValue deltaUsd={swap.deltaUsd} />,
          className: getPositiveOrNegativeClass(swap.deltaUsd, "text-green-text"),
        };
      }) || [];

    const swapProfitFeeRow =
      p.swapProfitFee?.deltaUsd !== undefined && p.swapProfitFee?.deltaUsd !== 0n
        ? {
            id: "swapProfitFee",
            label: (
              <>
                <div>{t`Swap profit fee`}</div>
                <div>
                  <Trans>
                    (
                    {formatPercentage(
                      p.swapProfitFee?.precisePercentage === undefined
                        ? undefined
                        : bigMath.abs(p.swapProfitFee.precisePercentage),
                      {
                        displayDecimals: 3,
                        bps: false,
                      }
                    )}{" "}
                    of swap amount)
                  </Trans>
                </div>
              </>
            ),
            value: <DeltaUsdValue deltaUsd={p.swapProfitFee?.deltaUsd} />,
            className: getPositiveOrNegativeClass(p.swapProfitFee?.deltaUsd, "text-green-text"),
          }
        : undefined;

    const feesTypeName = p.feesType === "increase" ? t`Open fee` : t`Close fee`;
    const positionFeeRow = (p.positionFee?.deltaUsd === undefined ? undefined : p.positionFee?.deltaUsd !== 0n)
      ? {
          id: "positionFee",
          label: (
            <>
              <div>{feesTypeName}</div>
              <div>
                <Trans>
                  (
                  {formatPercentage(bigMath.abs(p.positionFee!.precisePercentage), {
                    displayDecimals: 3,
                    bps: false,
                  })}{" "}
                  of position size)
                </Trans>
              </div>
            </>
          ),
          value: <DeltaUsdValue deltaUsd={p.positionFee?.deltaUsd} />,
          className: getPositiveOrNegativeClass(p.positionFee?.deltaUsd, "text-green-text"),
        }
      : undefined;

    const uiFeeRow = (p.uiFee?.deltaUsd === undefined ? undefined : p.uiFee.deltaUsd !== 0n)
      ? {
          id: "uiFee",
          label: (
            <>
              <div>{t`UI fee`}</div>
              <div>
                <Trans>
                  (
                  {formatPercentage(bigMath.abs(p!.uiFee!.precisePercentage), {
                    displayDecimals: 3,
                    bps: false,
                  })}{" "}
                  of {p.feesType === "swap" ? t`swap amount` : t`position size`})
                </Trans>
              </div>
            </>
          ),
          value: <DeltaUsdValue deltaUsd={p.uiFee?.deltaUsd} />,
          className: "text-red-text",
        }
      : undefined;

    const uiSwapFeeRow =
      p.uiSwapFee && (p.uiSwapFee?.deltaUsd === undefined ? undefined : p.uiSwapFee.deltaUsd !== 0n)
        ? {
            id: "swapUiFee",
            label: (
              <>
                <div>{p.feesType === "swap" ? t`UI fee` : t`Swap UI fee`}</div>
                <div>
                  <Trans>
                    (
                    {formatPercentage(bigMath.abs(p.uiSwapFee.precisePercentage), {
                      displayDecimals: 3,
                      bps: false,
                    })}{" "}
                    of swap amount)
                  </Trans>
                </div>
              </>
            ),
            value: <DeltaUsdValue deltaUsd={p.uiSwapFee.deltaUsd} />,
            className: "text-red-text",
          }
        : undefined;

    const feeDiscountRow = (p.feeDiscountUsd === undefined ? undefined : p.feeDiscountUsd !== 0n)
      ? {
          id: "feeDiscount",
          label: isGmsol ? <Trans>Fee discount</Trans> : <Trans>Referral discount</Trans>,
          value: <DeltaUsdValue deltaUsd={p.feeDiscountUsd} />,
          className: "text-green-text",
        }
      : undefined;

    const borrowFeeRow =
      p.borrowFee && (p.borrowFee?.deltaUsd === undefined ? undefined : p.borrowFee.deltaUsd !== 0n)
        ? {
            id: "borrowFee",
            label: t`Borrow fee`,
            value: <DeltaUsdValue deltaUsd={p.borrowFee.deltaUsd} />,
            className: getPositiveOrNegativeClass(p.borrowFee.deltaUsd, "text-green-text"),
          }
        : undefined;

    const fundingFeeRow =
      p.fundingFee && (p.fundingFee?.deltaUsd === undefined ? undefined : bigMath.abs(p.fundingFee.deltaUsd) > 0)
        ? {
            id: "fundingFee",
            label: t`Funding fee`,
            value: <DeltaUsdValue deltaUsd={p.fundingFee.deltaUsd} />,
            className: getPositiveOrNegativeClass(p.fundingFee.deltaUsd, "text-green-text"),
          }
        : undefined;

    const proportionalPendingImpactDeltaUsdRow =
      breakdownNetPriceImpactEnabled &&
      (p.proportionalPendingImpact?.deltaUsd !== undefined && p.proportionalPendingImpact.deltaUsd !== 0n
        ? {
            id: "proportionalPendingImpactDeltaUsd",
            label: (
              <>
                <div>
                  <Trans>Proportional stored impact</Trans>
                </div>
                <div>
                  <Trans>
                    (
                    {formatPercentage(bigMath.abs(p.proportionalPendingImpact.precisePercentage), {
                      displayDecimals: 3,
                      bps: false,
                    })}{" "}
                    of position size)
                  </Trans>
                </div>
              </>
            ),
            value: <DeltaUsdValue deltaUsd={p.proportionalPendingImpact.deltaUsd} />,
            className: getPositiveOrNegativeClass(p.proportionalPendingImpact.deltaUsd, "text-green-text"),
          }
        : undefined);

    const closePriceImpactDeltaUsdRow =
      breakdownNetPriceImpactEnabled &&
      (p.decreasePositionPriceImpact?.deltaUsd !== undefined && p.decreasePositionPriceImpact.deltaUsd !== 0n
        ? {
            id: "closePriceImpactDeltaUsd",
            label: (
              <>
                <div>{t`Close price impact`}</div>
                <div>
                  <Trans>
                    (
                    {formatPercentage(bigMath.abs(p.decreasePositionPriceImpact.precisePercentage), {
                      displayDecimals: 3,
                      bps: false,
                    })}{" "}
                    of position size)
                  </Trans>
                </div>
              </>
            ),
            value: <DeltaUsdValue deltaUsd={p.decreasePositionPriceImpact.deltaUsd} />,
            className: getPositiveOrNegativeClass(p.decreasePositionPriceImpact.deltaUsd, "text-green-text"),
          }
        : undefined);

    const netPriceImpactRow =
      p.totalPendingImpact?.deltaUsd !== undefined && p.totalPendingImpact.deltaUsd !== 0n
        ? {
            id: "netPriceImpact",
            label: (
              <>
                <div>{isGmsol ? t`Price impact` : t`Net price impact`}</div>
                <div>
                  <Trans>
                    (
                    {formatPercentage(bigMath.abs(p.totalPendingImpact.precisePercentage), {
                      displayDecimals: 3,
                      bps: false,
                    })}{" "}
                    of position size)
                  </Trans>
                </div>
              </>
            ),
            value: <DeltaUsdValue deltaUsd={p.totalPendingImpact.deltaUsd} />,
            className: getPositiveOrNegativeClass(p.totalPendingImpact.deltaUsd, "text-green-text"),
          }
        : undefined;

    const priceImpactRebatesRow =
      !isGmsol && p.priceImpactDiff?.deltaUsd !== undefined && p.priceImpactDiff.deltaUsd !== 0n
        ? {
            id: "priceImpactDiff",
            label: (
              <>
                <div>{t`Price impact rebates`}</div>
                <div>
                  <Trans>
                    (
                    {formatPercentage(bigMath.abs(p.priceImpactDiff.precisePercentage), {
                      displayDecimals: 3,
                      bps: false,
                    })}{" "}
                    of position size)
                  </Trans>
                </div>
              </>
            ),
            value: <DeltaUsdValue deltaUsd={p.priceImpactDiff.deltaUsd} />,
            className: getPositiveOrNegativeClass(p.priceImpactDiff.deltaUsd, "text-green-text"),
          }
        : undefined;

    const rebateRow =
      tradingIncentives && rebateIsApplicable
        ? {
            label: (
              <>
                <div>
                  <span className="relative">
                    <Trans>Bonus rebate</Trans>
                    <img className="absolute -right-11 -top-1 h-7" src={sparkleIcon} alt={t`Sparkle`} />
                  </span>
                </div>
                <div>
                  ({formatAmount(estimatedRebatesPercentage, 2, 0)}%{" "}
                  {p.feesType === "increase" ? t`of open fee` : t`of close fee`})
                </div>
              </>
            ),
            value: (
              <DeltaUsdValue
                deltaUsd={
                  p.positionFee &&
                  bigMath.mulDiv(p.positionFee.deltaUsd, estimatedRebatesPercentage, BASIS_POINTS_DIVISOR_BIGINT) * -1n
                }
              />
            ),
            className: "text-green-text",
            id: "rebate",
          }
        : undefined;

    if (p.feesType === "swap") {
      return [swapPriceImpactRow, externalSwapFeeRow, ...swapFeeRows, uiSwapFeeRow].filter(Boolean) as FeeRow[];
    }

    if (p.feesType === "increase") {
      return [
        swapPriceImpactRow,
        externalSwapFeeRow,
        ...swapFeeRows,
        positionFeeRow,
        rebateRow,
        feeDiscountRow,
        uiFeeRow,
        uiSwapFeeRow,
        borrowFeeRow,
        fundingFeeRow,
      ].filter(Boolean) as FeeRow[];
    }

    if (p.feesType === "decrease") {
      return [
        proportionalPendingImpactDeltaUsdRow,
        closePriceImpactDeltaUsdRow,
        netPriceImpactRow,
        priceImpactRebatesRow,
        borrowFeeRow,
        fundingFeeRow,
        positionFeeRow,
        rebateRow,
        feeDiscountRow,
        uiFeeRow,
        uiSwapFeeRow,
        swapProfitFeeRow,
        swapPriceImpactRow,
        ...swapFeeRows,
      ].filter(Boolean) as FeeRow[];
    }

    if (p.feesType === "edit") {
      return [swapPriceImpactRow, ...swapFeeRows, uiSwapFeeRow, borrowFeeRow, fundingFeeRow].filter(
        Boolean
      ) as FeeRow[];
    }

    return [];
  }, [
    p,
    chainId,
    tokensData,
    marketsInfoData,
    tradingIncentives,
    rebateIsApplicable,
    estimatedRebatesPercentage,
    showDebugValues,
    breakdownNetPriceImpactEnabled,
    isGmsol,
  ]);

  const totalFeeUsd = useMemo(() => {
    const totalBeforeRebate = p.totalFees?.deltaUsd;

    if (!rebateIsApplicable || !p.positionFee || !tradingIncentives) {
      return totalBeforeRebate;
    }
    const rebate =
      bigMath.mulDiv(p.positionFee.deltaUsd, estimatedRebatesPercentage, BASIS_POINTS_DIVISOR_BIGINT) * -1n;

    return totalBeforeRebate === undefined ? undefined : totalBeforeRebate + rebate;
  }, [p.positionFee, p.totalFees?.deltaUsd, rebateIsApplicable, tradingIncentives, estimatedRebatesPercentage]);

  const title = useMemo(() => {
    let text = t`Fees`;

    if (p.feesType !== "swap" && p.swapFees && p.swapFees.length > 0) {
      text = t`Fees (including swap)`;
    }

    if (p.feesType !== "swap" && shouldShowRebate && tradingIncentives) {
      const rebatedTextWithSparkle = (
        <span className="relative">
          <Trans>(rebated)</Trans>
          <img className="absolute -right-6 -top-1 h-7" src={sparkleIcon} alt={t`Sparkle`} />
        </span>
      );

      return (
        <>
          {text} {rebatedTextWithSparkle}
        </>
      );
    } else {
      return text;
    }
  }, [p.feesType, p.swapFees, shouldShowRebate, tradingIncentives]);

  const incentivesBottomText = useMemo(() => {
    if (!incentivesTokenTitle || !rebateIsApplicable) {
      return null;
    }

    return (
      <Trans>
        Estimated rebate up to {formatAmount(tradingIncentives?.maxRebatePercent, 2, 0)}% of open fee. Airdropped as{" "}
        {incentivesTokenTitle} tokens pro-rata.
      </Trans>
    );
  }, [incentivesTokenTitle, rebateIsApplicable, tradingIncentives?.maxRebatePercent]);

  const priceImpactRebatesInfo = useMemo(() => {
    if (p.priceImpactDiff?.deltaUsd === undefined || p.priceImpactDiff.deltaUsd === 0n) {
      return null;
    }

    if (isGmsol) {
      return (
        <Trans>
          Additional collateral withheld: <DeltaUsdValue deltaUsd={-p.priceImpactDiff.deltaUsd} />. This amount becomes
          claimable after execution and is excluded from the fee total. Immediate cost:{" "}
          <DeltaUsdValue deltaUsd={p.payTotalFees?.deltaUsd} />.
        </Trans>
      );
    }

    return <Trans>Price impact rebates from closing are claimable in the Claims tab.</Trans>;
  }, [p.priceImpactDiff?.deltaUsd, p.payTotalFees?.deltaUsd, isGmsol]);

  const swapRouteMsg = useMemo(() => {
    if (!p.swapFees || p.swapFees.length <= 2 || p.externalSwapFee) {
      return null;
    }

    return <Trans>Swap routed through multiple GM pools for the lowest fees and price impact</Trans>;
  }, [p.swapFees, p.externalSwapFee]);

  let value: ReactNode = useMemo(() => {
    if (totalFeeUsd === undefined || (totalFeeUsd === 0n && !(isGmsol && priceImpactRebatesInfo))) {
      return "-";
    } else if (!feeRows.length && !incentivesBottomText && !priceImpactRebatesInfo) {
      return (
        <DeltaUsdValue
          deltaUsd={totalFeeUsd}
          className={cx({
            "text-green-text": totalFeeUsd > 0 && !shouldShowWarning,
            "text-warning-text": shouldShowWarning,
          })}
        />
      );
    } else {
      return (
        <StandardTooltip
          handleClassName={cx({
            "text-green-text": totalFeeUsd > 0 && !shouldShowWarning,
            "text-warning-text": shouldShowWarning,
          })}
          handle={<DeltaUsdValue deltaUsd={totalFeeUsd} />}
          position="bottom-end"
          content={
            <TooltipContent>
              {feeRows.length > 0 && (
                <TooltipRows>
                  {feeRows.map((feeRow) => (
                    <TooltipRow
                      key={feeRow.id}
                      label={feeRow.label}
                      value={feeRow.value}
                      valueClassName={feeRow.className}
                    />
                  ))}
                </TooltipRows>
              )}
              {swapRouteMsg && <TooltipFootnote>{swapRouteMsg}</TooltipFootnote>}
              {incentivesBottomText && (
                <div className="flex flex-col gap-2">
                  <TooltipFootnote>{incentivesBottomText}</TooltipFootnote>
                  <TooltipReadMore href={getIncentivesV2Url(chainId)} />
                </div>
              )}
              {priceImpactRebatesInfo && (
                <div className="flex flex-col gap-2">
                  <TooltipFootnote>{priceImpactRebatesInfo}</TooltipFootnote>
                  <TooltipReadMore href={DOCS_LINKS.priceImpact} />
                </div>
              )}
            </TooltipContent>
          }
        />
      );
    }
  }, [
    totalFeeUsd,
    feeRows,
    incentivesBottomText,
    shouldShowWarning,
    priceImpactRebatesInfo,
    swapRouteMsg,
    chainId,
    isGmsol,
  ]);

  return <SyntheticsInfoRow label={title} value={value} />;
}

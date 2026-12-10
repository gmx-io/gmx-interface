import { t } from "@lingui/macro";
import { ReactNode } from "react";

import {
  getNetworkFeeSourceExplanation,
  getNetworkFeeSourceLabel,
  type NetworkFeeDetails,
  type NetworkFeeSource,
} from "domain/synthetics/fees/networkFeeSource";
import { useChainId } from "lib/chains";
import { formatBalanceAmount } from "lib/numbers";

import { AmountWithUsdBalance } from "components/AmountWithUsd/AmountWithUsd";
import { UsdValue } from "components/NumericValue/UsdValue";
import StandardTooltip from "components/Tooltip/StandardTooltip";
import { TooltipUnderline } from "components/Tooltip/Tooltip";
import {
  TooltipContent,
  TooltipFootnote,
  TooltipRow,
  TooltipRows,
  TooltipText,
} from "components/Tooltip/TooltipBlocks";

import { NetworkFeeSourceIcon } from "./NetworkFeeSourceIcon";

export type { NetworkFeeDetails };

type Props = {
  amount: bigint | undefined;
  usd: bigint | undefined;
  decimals: number;
  symbol: string;
  isStable?: boolean;
  usdOnlyDisplayDecimals?: number;
  source: NetworkFeeSource | undefined;
  isExpress?: boolean;
  tooltipContent?: ReactNode;
  warning?: ReactNode;
};

export function NetworkFeeValue({
  amount,
  usd,
  decimals,
  symbol,
  isStable,
  usdOnlyDisplayDecimals,
  source,
  isExpress,
  tooltipContent,
  warning,
}: Props) {
  const { chainId } = useChainId();

  const content =
    tooltipContent ??
    (source && isExpress !== undefined ? getNetworkFeeSourceExplanation({ source, isExpress, chainId }) : undefined);

  const showUsdOnly = usdOnlyDisplayDecimals !== undefined && usd !== undefined;
  const nativeFee =
    showUsdOnly && amount !== undefined
      ? formatBalanceAmount(-amount, decimals, symbol, { isStable, showZero: true })
      : undefined;
  const value = showUsdOnly ? (
    <span className="inline-flex items-center gap-6">
      <span className="relative numbers">
        <UsdValue usd={-usd} displayDecimals={usdOnlyDisplayDecimals} minThreshold="0" />
        {(source || content) && <TooltipUnderline />}
      </span>
      {source && <NetworkFeeSourceIcon source={source} />}
    </span>
  ) : (
    <AmountWithUsdBalance
      amount={amount === undefined ? undefined : -amount}
      decimals={decimals}
      usd={usd === undefined ? undefined : -usd}
      symbol={symbol}
      isStable={isStable}
      allowWrap
      underline={Boolean(source || content)}
      suffix={source && <NetworkFeeSourceIcon source={source} />}
    />
  );

  const warningText = warning ? (
    <TooltipText>
      <span className="text-yellow-300">{warning}</span>
    </TooltipText>
  ) : null;

  if (!source) {
    if (!content && !warningText) {
      return value;
    }

    return (
      <StandardTooltip
        position="bottom-end"
        handleClassName="numbers"
        variant="none"
        content={
          warningText ? (
            <TooltipContent>
              {warningText}
              {content}
            </TooltipContent>
          ) : (
            content
          )
        }
      >
        {value}
      </StandardTooltip>
    );
  }

  return (
    <StandardTooltip
      position="bottom-end"
      handleClassName="numbers"
      variant="none"
      content={
        <TooltipContent>
          {warningText}
          <TooltipRows>
            {nativeFee && <TooltipRow label={t`Network fee`} value={nativeFee} />}
            <TooltipRow
              label={t`Paid from`}
              value={
                <span className="inline-flex items-center gap-4">
                  <NetworkFeeSourceIcon source={source} isDecorative />
                  {getNetworkFeeSourceLabel(source)}
                </span>
              }
            />
          </TooltipRows>
          {content && (typeof content === "string" ? <TooltipFootnote>{content}</TooltipFootnote> : content)}
        </TooltipContent>
      }
    >
      {value}
    </StandardTooltip>
  );
}

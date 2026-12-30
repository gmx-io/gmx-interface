import { t, Trans } from "@lingui/macro";
import { ReactNode } from "react";

import { WALLET_NETWORK_FEE_SOURCE } from "domain/synthetics/fees/networkFeeSource";
import type { NativeNetworkFeeEstimateResult } from "domain/synthetics/orders/orderTxnSender";

import { AmountWithUsdBalance } from "components/AmountWithUsd/AmountWithUsd";
import { SyntheticsInfoRow } from "components/SyntheticsInfoRow";
import StandardTooltip from "components/Tooltip/StandardTooltip";
import {
  TooltipContent,
  TooltipDivider,
  TooltipFootnote,
  TooltipRow,
  TooltipRows,
} from "components/Tooltip/TooltipBlocks";

import { NetworkFeeSourceIcon } from "./NetworkFeeSourceIcon";
import { NetworkFeeValue } from "./NetworkFeeValue";

type Props = {
  estimateResult: NativeNetworkFeeEstimateResult;
};

export function NativeNetworkFeeRow({ estimateResult }: Props) {
  const { estimate, isLoading, isUnavailable } = estimateResult;

  let value: ReactNode;
  if (isLoading) {
    value = "...";
  } else if (isUnavailable || !estimate) {
    value = "-";
  } else {
    const nativeTokenSymbol = estimate.symbol;
    const sourceExplanation = t`Wallet transactions pay gas in ${nativeTokenSymbol} from your Wallet`;

    value = (
      <NetworkFeeValue
        amount={estimate.totalFeeAmount}
        usd={estimate.totalFeeUsd}
        decimals={estimate.decimals}
        symbol={estimate.symbol}
        source={WALLET_NETWORK_FEE_SOURCE}
        tooltipContent={
          <TooltipContent>
            <TooltipRows>
              <TooltipRow
                label={t`Solana network fee`}
                value={
                  <AmountWithUsdBalance
                    amount={-estimate.networkFeeAmount}
                    decimals={estimate.decimals}
                    usd={-estimate.networkFeeUsd}
                    symbol={estimate.symbol}
                    allowWrap
                  />
                }
              />
              <TooltipRow
                label={t`Max keeper execution fee`}
                value={
                  <AmountWithUsdBalance
                    amount={-estimate.keeperFeeAmount}
                    decimals={estimate.decimals}
                    usd={-estimate.keeperFeeUsd}
                    symbol={estimate.symbol}
                    allowWrap
                  />
                }
              />
              {estimate.persistentRentAmount > 0n && (
                <TooltipRow
                  label={t`Persistent account rent`}
                  value={
                    <AmountWithUsdBalance
                      amount={-estimate.persistentRentAmount}
                      decimals={estimate.decimals}
                      usd={-estimate.persistentRentUsd}
                      symbol={estimate.symbol}
                      allowWrap
                    />
                  }
                />
              )}
              {estimate.refundableRentAmount > 0n && (
                <TooltipRow
                  label={t`Refundable order/position rent`}
                  value={
                    <AmountWithUsdBalance
                      amount={estimate.refundableRentAmount}
                      decimals={estimate.decimals}
                      usd={estimate.refundableRentUsd}
                      symbol={estimate.symbol}
                      signed
                      allowWrap
                      suffix={<NetworkFeeSourceIcon source={WALLET_NETWORK_FEE_SOURCE} />}
                    />
                  }
                  valueClassName="text-green-text"
                />
              )}
            </TooltipRows>
            <TooltipFootnote>
              <Trans>
                Includes Solana base and priority fees, the max keeper execution fee, and any one-time user or token
                account rent. Unused execution lamports and order or position rent deposits are refunded when they
                close; persistent account rent stays in those accounts.
              </Trans>
            </TooltipFootnote>
            <TooltipDivider />
            <TooltipFootnote>{sourceExplanation}</TooltipFootnote>
          </TooltipContent>
        }
      />
    );
  }

  const label = (
    <StandardTooltip
      handle={t`Network fee`}
      handleClassName="whitespace-nowrap"
      content={t`Blockchain gas fee (not GMX-specific). Doesn't impact your margin.`}
    />
  );

  return <SyntheticsInfoRow qa="network-fee" label={label} value={value} />;
}

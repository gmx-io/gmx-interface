import { Trans, t } from "@lingui/macro";
import { useState } from "react";

import { usePositionEditorPosition } from "context/SyntheticsStateContext/hooks/positionEditorHooks";
import {
  selectPositionEditorCollateralInputAmountAndUsd,
  selectPositionEditorSelectedCollateralToken,
} from "context/SyntheticsStateContext/selectors/positionEditorSelectors";
import { selectTradeboxAdvancedOptions } from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { useOrderTxnSender } from "domain/synthetics/orders/useOrderTxnSender";
import { formatLeverageParts } from "domain/synthetics/positions";
import { Operation } from "domain/synthetics/trade/usePositionEditorState";
import { formatUsdParts } from "lib/numbers";
import { EMPTY_ARRAY } from "lib/objects";

import { NativeNetworkFeeRow } from "components/NetworkFeeRow/NativeNetworkFeeRow";
import { UsdValue } from "components/NumericValue/UsdValue";
import StandardTooltip from "components/Tooltip/StandardTooltip";
import { ValueTransition } from "components/ValueTransition/ValueTransition";

import { ExpandableRow } from "../ExpandableRow";
import { NetworkFeeRow } from "../NetworkFeeRow/NetworkFeeRow";
import { SyntheticsInfoRow } from "../SyntheticsInfoRow";
import { TradeFeesRow } from "../TradeFeesRow/TradeFeesRow";
import { usePositionEditorData } from "./hooks/usePositionEditorData";
import { Options, usePositionEditorFees } from "./hooks/usePositionEditorFees";

const LOADING_NATIVE_NETWORK_FEE = { estimate: undefined, isLoading: true, isUnavailable: false };

export function PositionEditorAdvancedRows({ operation, gasPaymentParams, feeSource }: Options) {
  const position = usePositionEditorPosition();
  const collateralToken = useSelector(selectPositionEditorSelectedCollateralToken);
  const sender = useOrderTxnSender();
  const isGmsol = position?.marketInfo?.tradeMath === "gmsol";
  const nativeNetworkFee = isGmsol
    ? sender.getNativeNetworkFeeEstimate?.({
        action: operation === Operation.Deposit ? "increase" : "withdraw",
        marketInfo: position.marketInfo,
        hasPosition: true,
        sidecarEntries: EMPTY_ARRAY,
        payTokenAddress: operation === Operation.Deposit ? collateralToken?.address : undefined,
      })
    : undefined;

  const { collateralDeltaUsd } = useSelector(selectPositionEditorCollateralInputAmountAndUsd);

  const { nextCollateralUsd, nextLeverage } = usePositionEditorData({
    operation,
  });

  const { advancedDisplay } = useSelector(selectTradeboxAdvancedOptions);
  const [open, setOpen] = useState(advancedDisplay);

  const { fees, executionFee } = usePositionEditorFees({
    operation,
  });

  if (!position || collateralDeltaUsd === undefined) {
    return null;
  }

  return (
    <ExpandableRow
      title={t`Execution details`}
      open={open}
      onToggle={setOpen}
      wrapped
      contentClassName="flex flex-col gap-14"
    >
      <TradeFeesRow {...fees} feesType="edit" tradeMath={position.marketInfo?.tradeMath} shouldShowRebate={false} />
      {isGmsol ? (
        <NativeNetworkFeeRow estimateResult={nativeNetworkFee ?? LOADING_NATIVE_NETWORK_FEE} />
      ) : (
        <NetworkFeeRow executionFee={executionFee} gasPaymentParams={gasPaymentParams} feeSource={feeSource} />
      )}

      <SyntheticsInfoRow
        label={
          <StandardTooltip
            handle={<Trans>Margin ({position?.collateralToken?.symbol})</Trans>}
            content={t`Margin before pending borrow and funding fees`}
          />
        }
        value={
          <ValueTransition
            from={formatUsdParts(position?.collateralUsd)}
            to={
              collateralDeltaUsd !== undefined && collateralDeltaUsd > 0 && nextCollateralUsd !== undefined
                ? formatUsdParts(nextCollateralUsd)
                : undefined
            }
          />
        }
      />
      <SyntheticsInfoRow
        label={t`Leverage`}
        value={
          <ValueTransition from={formatLeverageParts(position?.leverage)} to={formatLeverageParts(nextLeverage)} />
        }
      />
      <SyntheticsInfoRow label={t`Size`} value={<UsdValue usd={position.sizeInUsd} />} />
    </ExpandableRow>
  );
}

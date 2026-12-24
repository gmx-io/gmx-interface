import { t, Trans } from "@lingui/macro";
import cx from "classnames";
import { useMemo } from "react";

import { DOCS_LINKS } from "config/links";
import {
  selectPositionSellerDecreaseAmounts,
  selectPositionSellerFees,
  selectPositionSellerPosition,
} from "context/SyntheticsStateContext/selectors/positionSellerSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { formatPercentage, PRECISION } from "lib/numbers";
import { bigMath } from "sdk/utils/bigmath";
import { getCappedPriceImpactPercentageFromFees } from "sdk/utils/fees";

import { SyntheticsInfoRow } from "components/SyntheticsInfoRow";
import StandardTooltip from "components/Tooltip/StandardTooltip";
import { TooltipContent, TooltipReadMore, TooltipText } from "components/Tooltip/TooltipBlocks";

export function PositionSellerPriceImpactFeesRow() {
  const { fees } = useSelector(selectPositionSellerFees);
  const position = useSelector(selectPositionSellerPosition);
  const decreaseAmounts = useSelector(selectPositionSellerDecreaseAmounts);

  const totalPriceImpactPercentage = getCappedPriceImpactPercentageFromFees({ fees, isSwap: false });

  const formattedPriceImpactPercentage =
    totalPriceImpactPercentage === undefined
      ? "..."
      : formatPercentage(totalPriceImpactPercentage, {
          bps: false,
          signed: true,
          displayDecimals: 3,
        });

  const isPriceImpactPositive = totalPriceImpactPercentage !== undefined && totalPriceImpactPercentage > 0;
  // gmsol applies the closing impact directly, with no stored impact from the increase to net against
  const isGmsol = position?.marketInfo?.tradeMath === "gmsol";

  const feesPercentage =
    position?.marketInfo?.tradeMath === "gmsol"
      ? decreaseAmounts && decreaseAmounts.sizeDeltaUsd > 0n
        ? -bigMath.mulDiv(decreaseAmounts.positionFeeUsd, PRECISION, decreaseAmounts.sizeDeltaUsd)
        : undefined
      : fees?.positionFee?.precisePercentage ?? 0n;

  const { formattedTotalFeePercentage, isTotalFeePositive } = useMemo(() => {
    if (feesPercentage === undefined) {
      return {
        formattedTotalFeePercentage: "...",
        isTotalFeePositive: false,
      };
    }

    let adjustedFeesPercentage = feesPercentage;

    return {
      formattedTotalFeePercentage: formatPercentage(adjustedFeesPercentage, {
        bps: false,
        signed: true,
        displayDecimals: 3,
      }),
      isTotalFeePositive: adjustedFeesPercentage > 0,
    };
  }, [feesPercentage]);

  return (
    <SyntheticsInfoRow
      label={
        <>
          <StandardTooltip
            handle={isGmsol ? t`Price impact` : t`Net price impact`}
            content={
              <TooltipContent>
                <TooltipText>
                  <Trans>Price impact from closing. Positive values benefit you.</Trans>
                </TooltipText>
                <TooltipReadMore href={DOCS_LINKS.priceImpact} />
              </TooltipContent>
            }
          />{" "}
          / {t`fees`}
        </>
      }
      value={
        <>
          <span
            className={cx({
              "text-green-text": isPriceImpactPositive,
            })}
          >
            {formattedPriceImpactPercentage}
          </span>{" "}
          /{" "}
          <span
            className={cx({
              "text-green-text": isTotalFeePositive,
            })}
          >
            {formattedTotalFeePercentage}
          </span>
        </>
      }
    />
  );
}

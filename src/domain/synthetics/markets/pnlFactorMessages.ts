import { t } from "@lingui/macro";

import {
  expandDecimals,
  formatAmount,
  formatPercentage,
  PERCENT_PRECISION_DECIMALS,
  roundUpDivision,
  trimZeroDecimals,
} from "lib/numbers";
import { bigMath } from "sdk/utils/bigmath";

const PNL_FACTOR_DISPLAY_STEP = expandDecimals(1, PERCENT_PRECISION_DECIMALS - 2);

export function getWithdrawalPnlFactorExceededMessage(p: {
  isLong: boolean;
  pnlToPoolFactor: bigint;
  maxPnlFactor: bigint;
}) {
  const [pnlToPoolFactor, maxPnlFactor] = getDisplayedPnlFactors(p.pnlToPoolFactor, p.maxPnlFactor);
  const pnlToPoolRatioText = formatPnlFactorPercentage(pnlToPoolFactor);
  const maxPnlRatioText = formatPnlFactorPercentage(maxPnlFactor);

  return p.isLong
    ? t`Withdrawal unavailable: selling this amount would raise long traders' PnL-to-pool ratio to ${pnlToPoolRatioText}, above the ${maxPnlRatioText} limit. Try a smaller amount or try again later`
    : t`Withdrawal unavailable: selling this amount would raise short traders' PnL-to-pool ratio to ${pnlToPoolRatioText}, above the ${maxPnlRatioText} limit. Try a smaller amount or try again later`;
}

export function getDisplayedPnlFactors(pnlToPoolFactor: bigint, maxPnlFactor: bigint): [bigint, bigint] {
  if (formatPercentage(pnlToPoolFactor, { bps: false }) !== formatPercentage(maxPnlFactor, { bps: false })) {
    return [pnlToPoolFactor, maxPnlFactor];
  }

  return [
    roundUpDivision(pnlToPoolFactor, PNL_FACTOR_DISPLAY_STEP) * PNL_FACTOR_DISPLAY_STEP,
    (maxPnlFactor / PNL_FACTOR_DISPLAY_STEP) * PNL_FACTOR_DISPLAY_STEP,
  ];
}

function formatPnlFactorPercentage(factor: bigint) {
  return `${trimZeroDecimals(formatAmount(bigMath.abs(factor), PERCENT_PRECISION_DECIMALS, 2))}%`;
}

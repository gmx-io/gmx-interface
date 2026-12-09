import { HIGH_PRICE_IMPACT_BPS } from "config/factors";
import { getFeeItem, getTotalFeeItem } from "domain/synthetics/fees";
import { Operation } from "domain/synthetics/markets/types";
import { convertToUsd, getMidPrice } from "domain/synthetics/tokens";
import { parseValue } from "lib/numbers";
import { gmsolUsdToAppUsd } from "sdk/utils/gmsol/units";
import type { GmSwapFees } from "sdk/utils/trade/types";

import type { PoolLiquidityField, PoolLiquidityFormState } from "./poolLiquidityForm";
import type { GmsolLiquidityQuote } from "./simulateLiquidity";

export function getGmsolLiquidityDisplay({
  fields,
  fees,
  quote,
  operation,
}: {
  fields: PoolLiquidityField[];
  fees: PoolLiquidityFormState["fees"];
  quote: GmsolLiquidityQuote | undefined;
  operation: Operation;
}) {
  const displayFields = fields.map((field) => ({
    ...field,
    usd: convertToUsd(
      parseValue(field.value || "0", field.token.decimals),
      field.token.decimals,
      field.token.prices?.minPrice
    ),
  }));
  const basisUsd = displayFields.every((field) => field.usd !== undefined)
    ? displayFields.reduce((sum, field) => sum + field.usd!, 0n)
    : undefined;
  let logicalFees: GmSwapFees | undefined;
  if (quote && basisUsd !== undefined && basisUsd > 0n && quote.displayPriceImpactUsd20 !== undefined) {
    const feeValues = fees.map(({ token, amount }) => convertToUsd(amount, token.decimals, getMidPrice(token.prices)));
    if (feeValues.length > 0 && feeValues.every((value) => value !== undefined)) {
      const protocolFee = getFeeItem(-feeValues.reduce<bigint>((sum, value) => sum + value!, 0n), basisUsd);
      // Price impact is signed; the unit converter accepts unsigned magnitudes.
      const impactUsd20 = quote.displayPriceImpactUsd20;
      const impactUsd = impactUsd20 < 0n ? -gmsolUsdToAppUsd(-impactUsd20) : gmsolUsdToAppUsd(impactUsd20);
      logicalFees = {
        swapFee: operation === Operation.Shift ? undefined : protocolFee,
        shiftFee: operation === Operation.Shift ? protocolFee : undefined,
        swapPriceImpact: getFeeItem(impactUsd, basisUsd),
        totalFees: getTotalFeeItem([protocolFee]),
      };
    }
  }
  const impact = logicalFees?.swapPriceImpact;
  return {
    fields: displayFields,
    logicalFees,
    highPriceImpact: Boolean(impact && impact.deltaUsd < 0n && -impact.bps >= HIGH_PRICE_IMPACT_BPS),
  };
}

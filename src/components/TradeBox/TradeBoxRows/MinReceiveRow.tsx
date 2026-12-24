import { Trans } from "@lingui/macro";

import {
  selectTradeboxCollateralToken,
  selectTradeboxSwapAmounts,
  selectTradeboxToToken,
  selectTradeboxTradeFlags,
} from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import { selectTradeboxMinCollateralOutput } from "context/SyntheticsStateContext/selectors/transactionsSelectors/tradeBoxOrdersSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { applySlippageToMinOut } from "domain/synthetics/trade";
import type { Token } from "domain/tokens";
import { expandDecimals, formatAmountFree, formatBalanceAmount, formatTokenAmount } from "lib/numbers";

import { SyntheticsInfoRow } from "components/SyntheticsInfoRow";

// More than the total supply of any token, so a bigger amount can't be real (e.g. a 15-digit BTC pay into PEPE):
// it reads "> 1,000,000,000,000,000.00 PEPE" and stays inside the row; real amounts stay exact
const MAX_REAL_TOKEN_AMOUNT = "1000000000000000";

function formatMinReceive(amount: bigint, token: Token, isSwap: boolean) {
  if (amount > BigInt(MAX_REAL_TOKEN_AMOUNT) * expandDecimals(1, token.decimals)) {
    return formatTokenAmount(amount, token.decimals, token.symbol, {
      useCommas: true,
      displayDecimals: 2,
      maxThreshold: MAX_REAL_TOKEN_AMOUNT,
    });
  }

  return isSwap
    ? formatBalanceAmount(amount, token.decimals, token.symbol, { isStable: token.isStable })
    : `${formatAmountFree(amount, token.decimals)} ${token.symbol}`;
}

export function MinReceiveRow({ allowedSlippage }: { allowedSlippage: number }) {
  const { isMarket, isSwap } = useSelector(selectTradeboxTradeFlags);
  const swapAmounts = useSelector(selectTradeboxSwapAmounts);

  const toToken = useSelector(selectTradeboxToToken);

  const collateral = useSelector(selectTradeboxCollateralToken);
  const minCollateralOutput = useSelector(selectTradeboxMinCollateralOutput);
  const token = isSwap ? toToken : collateral;
  const minOutput = isSwap ? swapAmounts?.minOutputAmount : minCollateralOutput;
  if (minOutput === undefined || !token) {
    return null;
  }

  // For both directions, display the on-chain minimum after slippage.
  // "from": minOutputAmount is the expected output, slippage reduces it
  // "to": minOutputAmount is inflated so that after slippage it equals the desired amount
  const displayMinReceive = isSwap && isMarket ? applySlippageToMinOut(allowedSlippage, minOutput) : minOutput;

  return (
    <SyntheticsInfoRow label={<Trans>Minimum receive</Trans>} valueClassName="numbers">
      {formatMinReceive(displayMinReceive, token, isSwap)}
    </SyntheticsInfoRow>
  );
}

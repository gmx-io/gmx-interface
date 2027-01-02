import { Trans } from "@lingui/macro";

import {
  selectTradeboxCollateralToken,
  selectTradeboxSwapAmounts,
  selectTradeboxToToken,
  selectTradeboxTradeFlags,
} from "context/SyntheticsStateContext/selectors/tradeboxSelectors";
import { selectTradeboxMinCollateralOutput } from "context/SyntheticsStateContext/selectors/transactionsSelectors/tradeBoxOrdersSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { getExternalOrderSwapMinimum } from "domain/synthetics/externalSwaps/orderSwap";
import { applySlippageToMinOut } from "domain/synthetics/trade";
import { useChainId } from "lib/chains";
import { formatAmountFree, formatBalanceAmount } from "lib/numbers";

import { SyntheticsInfoRow } from "components/SyntheticsInfoRow";

export function MinReceiveRow({ allowedSlippage }: { allowedSlippage: number }) {
  const { chainId } = useChainId();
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
  const externalSwapQuote = swapAmounts?.swapStrategy?.externalSwapQuote;
  const externalMinimum =
    isSwap && externalSwapQuote ? getExternalOrderSwapMinimum(chainId, externalSwapQuote) : undefined;
  const displayMinReceive =
    externalMinimum ?? (isSwap && isMarket ? applySlippageToMinOut(allowedSlippage, minOutput) : minOutput);

  return (
    <SyntheticsInfoRow label={<Trans>Minimum receive</Trans>} valueClassName="numbers break-all !whitespace-normal">
      {isSwap
        ? formatBalanceAmount(displayMinReceive, token.decimals, token.symbol, { isStable: token.isStable })
        : `${formatAmountFree(displayMinReceive, token.decimals)} ${token.symbol}`}
    </SyntheticsInfoRow>
  );
}

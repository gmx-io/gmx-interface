import { GMSOL_NATIVE_TOKEN } from "config/gmsol/tokens";
import type { TokenData } from "domain/synthetics/tokens";

import type { PoolLiquidityFormState } from "./poolLiquidityForm";
import type { GmsolLiquidityQuote } from "./simulateLiquidity";

/** Map the displayed direct deposit fields to protocol amounts without counting a shared mint twice. */
export function getGmsolDepositAmounts({
  marketMint,
  longMint,
  shortMint,
  payMint,
  isGlv,
  pair,
  firstAmount,
  secondAmount,
}: {
  marketMint: string;
  longMint: string;
  shortMint: string;
  payMint: string;
  isGlv: boolean;
  pair: boolean;
  firstAmount: bigint;
  secondAmount: bigint;
}) {
  const marketTokenAmount = isGlv && payMint === marketMint ? firstAmount : undefined;
  const longAmount = marketTokenAmount === undefined && payMint === longMint ? firstAmount : 0n;
  const shortAmount =
    longMint === shortMint
      ? 0n
      : pair
        ? secondAmount
        : marketTokenAmount === undefined && payMint === shortMint
          ? firstAmount
          : 0n;
  return { longAmount, shortAmount, marketTokenAmount };
}

export function getGmsolLiquidityQuoteAmounts({
  quote,
  lp,
  long,
  short,
  native,
  toToken,
  receiveNativeSol,
}: {
  quote: GmsolLiquidityQuote | undefined;
  lp: TokenData | undefined;
  long: TokenData | undefined;
  short: TokenData | undefined;
  native: TokenData | undefined;
  toToken: TokenData | undefined;
  receiveNativeSol: boolean;
}): Pick<PoolLiquidityFormState, "outputs" | "fees"> {
  const fees =
    quote && long && short
      ? long.address === short.address
        ? [{ token: long, amount: quote.longTokenFee + quote.shortTokenFee }]
        : [
            { token: long, amount: quote.longTokenFee },
            { token: short, amount: quote.shortTokenFee },
          ]
      : [];
  if (!quote || !lp || !long || !short) return { outputs: [], fees };

  let outputs: PoolLiquidityFormState["outputs"];
  switch (quote.kind) {
    case "shift":
      outputs = toToken
        ? [{ token: toToken, amount: quote.outputAmount, minimum: quote.params.min_to_market_token_amount }]
        : [];
      break;
    case "deposit":
    case "glvDeposit":
      outputs = [{ token: lp, amount: quote.outputAmount, minimum: quote.params.min_receive_amount }];
      break;
    case "withdrawal":
    case "glvWithdrawal": {
      const receiveToken = (token: TokenData) =>
        token.address === GMSOL_NATIVE_TOKEN.wrappedAddress && receiveNativeSol && native ? native : token;
      if (long.address === short.address) {
        outputs = [
          {
            token: receiveToken(long),
            amount: quote.longOutputAmount + quote.shortOutputAmount,
            minimum:
              quote.params.min_long_receive_amount !== undefined && quote.params.min_short_receive_amount !== undefined
                ? quote.params.min_long_receive_amount + quote.params.min_short_receive_amount
                : undefined,
          },
        ];
      } else {
        outputs = [
          {
            token: receiveToken(long),
            amount: quote.longOutputAmount,
            minimum: quote.params.min_long_receive_amount,
          },
          {
            token: receiveToken(short),
            amount: quote.shortOutputAmount,
            minimum: quote.params.min_short_receive_amount,
          },
        ];
      }
      break;
    }
  }
  return { outputs, fees };
}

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

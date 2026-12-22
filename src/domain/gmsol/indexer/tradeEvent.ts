export function decodeTradeEventFlags(value: string) {
  const flags = BigInt(value);
  return {
    isLong: (flags & 1n) !== 0n,
    isLongCollateral: (flags & 2n) !== 0n,
    isIncrease: (flags & 4n) !== 0n,
  };
}

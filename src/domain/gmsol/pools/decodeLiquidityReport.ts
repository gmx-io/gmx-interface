// Borsh reports from the pinned 0.11.0 SDK, protocol revision 7fe4008292ff.
// Amounts and prices use u128; deposit price impact uses i128 (USD20).
function reportReader(encoded: string, length: number) {
  const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
  if (bytes.length !== length) throw new Error("Unsupported Solana liquidity report layout");
  const view = new DataView(bytes.buffer);
  return (offset: number) => view.getBigUint64(offset, true) + (view.getBigUint64(offset + 8, true) << 64n);
}

export function decodeGmsolDepositReport(encoded: string) {
  const read = reportReader(encoded, 224);
  const impact = read(144);
  return {
    minted: read(128),
    priceImpactUsd20: impact >= 1n << 127n ? impact - (1n << 128n) : impact,
    longTokenFee: read(160) + read(176),
    shortTokenFee: read(192) + read(208),
  };
}

export function decodeGmsolWithdrawalReport(encoded: string) {
  const read = reportReader(encoded, 208);
  return {
    longTokenFee: read(112) + read(128),
    shortTokenFee: read(144) + read(160),
    longTokenOutput: read(176),
    shortTokenOutput: read(192),
  };
}

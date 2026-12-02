// Borsh reports from the pinned 0.11.0 SDK, protocol revision 7fe4008292ff.
// Amounts and prices use u128; deposit price impact uses i128 (USD20).
// crates/model/src/action/{deposit,withdraw}.rs and params/fee.rs (Borsh field order).
const U64_BYTES = 8;
const U64_BITS = 64n;
const U128_BITS = 128n;
const I128_SIGN_BIT = 1n << (U128_BITS - 1n);
const U128_MODULUS = 1n << U128_BITS;
const DEPOSIT_REPORT_LAYOUT = {
  byteLength: 224,
  minted: 128,
  priceImpact: 144,
  longTokenReceiverFee: 160,
  longTokenPoolFee: 176,
  shortTokenReceiverFee: 192,
  shortTokenPoolFee: 208,
} as const;
const WITHDRAWAL_REPORT_LAYOUT = {
  byteLength: 208,
  longTokenReceiverFee: 112,
  longTokenPoolFee: 128,
  shortTokenReceiverFee: 144,
  shortTokenPoolFee: 160,
  longTokenOutput: 176,
  shortTokenOutput: 192,
} as const;

function reportReader(encoded: string, length: number) {
  const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
  if (bytes.length !== length) throw new Error("Unsupported Solana liquidity report layout");
  const view = new DataView(bytes.buffer);
  return (offset: number) =>
    view.getBigUint64(offset, true) + (view.getBigUint64(offset + U64_BYTES, true) << U64_BITS);
}

export function decodeGmsolDepositReport(encoded: string) {
  const read = reportReader(encoded, DEPOSIT_REPORT_LAYOUT.byteLength);
  const impact = read(DEPOSIT_REPORT_LAYOUT.priceImpact);
  return {
    minted: read(DEPOSIT_REPORT_LAYOUT.minted),
    priceImpactUsd20: impact >= I128_SIGN_BIT ? impact - U128_MODULUS : impact,
    longTokenFee: read(DEPOSIT_REPORT_LAYOUT.longTokenReceiverFee) + read(DEPOSIT_REPORT_LAYOUT.longTokenPoolFee),
    shortTokenFee: read(DEPOSIT_REPORT_LAYOUT.shortTokenReceiverFee) + read(DEPOSIT_REPORT_LAYOUT.shortTokenPoolFee),
  };
}

export function decodeGmsolWithdrawalReport(encoded: string) {
  const read = reportReader(encoded, WITHDRAWAL_REPORT_LAYOUT.byteLength);
  return {
    longTokenFee: read(WITHDRAWAL_REPORT_LAYOUT.longTokenReceiverFee) + read(WITHDRAWAL_REPORT_LAYOUT.longTokenPoolFee),
    shortTokenFee:
      read(WITHDRAWAL_REPORT_LAYOUT.shortTokenReceiverFee) + read(WITHDRAWAL_REPORT_LAYOUT.shortTokenPoolFee),
    longTokenOutput: read(WITHDRAWAL_REPORT_LAYOUT.longTokenOutput),
    shortTokenOutput: read(WITHDRAWAL_REPORT_LAYOUT.shortTokenOutput),
  };
}

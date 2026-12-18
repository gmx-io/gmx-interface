import { expect, it } from "vitest";

import { decodeGmsolDepositReport, decodeGmsolWithdrawalReport } from "../decodeLiquidityReport";

function encoded(length: number, values: Record<number, bigint>) {
  const bytes = new Uint8Array(length);
  const view = new DataView(bytes.buffer);
  for (const [offset, value] of Object.entries(values)) {
    const unsigned = BigInt.asUintN(128, value);
    view.setBigUint64(Number(offset), unsigned & ((1n << 64n) - 1n), true);
    view.setBigUint64(Number(offset) + 8, unsigned >> 64n, true);
  }
  return btoa(String.fromCharCode(...bytes));
}
it("decodes u128 amounts without losing precision and sign extends the i128 price impact", () => {
  expect(
    decodeGmsolDepositReport(encoded(224, { 128: 1n << 90n, 144: -123n, 160: 2n, 176: 3n, 192: 5n, 208: 7n }))
  ).toEqual({
    minted: 1n << 90n,
    priceImpactUsd20: -123n,
    longTokenFee: 5n,
    shortTokenFee: 12n,
  });
  expect(
    decodeGmsolWithdrawalReport(encoded(208, { 112: 2n, 128: 3n, 144: 5n, 160: 7n, 176: 1n << 90n, 192: 8n }))
  ).toEqual({
    longTokenFee: 5n,
    shortTokenFee: 12n,
    longTokenOutput: 1n << 90n,
    shortTokenOutput: 8n,
  });
});
it("rejects truncated reports and a report of another operation", () => {
  expect(() => decodeGmsolDepositReport(encoded(208, {}))).toThrow(/layout/);
  expect(() => decodeGmsolWithdrawalReport(encoded(224, {}))).toThrow(/layout/);
  expect(() => decodeGmsolWithdrawalReport("AA==")).toThrow(/layout/);
});

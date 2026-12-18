import { bigMath } from "sdk/utils/bigmath";

import { decodeGmsolDepositReport } from "./decodeLiquidityReport";

// Pinned 0.11.0 / 7fe4008292ff: DepositParams precede the report amounts.
// Market.state.pools.swap_impact.pool, including the 8-byte discriminator.
const SWAP_IMPACT_POOL_OFFSET = 2040;
const MARKET_ACCOUNT_SIZE = 9176;
const MARKET_DISCRIMINATOR = [219, 190, 213, 55, 0, 227, 198, 154];

/** Display the impact actually applied by Deposit::execute_deposit, in USD20.
 * The report's raw impact precedes per-side rounding and the positive pool cap.
 * All amounts and prices come from the quote's report and the same pool snapshot.
 */
export function getGmsolDepositDisplayImpact(report: string, marketData: string, supply: bigint): bigint {
  const impact = decodeGmsolDepositReport(report).priceImpactUsd20;
  if (impact === 0n || (impact > 0n && supply === 0n)) return 0n;
  const reportBytes = Uint8Array.from(atob(report), (character) => character.charCodeAt(0));
  const reportView = new DataView(reportBytes.buffer);
  const read = (view: DataView, offset: number) =>
    view.getBigUint64(offset, true) + (view.getBigUint64(offset + 8, true) << 64n);
  const amounts = [read(reportView, 0), read(reportView, 16)];
  const prices = [
    { min: read(reportView, 64), max: read(reportView, 80) },
    { min: read(reportView, 96), max: read(reportView, 112) },
  ];
  const values = amounts.map((amount, side) => amount * ((prices[side].min + prices[side].max) / 2n));
  const totalValue = values[0] + values[1];
  if (totalValue === 0n || prices.some((price) => price.min <= 0n || price.max < price.min)) {
    throw new Error("Invalid Solana deposit report prices");
  }
  const bytes = Uint8Array.from(atob(marketData), (character) => character.charCodeAt(0));
  if (
    bytes.length !== MARKET_ACCOUNT_SIZE ||
    bytes[8] !== 0 ||
    MARKET_DISCRIMINATOR.some((byte, index) => bytes[index] !== byte)
  )
    throw new Error("Unsupported Solana pool account layout");
  const view = new DataView(bytes.buffer);
  const pure = bytes[SWAP_IMPACT_POOL_OFFSET] !== 0;
  let longPool = read(view, SWAP_IMPACT_POOL_OFFSET + 16);
  let shortPool = read(view, SWAP_IMPACT_POOL_OFFSET + 32);
  let applied = 0n;
  for (const side of [0, 1]) {
    if (amounts[side] === 0n) continue;
    const share = (impact * values[side]) / totalValue;
    if (share > 0n) {
      const opposite = 1 - side;
      const price = prices[opposite].max;
      const available = pure
        ? opposite === 0
          ? (longPool + 1n) / 2n
          : longPool / 2n
        : opposite === 0
          ? longPool
          : shortPool;
      const amount = bigMath.min(share / price, available);
      if (pure || opposite === 0) longPool -= amount;
      else shortPool -= amount;
      applied += amount * price;
    } else if (share < 0n) {
      const price = prices[side].min;
      applied -= ((-share + price - 1n) / price) * price;
    }
  }
  return applied;
}

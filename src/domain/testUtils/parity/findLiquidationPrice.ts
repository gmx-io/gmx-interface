import { BASIS_POINTS_DIVISOR_BIGINT } from "sdk/configs/factors";

const BRACKET_BPS = 500n;
const BISECTION_STEPS = 20;

const movePrice = (price: bigint, bps: bigint) =>
  (price * (BASIS_POINTS_DIVISOR_BIGINT + bps)) / BASIS_POINTS_DIVISOR_BIGINT;

/**
 * The index price where the position becomes liquidatable, bisected around the app price; none outside that bracket.
 * A position liquidatable at the mark and at every price asked up to `maxDistanceBps` towards safety has no such price:
 * the app shows the mark for it.
 */
export async function findLiquidationPrice(p: {
  appPrice: bigint;
  markPrice: bigint;
  maxDistanceBps: bigint;
  isLong: boolean;
  isLiquidatableAt: (indexPrice: bigint) => Promise<boolean>;
}): Promise<bigint | undefined> {
  const { appPrice, markPrice, maxDistanceBps, isLiquidatableAt } = p;
  const towardsSafety = p.isLong ? 1n : -1n;
  let safe = movePrice(appPrice, towardsSafety * BRACKET_BPS);
  let unsafe = movePrice(appPrice, -towardsSafety * BRACKET_BPS);

  const [isSafeLiquidatable, isUnsafeLiquidatable] = await Promise.all([
    isLiquidatableAt(safe),
    isLiquidatableAt(unsafe),
  ]);

  if (isSafeLiquidatable && isUnsafeLiquidatable) {
    const pricesTowardsSafety: bigint[] = [];

    for (let distanceBps = 0n; distanceBps <= maxDistanceBps; distanceBps += BRACKET_BPS) {
      pricesTowardsSafety.push(movePrice(markPrice, towardsSafety * distanceBps));
    }

    const results = await Promise.all(pricesTowardsSafety.map(isLiquidatableAt));

    return results.every(Boolean) ? markPrice : undefined;
  }

  if (isSafeLiquidatable || !isUnsafeLiquidatable) {
    return undefined;
  }

  for (let i = 0; i < BISECTION_STEPS; i++) {
    const mid = (safe + unsafe) / 2n;

    if (await isLiquidatableAt(mid)) {
      unsafe = mid;
    } else {
      safe = mid;
    }
  }

  return (safe + unsafe) / 2n;
}

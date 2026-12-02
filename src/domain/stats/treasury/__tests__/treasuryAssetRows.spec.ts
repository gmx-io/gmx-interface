import { describe, expect, it } from "vitest";

import type { Market, MarketsData } from "domain/synthetics/markets/types";
import { ARBITRUM } from "sdk/configs/chains";
import { getTokensMap } from "sdk/configs/tokens";

import { getTreasuryAssetRows } from "../treasuryAssetRows";
import type { TreasuryBalanceAsset } from "../types";

const USDC = "0xaf88d065e77c8cC2239327C5EDb3A432268e5831";
const WBTC = "0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f";
const GM_ETH = "0x70d95587d40A2caf56bd97485aB3Eec10Bee6336";
const GLV_WETH_USDC = "0x528A5bac7E746C9A509A1f4F6dF58A03d44279F9";
const VENUS_USDC = "0x7D8609f8da70fF9027E9bc5229Af4F6727662707";
const VENUS_GM_ETH = "0x9bb8cEc9C0d46F53b4f2173BB2A0221F66c353cC";
const PENDLE_MARKET = "0x358925d171380e05b12036a2bf7051704cb85fab";

const usd = (n: number) => BigInt(Math.round(n * 100)) * 10n ** 28n;
const tokens = getTokensMap(ARBITRUM);
const markets: MarketsData = { [GM_ETH]: { name: "ETH/USD [WETH-USDC]" } as Market };

function asset(fields: Partial<TreasuryBalanceAsset> & Pick<TreasuryBalanceAsset, "address" | "type">) {
  return { balance: 0n, usdValue: 0n, chainId: ARBITRUM, ...fields } as TreasuryBalanceAsset;
}

describe("treasury asset rows", () => {
  it("names each kind of asset, counts it in its own units, and puts the largest first", () => {
    const rows = getTreasuryAssetRows(
      [
        asset({
          address: USDC,
          type: "token",
          balance: 1_500_000n,
          usdValue: usd(1.5),
          token: tokens[USDC],
          decimals: 6,
        }),
        asset({ address: WBTC, type: "token", balance: 50_000_000n, usdValue: usd(30_000), token: tokens[WBTC] }),
        asset({ address: GM_ETH, type: "gmxV2", balance: 2n * 10n ** 18n, usdValue: usd(3), decimals: 18 }),
        asset({ address: GLV_WETH_USDC, type: "glv", balance: 10n ** 18n, usdValue: usd(1.2), decimals: 18 }),
        asset({ address: VENUS_USDC, type: "venus", balance: 7_000_000n, usdValue: usd(7), decimals: 6 }),
        asset({ address: VENUS_GM_ETH, type: "venus", balance: 10n ** 18n, usdValue: usd(1.4), decimals: 18 }),
        asset({ address: `42161-${PENDLE_MARKET}-pt`, type: "pendle", balance: usd(500), usdValue: usd(500) }),
      ],
      { [ARBITRUM]: markets }
    );

    expect(rows.map((r) => [r.name, r.icon, r.type, r.amount, r.usd])).toEqual([
      // the asset held, not the token it stands for in the app (BTC)
      ["WBTC", "BTC", "token", 0.5, 30_000],
      // a Pendle position has only a USD value
      ["PT 0x3589…5fab", "PENDLE", "pendle", undefined, 500],
      // a Venus deposit counts in its underlying token, here USDC
      ["USDC", "USDC", "venus", 7, 7],
      ["GM: ETH/USD [WETH-USDC]", "GM", "gmxV2", 2, 3],
      ["USDC", "USDC", "token", 1.5, 1.5],
      ["GM: ETH/USD [WETH-USDC]", "GM", "venus", 1, 1.4],
      ["GLV [WETH-USDC]", "GLV", "glv", 1, 1.2],
    ]);
  });

  it("merges the same asset held the same way on one chain, and keeps other holdings apart", () => {
    const usdc = (usdValue: number) =>
      asset({ address: USDC, type: "token", balance: 1_000_000n, usdValue: usd(usdValue), token: tokens[USDC] });
    const rows = getTreasuryAssetRows(
      [usdc(1), asset({ ...usdc(2), address: USDC.toLowerCase() }), asset({ ...usdc(4), type: "uniswapV3" })],
      {}
    );

    expect(rows.map((r) => [r.type, r.amount, r.usd])).toEqual([
      ["uniswapV3", 1, 4],
      ["token", 2, 3],
    ]);
  });
});

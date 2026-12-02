import { USD_DECIMALS } from "config/factors";
import { GLV_MARKETS } from "config/markets";
import type { MarketsData } from "domain/synthetics/markets/types";
import { bigintToNumber } from "lib/numbers";
import type { ContractsChainId } from "sdk/configs/chains";
import { getTokensMap } from "sdk/configs/tokens";
import { getVenusDeployment } from "sdk/configs/venus";
import type { Token } from "sdk/utils/tokens/types";

import type { TreasuryBalanceAsset, TreasuryEntryType } from "./types";

/** One asset of the treasury, named for a table: the treasury hooks give addresses, this gives names. */
export type TreasuryAssetRow = {
  key: string;
  chainId: ContractsChainId;
  type: TreasuryEntryType;
  /** "USDC", "GM: ETH/USD [WETH-USDC]", "GLV [WETH-USDC]", "PT 0x3589…7fab" (a Pendle position by its market) */
  name: string;
  /** The icon's token symbol: the token itself, GM or GLV for pool tokens, PENDLE for Pendle positions. */
  icon: string;
  /** In the asset's own units; undefined when only its USD value is known (Pendle LP, PT and YT). */
  amount: number | undefined;
  usd: number;
};

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const short = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;
/** A token by the asset held (WBTC, not the BTC it stands for), its icon by the app's symbol. */
const tokenName = (token: Token) => ({ name: token.assetSymbol ?? token.symbol, icon: token.symbol, known: true });

function byAddress<T>(map: Record<string, T> | undefined, address: string): T | undefined {
  if (!map) return undefined;
  return map[address] ?? Object.entries(map).find(([key]) => same(key, address))?.[1];
}

function nameAndIcon(
  asset: TreasuryBalanceAsset,
  markets: MarketsData | undefined
): { name: string; icon: string; known: boolean } {
  const tokens = getTokensMap(asset.chainId);
  const market = (address: string) => byAddress(markets, address);
  switch (asset.type) {
    case "gmxV2": {
      const m = market(asset.address);
      return { name: m ? `GM: ${m.name}` : `GM ${short(asset.address)}`, icon: "GM", known: true };
    }
    case "glv": {
      const glv = byAddress(GLV_MARKETS[asset.chainId], asset.address);
      const long = glv && byAddress(tokens, glv.longTokenAddress)?.symbol;
      const shortToken = glv && byAddress(tokens, glv.shortTokenAddress)?.symbol;
      return {
        name: long && shortToken ? `GLV [${long}-${shortToken}]` : `GLV ${short(asset.address)}`,
        icon: "GLV",
        known: true,
      };
    }
    case "venus": {
      // the vToken's underlying: a token or a GM token, counted in its own units
      const vToken = getVenusDeployment(asset.chainId)?.vTokens.find((v) => same(v.vTokenAddress, asset.address));
      const underlying = vToken && byAddress(tokens, vToken.underlyingAddress);
      if (underlying) return tokenName(underlying);
      const m = vToken && market(vToken.underlyingAddress);
      if (m) return { name: `GM: ${m.name}`, icon: "GM", known: true };
      return { name: vToken?.symbol ?? short(asset.address), icon: "", known: true };
    }
    case "pendle": {
      // rewards carry their token; a position is "<chainId>-<market>-<lp|pt|yt>" and has only a USD value
      if (asset.token) return tokenName(asset.token);
      const [, marketAddress = "", part = ""] = asset.address.split("-");
      return { name: `${part.toUpperCase()} ${short(marketAddress)}`, icon: "PENDLE", known: false };
    }
    default:
      return asset.token ? tokenName(asset.token) : { name: short(asset.address), icon: "", known: true };
  }
}

/**
 * The treasury's assets as table rows, largest first. Rows of one asset on one chain held the same way (the hooks
 * already add up the wallets) are merged.
 */
export function getTreasuryAssetRows(
  assets: TreasuryBalanceAsset[],
  marketsByChain: Partial<Record<number, MarketsData>>
): TreasuryAssetRow[] {
  const rows = new Map<string, TreasuryAssetRow>();
  for (const asset of assets) {
    const key = `${asset.chainId}-${asset.type}-${asset.address.toLowerCase()}`;
    const { name, icon, known } = nameAndIcon(asset, marketsByChain[asset.chainId]);
    const decimals = asset.decimals ?? asset.token?.decimals;
    const amount = known && decimals !== undefined ? bigintToNumber(asset.balance, decimals) : undefined;
    const usd = bigintToNumber(asset.usdValue, USD_DECIMALS);
    const row = rows.get(key);
    if (row) {
      row.usd += usd;
      row.amount = row.amount === undefined || amount === undefined ? undefined : row.amount + amount;
    } else {
      rows.set(key, { key, chainId: asset.chainId, type: asset.type, name, icon, amount, usd });
    }
  }
  return [...rows.values()].sort((a, b) => b.usd - a.usd);
}

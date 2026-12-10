import type { Prices } from "@gmsol-labs/gmsol-sdk";
import { address, getAddressEncoder, getProgramDerivedAddress, type Base58EncodedBytes } from "@solana/kit";

import { GMSOL_FALLBACK_MINT_LABELS, GMSOL_GLV_METADATA_BY_MINT } from "config/gmsol/gtPoints";
import { GMSOL_MARKETS } from "config/gmsol/markets";
import { GMSOL_LP_PROGRAM_ID, GMSOL_STORE_PROGRAM_ID } from "config/gmsol/program";
import { getGmsolToken } from "config/gmsol/tokenLookup";
import { loadGmsolSdk, type GmsolSdk } from "domain/gmsol/loadGmsolSdk";
import { buildGmsolTokensData } from "domain/gmsol/tokens/buildGmsolTokensData";
import { fetchGmsolPrices } from "domain/gmsol/tokens/fetchGmsolPrices";
import { getGmsolMarketAddress } from "domain/gmsol/transactions/addresses";
import type { OracleFetcher } from "lib/oracleKeeperFetcher";
import { fetchSolanaBalances, type SolanaBalanceToken } from "lib/solana/balances";
import { SOLANA_RPC_TIMEOUT_MS } from "lib/solana/constants";
import { fetchSolanaAccounts, getSolanaRpcTracker } from "lib/solana/rpc";
import {
  appTokenPriceToGmsolUnitPrice,
  getGmsolStakingPositionMetrics,
  gmsolUsdToAppUsd,
  type GmsolStoreGtAccrualState,
} from "sdk/utils/gmsol";
import type { RawMarketsInfoData } from "sdk/utils/markets/types";
import type { TokenData, TokensData } from "sdk/utils/tokens/types";

import type {
  GtPointsStakeData,
  GtStakeHistoryItem,
  GtStakePosition,
  GtStakeToken,
  GtWalletLpToken,
} from "components/GtPoints/gtPointsTypes";

import {
  getIsGmsolMarketFlagSet,
  GMSOL_MARKET_CLOSED_FLAG_BIT,
  GMSOL_MARKET_FLAGS_OFFSET,
} from "./fetchGmsolMarketGtMintingEnabled";
import {
  decodeGmsolStakeController,
  decodeGmsolStakeGlobalState,
  decodeGmsolStakePosition,
  decodeSolanaMintInfo,
  getGmsolStakeGlobalStateAddress,
  GMSOL_STAKE_CONTROLLER_FILTER,
  GMSOL_STAKE_POSITION_FILTER,
  type DecodedSolanaMint,
  type GmsolStakeController,
  type GmsolStakeGlobalState,
  type GmsolStakePosition,
} from "../decoders/stakeDecoder";
import { decodeBase64AccountBytes, decodeGmsolGlvAccount, type GmsolDecodedGlv } from "../decoders/storeGtDecoder";
import { fetchGmsolStakeHistory } from "../sqd/mainSqdReads";


export type GmsolStakePositionItem = GtStakePosition & {
  positionAddress: string;
  positionId: bigint;
  controllerAddress: string;
  vaultAddress: string;
  lpMint: string;
  tokenProgram: string;
};

export type GmsolStakeSnapshot = Omit<GtPointsStakeData, "positions"> & {
  positions: GmsolStakePositionItem[];
  globalState: GmsolStakeGlobalState | undefined;
  minStakeUsd30: bigint | undefined;
  claimEnabled: boolean;
};

function normalizePoolTokenSymbol(mint: string): string {
  const known = getGmsolToken(mint);
  if (known) {
    return known.baseSymbol ?? known.symbol;
  }
  const fallback = GMSOL_FALLBACK_MINT_LABELS[mint];
  if (fallback) {
    return fallback.symbol;
  }
  return mint.slice(0, 4);
}

function resolveIndexLabel(indexMint: string): { marketName: string; iconSymbol: string } {
  const known = getGmsolToken(indexMint);
  if (known) {
    const sym = known.baseSymbol ?? known.symbol;
    return { marketName: `${sym}/USD`, iconSymbol: sym };
  }
  const fallback = GMSOL_FALLBACK_MINT_LABELS[indexMint];
  if (fallback) {
    return { marketName: fallback.marketName, iconSymbol: fallback.symbol };
  }
  const short = indexMint.slice(0, 4);
  return { marketName: `${short}/USD`, iconSymbol: short };
}

function isMarketAccountClosed(base64Data: string): boolean {
  const bytes = decodeBase64AccountBytes([base64Data, "base64"]);
  if (bytes.length <= GMSOL_MARKET_FLAGS_OFFSET) return false;
  return getIsGmsolMarketFlagSet(bytes, GMSOL_MARKET_CLOSED_FLAG_BIT);
}

async function getGlvPdaAddress(glvMint: string): Promise<string> {
  const [derived] = await getProgramDerivedAddress({
    programAddress: address(GMSOL_STORE_PROGRAM_ID),
    seeds: [new TextEncoder().encode("glv"), getAddressEncoder().encode(address(glvMint))],
  });
  return derived;
}

function toUnitPrices(token: TokenData) {
  return {
    min: appTokenPriceToGmsolUnitPrice({ price: token.prices.minPrice, decimals: token.decimals, rounding: "floor" }),
    max: appTokenPriceToGmsolUnitPrice({ price: token.prices.maxPrice, decimals: token.decimals, rounding: "ceil" }),
  };
}

function getPoolPrices(
  market: { indexTokenAddress: string; longTokenAddress: string; shortTokenAddress: string },
  tokensData: TokensData
): Prices | undefined {
  const index = tokensData[market.indexTokenAddress];
  const long = tokensData[market.longTokenAddress];
  const short = tokensData[market.shortTokenAddress];
  if (!index || !long || !short) return undefined;
  return { index_token: toUnitPrices(index), long_token: toUnitPrices(long), short_token: toUnitPrices(short) };
}

async function fetchStakeControllers(globalStateAddress: string): Promise<GmsolStakeController[]> {
  const tracker = getSolanaRpcTracker();
  const rpc = tracker.getRpc();
  try {
    const response = await rpc
      .getProgramAccounts(address(GMSOL_LP_PROGRAM_ID), {
        encoding: "base64",
        commitment: "confirmed",
        filters: [
          { memcmp: { offset: 0n, bytes: GMSOL_STAKE_CONTROLLER_FILTER as Base58EncodedBytes, encoding: "base58" } },
        ],
      })
      .send({ abortSignal: AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS) });
    tracker.assertMainnet();

    const controllers = await Promise.all(
      response.map(({ pubkey, account }) =>
        decodeGmsolStakeController({
          account,
          controllerAddress: pubkey,
          expectedGlobalState: globalStateAddress,
        }).catch(() => undefined)
      )
    );
    return controllers.filter((item): item is GmsolStakeController => item !== undefined);
  } catch (error) {
    tracker.fallbackTracker.reportFailure(tracker.endpoint);
    throw error;
  }
}

async function fetchOwnerStakePositions(owner: string): Promise<GmsolStakePosition[]> {
  const tracker = getSolanaRpcTracker();
  const rpc = tracker.getRpc();
  try {
    const response = await rpc
      .getProgramAccounts(address(GMSOL_LP_PROGRAM_ID), {
        encoding: "base64",
        commitment: "confirmed",
        filters: [
          { memcmp: { offset: 0n, bytes: GMSOL_STAKE_POSITION_FILTER as Base58EncodedBytes, encoding: "base58" } },
          { memcmp: { offset: 8n, bytes: owner as Base58EncodedBytes, encoding: "base58" } },
        ],
      })
      .send({ abortSignal: AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS) });
    tracker.assertMainnet();

    const positions = await Promise.all(
      response.map(({ pubkey, account }) =>
        decodeGmsolStakePosition({ account, positionAddress: pubkey, owner })
      )
    );
    return positions
      .filter((pos) => pos.stakedAmount > 0n)
      .sort((a, b) => b.stakeStartTime - a.stakeStartTime);
  } catch (error) {
    tracker.fallbackTracker.reportFailure(tracker.endpoint);
    throw error;
  }
}

type ResolvedLpMeta = {
  token: GtStakeToken;
  mintInfo: DecodedSolanaMint;
  /** Whole-token price in 30-decimal USD (undefined if constituent prices are unavailable) */
  unitWholePriceUsd30: bigint | undefined;
};

async function resolveLpMintsMetadataAndPrices({
  lpMints,
  walletPricingMints,
  rawMarketsInfoData,
  oracleFetcher,
}: {
  lpMints: readonly string[];
  walletPricingMints: ReadonlySet<string>;
  rawMarketsInfoData: RawMarketsInfoData | undefined;
  oracleFetcher: OracleFetcher | undefined;
}): Promise<Map<string, ResolvedLpMeta>> {
  const resolved = new Map<string, ResolvedLpMeta>();
  if (lpMints.length === 0) return resolved;

  const mintAccounts = await fetchSolanaAccounts(lpMints.map((mint) => address(mint)));
  const mintInfos = new Map<string, DecodedSolanaMint>();
  lpMints.forEach((mint, index) => {
    const account = mintAccounts[index];
    if (!account) return;
    try {
      mintInfos.set(mint, decodeSolanaMintInfo(account));
    } catch {
      // Skip malformed non-SPL mint accounts
    }
  });

  const validMints = lpMints.filter((mint) => mintInfos.has(mint));
  if (validMints.length === 0) return resolved;

  // Separate GLV mints from GM mints. Known GLVs or mints whose `["glv", mint]` PDA exists are GLVs.
  const glvCandidates = validMints.filter((mint) => Boolean(GMSOL_GLV_METADATA_BY_MINT[mint]));
  const gmCandidates = validMints.filter((mint) => !GMSOL_GLV_METADATA_BY_MINT[mint]);

  const [glvPdas, gmMarketPdas] = await Promise.all([
    Promise.all(glvCandidates.map((mint) => getGlvPdaAddress(mint))),
    Promise.all(gmCandidates.map((mint) => getGmsolMarketAddress(mint))),
  ]);

  const [glvAccounts, gmMarketAccounts, sdk, pricesData] = await Promise.all([
    fetchSolanaAccounts(glvPdas.map((pda) => address(pda))),
    fetchSolanaAccounts(gmMarketPdas.map((pda) => address(pda))),
    loadGmsolSdk().catch((): GmsolSdk | undefined => undefined),
    walletPricingMints.size > 0 && oracleFetcher
      ? fetchGmsolPrices(oracleFetcher).catch(() => undefined)
      : Promise.resolve(undefined),
  ]);

  const tokensData = pricesData ? buildGmsolTokensData(pricesData) : undefined;
  const staticMarketsByMint = new Map(GMSOL_MARKETS.map((m) => [m.marketTokenAddress, m]));

  // Decode GLV accounts first so any underlying GM markets needed to price a wallet GLV are also fetched.
  const decodedGlvs = new Map<string, GmsolDecodedGlv>();
  glvCandidates.forEach((mint, index) => {
    const account = glvAccounts[index];
    if (!account) return;
    try {
      decodedGlvs.set(mint, decodeGmsolGlvAccount(account, mint));
    } catch {
      // Keep static fallback metadata if decoding fails
    }
  });

  const extraUnderlyingGmMints: string[] = [];
  const existingGmSet = new Set(gmCandidates);
  for (const [glvMint, glv] of decodedGlvs.entries()) {
    if (!walletPricingMints.has(glvMint)) continue;
    for (const m of glv.markets) {
      if (m.gmBalance > 0n && !existingGmSet.has(m.marketToken)) {
        existingGmSet.add(m.marketToken);
        extraUnderlyingGmMints.push(m.marketToken);
      }
    }
  }

  const extraGmMarketAccounts =
    extraUnderlyingGmMints.length > 0
      ? await Promise.all(extraUnderlyingGmMints.map((mint) => getGmsolMarketAddress(mint))).then((pdas) =>
          fetchSolanaAccounts(pdas.map((pda) => address(pda)))
        )
      : [];
  const extraMintInfos =
    extraUnderlyingGmMints.length > 0
      ? await fetchSolanaAccounts(extraUnderlyingGmMints.map((mint) => address(mint)))
      : [];

  extraUnderlyingGmMints.forEach((mint, index) => {
    const account = extraMintInfos[index];
    if (!account) return;
    try {
      mintInfos.set(mint, decodeSolanaMintInfo(account));
    } catch {
      // Ignore invalid underlying mint
    }
  });

  const marketAccountBase64ByMint = new Map<string, string>();
  gmCandidates.forEach((mint, index) => {
    const account = gmMarketAccounts[index];
    if (account && account.owner === GMSOL_STORE_PROGRAM_ID) {
      marketAccountBase64ByMint.set(mint, account.data[0]);
    }
  });
  extraUnderlyingGmMints.forEach((mint, index) => {
    const account = extraGmMarketAccounts[index];
    if (account && account.owner === GMSOL_STORE_PROGRAM_ID) {
      marketAccountBase64ByMint.set(mint, account.data[0]);
    }
  });

  // Price & decode all GM markets
  const gmUnitPriceUsd30ByMint = new Map<string, bigint>();
  const gmClosedByMint = new Map<string, boolean>();

  for (const [mint, base64] of marketAccountBase64ByMint.entries()) {
    const isClosed = isMarketAccountClosed(base64);
    gmClosedByMint.set(mint, isClosed);

    const mintInfo = mintInfos.get(mint);
    if (!mintInfo) continue;

    let indexMint: string | undefined;
    let longMint: string | undefined;
    let shortMint: string | undefined;
    let unitPriceUsd30: bigint | undefined;

    const rawInfo = rawMarketsInfoData?.[mint];
    const staticConfig = staticMarketsByMint.get(mint);
    if (rawInfo) {
      indexMint = rawInfo.indexTokenAddress;
      longMint = rawInfo.longTokenAddress;
      shortMint = rawInfo.shortTokenAddress;
    } else if (staticConfig) {
      indexMint = staticConfig.indexTokenAddress;
      longMint = staticConfig.longTokenAddress;
      shortMint = staticConfig.shortTokenAddress;
    }

    if (sdk) {
      let decodedMarket: ReturnType<typeof sdk.Market.decode_from_base64> | undefined;
      let model: ReturnType<ReturnType<typeof sdk.Market.decode_from_base64>["to_model"]> | undefined;
      try {
        decodedMarket = sdk.Market.decode_from_base64(base64);
        indexMint = indexMint ?? decodedMarket.index_token_address();
        longMint = longMint ?? decodedMarket.long_token_address();
        shortMint = shortMint ?? decodedMarket.short_token_address();

        if (tokensData && indexMint && longMint && shortMint && mintInfo.supply > 0n) {
          const prices = getPoolPrices(
            { indexTokenAddress: indexMint, longTokenAddress: longMint, shortTokenAddress: shortMint },
            tokensData
          );
          if (prices) {
            model = decodedMarket.to_model(mintInfo.supply);
            // Staking program values GM tokens conservatively (maximize: false, deposit/stake cap).
            const priceUsd20 = model.market_token_price({
              prices,
              pnl_factor: "max_after_deposit",
              maximize: false,
            });
            if (priceUsd20 > 0n) {
              unitPriceUsd30 = gmsolUsdToAppUsd(priceUsd20);
              gmUnitPriceUsd30ByMint.set(mint, unitPriceUsd30);
            }
          }
        }
      } catch {
        // Keep metadata even when WASM market pricing fails
      } finally {
        model?.free();
        decodedMarket?.free();
      }
    }

    if (gmCandidates.includes(mint)) {
      const { marketName, iconSymbol } = indexMint
        ? resolveIndexLabel(indexMint)
        : { marketName: `${mint.slice(0, 4)}/USD`, iconSymbol: "GMX" };
      const poolTokens: [string, string] = [
        longMint ? normalizePoolTokenSymbol(longMint) : "USDC",
        shortMint ? normalizePoolTokenSymbol(shortMint) : "USDC",
      ];
      resolved.set(mint, {
        token: {
          id: mint,
          kind: "GM",
          name: marketName,
          iconSymbol,
          poolTokens,
          decimals: mintInfo.decimals,
          tokenProgram: mintInfo.tokenProgram,
          isMarketClosed: isClosed || undefined,
        },
        mintInfo,
        unitWholePriceUsd30: unitPriceUsd30,
      });
    }
  }

  // Fallback for any GM candidate whose on-chain market PDA could not be fetched
  for (const mint of gmCandidates) {
    if (resolved.has(mint)) continue;
    const mintInfo = mintInfos.get(mint);
    if (!mintInfo) continue;
    const staticConfig = staticMarketsByMint.get(mint);
    const { marketName, iconSymbol } = staticConfig
      ? resolveIndexLabel(staticConfig.indexTokenAddress)
      : { marketName: `${mint.slice(0, 4)}/USD`, iconSymbol: "GMX" };
    const poolTokens: [string, string] = staticConfig
      ? [normalizePoolTokenSymbol(staticConfig.longTokenAddress), normalizePoolTokenSymbol(staticConfig.shortTokenAddress)]
      : ["USDC", "USDC"];
    resolved.set(mint, {
      token: {
        id: mint,
        kind: "GM",
        name: marketName,
        iconSymbol,
        poolTokens,
        decimals: mintInfo.decimals,
        tokenProgram: mintInfo.tokenProgram,
      },
      mintInfo,
      unitWholePriceUsd30: undefined,
    });
  }

  // Resolve GLV tokens (pricing = sum of constituent GM values / GLV supply)
  for (const mint of glvCandidates) {
    const mintInfo = mintInfos.get(mint);
    if (!mintInfo) continue;
    const glvMeta = GMSOL_GLV_METADATA_BY_MINT[mint]!;
    const decodedGlv = decodedGlvs.get(mint);

    const poolTokens: [string, string] = decodedGlv
      ? [normalizePoolTokenSymbol(decodedGlv.longToken), normalizePoolTokenSymbol(decodedGlv.shortToken)]
      : [glvMeta.defaultPoolTokens[0], glvMeta.defaultPoolTokens[1]];

    let isClosed = false;
    let unitWholePriceUsd30: bigint | undefined;

    if (decodedGlv) {
      const activeMarkets = decodedGlv.markets.filter((m) => m.gmBalance > 0n);
      isClosed = activeMarkets.some((m) => gmClosedByMint.get(m.marketToken) === true);

      if (walletPricingMints.has(mint) && mintInfo.supply > 0n) {
        let totalBackingUsd30 = 0n;
        let allPriced = true;
        for (const constituent of activeMarkets) {
          const gmPrice = gmUnitPriceUsd30ByMint.get(constituent.marketToken);
          const gmMint = mintInfos.get(constituent.marketToken);
          if (gmPrice === undefined || gmPrice === 0n || !gmMint) {
            allPriced = false;
            break;
          }
          totalBackingUsd30 += (constituent.gmBalance * gmPrice) / 10n ** BigInt(gmMint.decimals);
        }
        if (allPriced && totalBackingUsd30 > 0n) {
          unitWholePriceUsd30 = (totalBackingUsd30 * 10n ** BigInt(mintInfo.decimals)) / mintInfo.supply;
        }
      }
    }

    resolved.set(mint, {
      token: {
        id: mint,
        kind: "GLV",
        name: glvMeta.name,
        iconSymbol: glvMeta.iconSymbol,
        poolTokens,
        decimals: mintInfo.decimals,
        tokenProgram: mintInfo.tokenProgram,
        isMarketClosed: isClosed || undefined,
      },
      mintInfo,
      unitWholePriceUsd30,
    });
  }

  return resolved;
}

export async function fetchGmsolStakeData({
  owner,
  storeGt,
  rawMarketsInfoData,
  oracleFetcher,
  nowSeconds = Math.floor(Date.now() / 1000),
}: {
  owner: string | undefined;
  storeGt: GmsolStoreGtAccrualState;
  rawMarketsInfoData?: RawMarketsInfoData;
  oracleFetcher?: OracleFetcher;
  nowSeconds?: number;
}): Promise<GmsolStakeSnapshot> {
  const globalStateAddress = await getGmsolStakeGlobalStateAddress();

  const [globalStateAccounts, controllers, rawPositions, rawHistory] = await Promise.all([
    fetchSolanaAccounts([address(globalStateAddress)]),
    fetchStakeControllers(globalStateAddress),
    owner ? fetchOwnerStakePositions(owner) : Promise.resolve([]),
    owner ? fetchGmsolStakeHistory(owner) : Promise.resolve([]),
  ]);

  const globalStateAccount = globalStateAccounts[0];
  const globalState = globalStateAccount
    ? decodeGmsolStakeGlobalState(globalStateAccount, globalStateAddress)
    : undefined;

  const controllerByAddress = new Map(controllers.map((c) => [c.address, c]));
  const enabledControllerByMint = new Map<string, GmsolStakeController>();
  for (const controller of controllers) {
    if (controller.isEnabled && !enabledControllerByMint.has(controller.lpTokenMint)) {
      enabledControllerByMint.set(controller.lpTokenMint, controller);
    }
  }

  const allInvolvedMints = [
    ...new Set([
      ...enabledControllerByMint.keys(),
      ...rawPositions.map((p) => p.lpMint),
      ...rawHistory.map((h) => h.lpMint),
    ]),
  ];

  // First read mint accounts for enabled controllers so we can fetch wallet LP balances using each mint's tokenProgram.
  const enabledMints = [...enabledControllerByMint.keys()];
  const enabledMintAccounts =
    owner && enabledMints.length > 0
      ? await fetchSolanaAccounts(enabledMints.map((mint) => address(mint)))
      : [];

  const balanceTokens: SolanaBalanceToken[] = [];
  if (owner) {
    enabledMints.forEach((mint, index) => {
      const account = enabledMintAccounts[index];
      if (!account) return;
      try {
        const info = decodeSolanaMintInfo(account);
        balanceTokens.push({ address: mint, tokenProgram: info.tokenProgram });
      } catch {
        // Ignore non-mint controller entries
      }
    });
  }

  const walletBalances =
    owner && balanceTokens.length > 0 ? await fetchSolanaBalances({ owner, tokens: balanceTokens }) : {};

  const walletPricingMints = new Set(
    Object.entries(walletBalances)
      .filter(([, balance]) => balance > 0n)
      .map(([mint]) => mint)
  );

  const lpMetaByMint = await resolveLpMintsMetadataAndPrices({
    lpMints: allInvolvedMints,
    walletPricingMints,
    rawMarketsInfoData,
    oracleFetcher,
  });

  // Without the global state every reward would read as 0: report the snapshot as unavailable instead.
  if (rawPositions.length > 0 && !globalState) {
    throw new Error("Solana staking global state is unavailable");
  }

  let totalStakedUsd = 0n;
  let totalUnclaimedGt = 0n;
  const apyGradient = globalState?.apyGradient ?? [];

  const positions: GmsolStakePositionItem[] = [];
  for (const pos of rawPositions) {
    const controller = controllerByAddress.get(pos.controller);
    const meta = lpMetaByMint.get(pos.lpMint);
    // A dropped position would vanish from the totals and could not be unstaked: fail the read instead.
    if (!controller || !meta) {
      throw new Error(`Solana staking data is incomplete for position ${pos.address}`);
    }

    const initialValueUsd = gmsolUsdToAppUsd(pos.stakedValueUsd20);
    const metrics = getGmsolStakingPositionMetrics({
      stakedValueUsd20: pos.stakedValueUsd20,
      stakeStartTime: pos.stakeStartTime,
      positionCumInvCost: pos.cumInvCost,
      controller: {
        isEnabled: controller.isEnabled,
        disabledAt: controller.disabledAt,
        disabledCumInvCost: controller.disabledCumInvCost,
      },
      storeGt,
      apyGradient,
      nowSeconds,
    });

    totalStakedUsd += initialValueUsd;
    totalUnclaimedGt += metrics.unclaimedGt;

    positions.push({
      id: pos.address,
      positionAddress: pos.address,
      positionId: pos.positionId,
      controllerAddress: pos.controller,
      vaultAddress: pos.vault,
      lpMint: pos.lpMint,
      tokenProgram: meta.mintInfo.tokenProgram,
      token: meta.token,
      initialValueUsd,
      amount: pos.stakedAmount,
      stakedAt: pos.stakeStartTime,
      endedAt: controller.isEnabled ? undefined : controller.disabledAt,
      currentApr: metrics.currentAprPercent,
      avgApr: metrics.avgAprPercent,
      unclaimedGt: metrics.unclaimedGt,
    });
  }

  const wallet: GtWalletLpToken[] = [];
  for (const mint of walletPricingMints) {
    const balance = walletBalances[mint] ?? 0n;
    if (balance <= 0n) continue;
    const meta = lpMetaByMint.get(mint);
    if (!meta) continue;
    const valueUsd =
      meta.unitWholePriceUsd30 !== undefined
        ? (balance * meta.unitWholePriceUsd30) / 10n ** BigInt(meta.mintInfo.decimals)
        : undefined;
    wallet.push({
      token: meta.token,
      balance,
      valueUsd,
    });
  }

  const history: GtStakeHistoryItem[] = [];
  for (const item of rawHistory) {
    const meta = lpMetaByMint.get(item.lpMint);
    if (!meta) continue;
    history.push({
      id: item.id,
      action: item.action,
      token: meta.token,
      amount: item.amount,
      timestamp: item.timestamp,
    });
  }

  return {
    totalStakedUsd,
    unclaimedGt: totalUnclaimedGt,
    positions,
    wallet,
    history,
    globalState,
    minStakeUsd30: globalState ? gmsolUsdToAppUsd(globalState.minStakeValueUsd20) : undefined,
    claimEnabled: globalState?.claimEnabled ?? false,
  };
}

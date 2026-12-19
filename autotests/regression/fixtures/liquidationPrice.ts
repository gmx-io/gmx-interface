import type { Page } from "@playwright/test";
import { zeroHash, type Address } from "viem";

import { abis } from "../../../sdk/src/abis";
import { getContract } from "../../../sdk/src/configs/contracts";
import { MIN_COLLATERAL_USD_KEY, proDiscountFactorKey, proTraderTierKey } from "../../../sdk/src/configs/dataStore";
import {
  convertTokenAddress,
  getTokensMap,
  getWrappedToken,
  NATIVE_TOKEN_ADDRESS,
} from "../../../sdk/src/configs/tokens";
import type { IHttp } from "../../../sdk/src/utils/http/types";
import { fetchApiMarketsConfig, fetchApiMarketsValues } from "../../../sdk/src/utils/markets/api";
import type { RawMarketConfig, RawMarketValues } from "../../../sdk/src/utils/markets/types";
import { hydrateMarketInfo, mergeMarketsConfigValues } from "../../../sdk/src/utils/markets/utils";
import { basisPointsToFloat, deserializeBigIntsInObject } from "../../../sdk/src/utils/numbers/utils";
import type { ApiPositionInfo } from "../../../sdk/src/utils/positions/types";
import { getLiquidationPrice } from "../../../sdk/src/utils/positions/utils";
import { fetchApiTokenPrices, parseApiTokenPrices } from "../../../sdk/src/utils/prices/api";
import type { UserReferralInfo } from "../../../sdk/src/utils/referrals/types";
import { decodeReferralCode } from "../../../sdk/src/utils/referrals/utils";
import type { TokenPricesData, TokensData } from "../../../sdk/src/utils/tokens/types";
import { convertToUsd, getIsTokenTrackingPrice, parseContractPrice } from "../../../sdk/src/utils/tokens/utils";
import type { LiveAccounts } from "./liveAccounts";

// The page shows prices and market values received a moment before it renders; these windows are far longer.
const PRICES_WINDOW_MS = 10_000;
const MARKETS_WINDOW_MS = 20_000;

type Update<T> = { at: number } & T;

const dataStore = (live: LiveAccounts) =>
  ({ address: getContract(live.chainId, "DataStore"), abi: abis.DataStore, functionName: "getUint" }) as const;

// The reads of useUserReferralInfoRequest for a code attached on chain: the discount lowers the closing fee.
async function readUserReferralInfo(live: LiveAccounts, account: Address): Promise<UserReferralInfo | undefined> {
  const storage = { address: getContract(live.chainId, "ReferralStorage"), abi: abis.ReferralStorage } as const;
  const code = await live.rpc.readContract({ ...storage, functionName: "traderReferralCodes", args: [account] });
  if (code === zeroHash) return undefined;
  const affiliate = await live.rpc.readContract({ ...storage, functionName: "codeOwners", args: [code] });
  const [tierId, customShare] = await Promise.all([
    live.rpc.readContract({ ...storage, functionName: "referrerTiers", args: [affiliate] }),
    live.rpc.readContract({ ...storage, functionName: "referrerDiscountShares", args: [affiliate] }),
  ]);
  const [totalRebate, tierShare] = await live.rpc.readContract({ ...storage, functionName: "tiers", args: [tierId] });
  const discountShare = customShare > 0n ? customShare : tierShare;
  return {
    userReferralCode: code,
    userReferralCodeString: decodeReferralCode(code),
    referralCodeForTxn: zeroHash,
    attachedOnChain: true,
    affiliate,
    tierId: Number(tierId),
    totalRebate,
    totalRebateFactor: basisPointsToFloat(totalRebate),
    discountShare,
    discountFactor: basisPointsToFloat(discountShare),
  };
}

// The reads of useProDiscountFactorRequest.
async function readProDiscountFactor(live: LiveAccounts, account: Address) {
  const tier = await live.rpc.readContract({ ...dataStore(live), args: [proTraderTierKey(account)] });
  return tier > 0n ? live.rpc.readContract({ ...dataStore(live), args: [proDiscountFactorKey(tier)] }) : 0n;
}

// Parses a recorded response with the SDK reader the app uses for it.
const replay = (body: unknown) => ({ api: { fetchJson: async () => body } }) as unknown as { api: IHttp };

// useTokenRecentPricesRequest gives the native token the REST price of the wrapped one.
function restPrices(chainId: number, prices: TokenPricesData) {
  const wrapped = getWrappedToken(chainId).address;
  return prices[wrapped] && !prices[NATIVE_TOKEN_ADDRESS]
    ? { ...prices, [NATIVE_TOKEN_ADDRESS]: prices[wrapped] }
    : prices;
}

// Keeper tickers price the smallest unit of a token.
function keeperPrices(chainId: number, tickers: { tokenAddress: string; minPrice: string; maxPrice: string }[]) {
  const prices: TokenPricesData = {};
  for (const ticker of tickers) {
    const token = getTokensMap(chainId)[ticker.tokenAddress];
    if (token)
      prices[token.address] = {
        minPrice: parseContractPrice(BigInt(ticker.minPrice), token.decimals),
        maxPrice: parseContractPrice(BigInt(ticker.maxPrice), token.decimals),
      };
  }
  return prices;
}

// The states held from `since` on: the one at that moment and the one after each later update.
function statesSince<U extends { at: number }, S>(updates: U[], since: number, initial: S, apply: (s: S, u: U) => S) {
  let state = initial;
  const states: S[] = [];
  for (const update of [...updates].sort((a, b) => a.at - b.at)) {
    if (update.at >= since && !states.length) states.push(state);
    state = apply(state, update);
    if (update.at >= since) states.push(state);
  }
  return states.length ? states : [state];
}

// On 2.2.1 chains the app replaces the liquidation price of a /v1/positions item with the SDK formula, or recalculates
// the whole item for an account with a pro discount or a collateral that tracks the index price (usePositionsInfo).
// This records the markets and prices the page received, so the check can repeat that on the same data. Call it before
// the page loads.
export async function recordPositionRows(page: Page, live: LiveAccounts, account: Address) {
  const { chainId } = live;
  const apiHost = new URL(live.api.url).host;
  const markets: Update<{ kind: "config"; data: RawMarketConfig[] } | { kind: "values"; data: RawMarketValues[] }>[] =
    [];
  const prices: Update<{ stream: boolean; data: TokenPricesData }>[] = [];
  page.on("response", async (response) => {
    const url = new URL(response.url());
    if (!response.ok() || !/\/(markets\/config|markets\/values|prices\/tickers)$/.test(url.pathname)) return;
    const at = Date.now();
    const isApi = url.host === apiHost;
    try {
      const body: unknown = await response.json();
      if (isApi && url.pathname.endsWith("/markets/config"))
        markets.push({ at, kind: "config", data: await fetchApiMarketsConfig(replay(body)) });
      else if (isApi && url.pathname.endsWith("/markets/values"))
        markets.push({ at, kind: "values", data: await fetchApiMarketsValues(replay(body)) });
      else if (Array.isArray(body)) {
        const data = keeperPrices(chainId, body);
        if (Object.keys(data).length) prices.push({ at, stream: false, data: restPrices(chainId, data) });
      } else if (isApi)
        prices.push({ at, stream: false, data: restPrices(chainId, (await fetchApiTokenPrices(replay(body))).prices) });
    } catch {
      // The app keeps its previous data when a response does not parse.
    }
  });
  page.on("websocket", (socket) => {
    if (new URL(socket.url()).host !== apiHost) return;
    socket.on("framereceived", ({ payload }) => {
      try {
        const frame: { ch?: string; type?: string; data?: unknown } | null = JSON.parse(String(payload));
        if (frame?.ch === "prices" && frame.type === "snapshot" && frame.data)
          prices.push({ at: Date.now(), stream: true, data: parseApiTokenPrices(frame.data) });
      } catch {
        // The stream client skips a frame that does not parse.
      }
    });
  });
  const [minCollateralUsd, userReferralInfo, proDiscountFactor] = await Promise.all([
    live.rpc.readContract({ ...dataStore(live), args: [MIN_COLLATERAL_USD_KEY] }),
    readUserReferralInfo(live, account),
    readProDiscountFactor(live, account),
  ]);

  // Every row the page could show from the data it received in the last seconds: stream prices over
  // REST prices, or REST prices alone while the stream is stale (useTokenRecentPricesRequest), with the latest markets
  // config and values (useApiMarketsInfoRequest). REST prices come from every tickers response, the checks of
  // fallback keepers included, because the app can switch to any of them.
  return () => {
    const now = Date.now();
    const marketStates = statesSince(
      markets,
      now - MARKETS_WINDOW_MS,
      {} as { config?: RawMarketConfig[]; values?: RawMarketValues[] },
      (state, update) => ({ ...state, [update.kind]: update.data })
    ).flatMap(({ config, values }) => (config && values ? [mergeMarketsConfigValues(config, values)] : []));
    const priceStates = statesSince(
      prices,
      now - PRICES_WINDOW_MS,
      { rest: {} } as { rest: TokenPricesData; stream?: TokenPricesData },
      (state, update) => (update.stream ? { ...state, stream: update.data } : { ...state, rest: update.data })
    ).flatMap(({ rest, stream }) => (stream ? [rest, { ...rest, ...stream }] : [rest]));

    return (apiPosition: object) => {
      const position = deserializeBigIntsInObject(apiPosition, { handleInts: true }) as ApiPositionInfo;
      const rows: (ApiPositionInfo & { proDiscountFactor: bigint; trackingCollateral: boolean })[] = [];
      for (const marketsInfo of marketStates) {
        const rawMarketInfo = marketsInfo[position.marketAddress];
        if (!rawMarketInfo) continue;
        const addresses = [
          rawMarketInfo.longTokenAddress,
          rawMarketInfo.shortTokenAddress,
          convertTokenAddress(chainId, rawMarketInfo.indexTokenAddress, "native"),
        ];
        const seen = new Set<string>();
        for (const tokenPrices of priceStates) {
          const key = addresses.map((a) => `${tokenPrices[a]?.minPrice}/${tokenPrices[a]?.maxPrice}`).join();
          if (seen.has(key)) continue;
          seen.add(key);
          const tokensData: TokensData = {};
          for (const address of addresses)
            if (tokenPrices[address])
              tokensData[address] = { ...getTokensMap(chainId)[address], prices: tokenPrices[address] };
          const marketInfo = hydrateMarketInfo({ chainId, rawMarketInfo, tokensData });
          if (!marketInfo) continue;
          const collateralToken =
            position.collateralTokenAddress === marketInfo.longToken.address
              ? marketInfo.longToken
              : marketInfo.shortToken;
          const trackingCollateral = getIsTokenTrackingPrice(collateralToken, marketInfo.indexToken);
          const toUsd = (amount: bigint) =>
            convertToUsd(amount, collateralToken.decimals, collateralToken.prices.minPrice)!;
          const collateralUsd = toUsd(position.collateralAmount);
          const pendingFundingFeesUsd = toUsd(position.fundingFeeAmount);
          const liquidationPrice = getLiquidationPrice({
            ...position,
            marketInfo,
            collateralToken,
            collateralUsd,
            pendingFundingFeesUsd,
            minCollateralUsd,
            userReferralInfo,
            proDiscountFactor,
            cappedPnlHistory: position,
          });
          // These rows reprice the raw collateral and funding amounts at the prices the page received.
          // Size, entry and borrowing fees still come directly from /v1/positions.
          const repriced =
            proDiscountFactor > 0n || trackingCollateral
              ? {
                  collateralUsd,
                  pendingFundingFeesUsd,
                  remainingCollateralUsd: collateralUsd - position.pendingBorrowingFeesUsd - pendingFundingFeesUsd,
                  markPrice: position.isLong
                    ? marketInfo.indexToken.prices.minPrice
                    : marketInfo.indexToken.prices.maxPrice,
                }
              : undefined;
          rows.push({ ...position, ...repriced, liquidationPrice, proDiscountFactor, trackingCollateral });
        }
      }
      return rows;
    };
  };
}

export const hasLiquidationPrice = ({ liquidationPrice }: ApiPositionInfo) =>
  liquidationPrice !== undefined && liquidationPrice >= 0n;

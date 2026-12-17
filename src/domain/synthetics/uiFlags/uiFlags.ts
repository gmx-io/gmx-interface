import pick from "lodash/pick";

import { API_UI_FLAGS_CACHE_KEY } from "config/localStorage";
import { getOracleKeeperUrl } from "sdk/configs/oracleKeeper";

export type UiFlag = {
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
};

export type UiFlags = Record<string, UiFlag>;

export const IS_V2_JIT_LIQUIDITY_INFO_ENABLED_UI_FLAG = "isV2JitLiquidityInfoEnabled";

export function getIsV2JitLiquidityInfoEnabled(uiFlags: UiFlags | undefined): boolean {
  return uiFlags?.[IS_V2_JIT_LIQUIDITY_INFO_ENABLED_UI_FLAG]?.enabled !== false;
}

// Enable per chain once /v1/orders reflects receive-mode changes from OrderUpdated.
export const ORDER_EDITOR_RECEIVE_MODE_FLAG = "isOrderEditorReceiveModeEnabled";

export const IS_EXPRESS_AVAILABLE_UI_FLAG = "isExpressAvailable";

/** Fail-open: only an explicit `false` disables express — an unreachable keeper or an unpublished flag must not. */
export function getIsExpressAvailable(uiFlags: UiFlags | undefined): boolean {
  return uiFlags?.[IS_EXPRESS_AVAILABLE_UI_FLAG]?.enabled !== false;
}

export const IS_TOKEN_PERMITS_EOA_ENABLED_UI_FLAG = "isTokenPermitsEoaEnabled";
export const IS_TOKEN_PERMITS_EIP7702_ENABLED_UI_FLAG = "isTokenPermitsEip7702Enabled";

export const IS_WALLET_BATCHING_ENABLED_UI_FLAG = "isWalletBatchingEnabled";

/** Fail-closed: approvals stay separate transactions until the keeper turns batching on */
export function getIsWalletBatchingEnabled(uiFlags: UiFlags | undefined): boolean {
  return uiFlags?.[IS_WALLET_BATCHING_ENABLED_UI_FLAG]?.enabled === true;
}

export const IS_CLASSIC_TOKEN_PERMITS_ENABLED_UI_FLAG = "isClassicTokenPermitsEnabled";

/** Fail-closed, on top of the account-type flags: permits inside wallet transactions roll out separately */
export function getIsClassicTokenPermitsEnabled(uiFlags: UiFlags | undefined): boolean {
  return uiFlags?.[IS_CLASSIC_TOKEN_PERMITS_ENABLED_UI_FLAG]?.enabled === true;
}

export const IS_WRAPPED_2026_ENABLED_UI_FLAG = "isWrapped2026Enabled";

/** Fail-closed. Set on the Arbitrum keeper only, for every network: read it through useArbitrumUiFlagsRequest */
export function getIsWrapped2026Enabled(uiFlags: UiFlags | undefined): boolean {
  return uiFlags?.[IS_WRAPPED_2026_ENABLED_UI_FLAG]?.enabled === true;
}

const PERSISTED_API_FLAG_KEYS = [
  "apiMarkets",
  "apiPositions",
  "apiOrders",
  "wsPrices",
  "wsCandles",
  "api30",
  "api50",
  "api100",
  "ws1",
  "ws10",
  "ws50",
  "ws100",
  IS_V2_JIT_LIQUIDITY_INFO_ENABLED_UI_FLAG,
  // a reload mid-incident must restore the last known value rather than blank-default on first paint
  IS_EXPRESS_AVAILABLE_UI_FLAG,
  IS_WRAPPED_2026_ENABLED_UI_FLAG,
];

function getCacheKey(chainId: number): string {
  return `${API_UI_FLAGS_CACHE_KEY}-${chainId}`;
}

export function readPersistedUiFlags(chainId: number): UiFlags | undefined {
  try {
    const raw = localStorage.getItem(getCacheKey(chainId));
    return raw ? JSON.parse(raw) : undefined;
  } catch {
    return undefined;
  }
}

export function persistApiFlags(chainId: number, flags: UiFlags) {
  const subset: UiFlags = {};
  for (const key of PERSISTED_API_FLAG_KEYS) {
    if (key in flags) subset[key] = flags[key];
  }
  try {
    const next = JSON.stringify(subset);
    const cacheKey = getCacheKey(chainId);
    if (localStorage.getItem(cacheKey) !== next) {
      localStorage.setItem(cacheKey, next);
    }
  } catch {
    // ignore
  }
}

/** A keeper replica is elected on price health alone and can serve a stale flag; acting values are confirmed with the configured keeper. */
export async function confirmRelayControlFlags(chainId: number, flags: UiFlags): Promise<UiFlags> {
  const isActing = flags[IS_EXPRESS_AVAILABLE_UI_FLAG]?.enabled === false;

  if (!isActing) {
    return flags;
  }

  try {
    // this runs mid-incident, when the keeper is likeliest to hang — a stalled socket here would
    // park the whole uiFlags refresh cycle behind it
    const response = await fetch(`${getOracleKeeperUrl(chainId)}/ui-flags/v2`, {
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      return flags;
    }

    const canonical = (await response.json()) as UiFlags;

    return {
      ...flags,
      ...pick(canonical, [IS_EXPRESS_AVAILABLE_UI_FLAG]),
    };
  } catch {
    return flags;
  }
}

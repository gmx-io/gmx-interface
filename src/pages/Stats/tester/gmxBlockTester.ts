// Tester for the DES-107 design review: the GMX block's data states, shown only outside gmx.io. Never merged.
// Opening the Stats page with ?gmxBlockTester=1 turns the Tester on; the parameter is then removed from the address.
import { useMemo, useSyncExternalStore } from "react";

import { isDevelopment } from "config/env";
import type { GmxDistribution, GmxTokenSnapshot } from "domain/stats/statsPage/statsPageData";
import type { GmxPricePoint } from "domain/stats/statsPage/useGmxPriceHistory";
import type { StatsPageChartState } from "domain/stats/statsPage/useStatsPageChart";

export type GmxBlockTesterPosition = { x: number; y: number };

export type GmxBlockTesterState = StatsPageChartState | "noPrice" | "noChart" | "big";

type GmxBlockTesterStore = {
  enabled: boolean;
  state: GmxBlockTesterState;
  isCollapsed: boolean;
  // Top-left corner in viewport px after the user drags the Tester; undefined = default spot.
  position?: GmxBlockTesterPosition;
};

const PARAM = "gmxBlockTester";
const STORAGE_KEY = "gmx-block-tester-state-v1";
const DEFAULT_STORE: GmxBlockTesterStore = { enabled: false, state: "ready", isCollapsed: false };

// The data the GMX block reads. The hook-ins sit in the block's own components: other cards read the same documents.
type GmxBlockData = { token: GmxTokenSnapshot; distribution: GmxDistribution; history: GmxPricePoint[] };

const BIG_PRICE = 90.12;

// The longest values the block can show: GMX at $90.12, a market cap close to $1B, two-digit shares for every pool.
const BIG: { [K in keyof GmxBlockData]: (data: GmxBlockData[K]) => GmxBlockData[K] } = {
  token: (data) => ({ ...data, price: BIG_PRICE, marketCap: BIG_PRICE * data.supply }),
  history: (data) => data.map((day) => ({ ...day, price: (day.price / data[data.length - 1].price) * BIG_PRICE })),
  distribution: ({ supply }) => ({
    supply,
    staked: supply * 0.331,
    notStaked: supply * 0.33,
    liquidity: { Uniswap: supply * 0.112, TraderJoe: supply * 0.104, "GMX V2": supply * 0.123 },
  }),
};

function readStored(): GmxBlockTesterStore {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) return { ...DEFAULT_STORE, ...JSON.parse(raw) };
  } catch {
    // Storage can be blocked; fall back to defaults.
  }
  return DEFAULT_STORE;
}

let store: GmxBlockTesterStore | undefined;
const listeners = new Set<() => void>();

function getStore(): GmxBlockTesterStore {
  if (!store) store = readStored();
  return store;
}

export function setGmxBlockTester(patch: Partial<GmxBlockTesterStore>) {
  store = { ...getStore(), ...patch };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage errors; the Tester still works for this session.
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useGmxBlockTester(): GmxBlockTesterStore {
  return useSyncExternalStore(subscribe, getStore, getStore);
}

// What the picked state makes of one part of the GMX block's data: the page's own while the Tester is off or on "Live
// data", and always on gmx.io.
export function useGmxBlockTesterData<K extends keyof GmxBlockData>(
  part: K,
  { data, state }: { data: GmxBlockData[K] | undefined; state: StatsPageChartState }
): { data: GmxBlockData[K] | undefined; state: StatsPageChartState } {
  const { enabled, state: picked } = useGmxBlockTester();
  return useMemo(() => {
    if (!isDevelopment() || !enabled) return { data, state };
    if (picked === "loading" || picked === "empty") return { data: undefined, state: picked };
    if ((picked === "noPrice" && part === "token") || (picked === "noChart" && part === "history")) {
      return { data: undefined, state: "empty" };
    }
    if (picked === "big" && data !== undefined) return { data: BIG[part](data), state };
    return { data, state };
  }, [enabled, picked, part, data, state]);
}

function bootstrapGmxBlockTester() {
  if (!isDevelopment() || typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (!url.searchParams.has(PARAM)) return;
  setGmxBlockTester({ enabled: true, isCollapsed: false });
  url.searchParams.delete(PARAM);
  window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
}

bootstrapGmxBlockTester();

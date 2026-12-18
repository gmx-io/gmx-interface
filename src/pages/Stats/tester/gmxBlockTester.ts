// Tester for the DES-107 design review: the GMX block's data states, shown only outside gmx.io. Never merged.
// Opening the Stats page with ?gmxBlockTester=1 turns the Tester on; the parameter is then removed from the address.
import { useSyncExternalStore } from "react";

import { isDevelopment } from "config/env";
import type { StatsPageChartState } from "domain/stats/statsPage/useStatsPageChart";

export type GmxBlockTesterPosition = { x: number; y: number };

type GmxBlockTesterStore = {
  enabled: boolean;
  state: StatsPageChartState;
  isCollapsed: boolean;
  // Top-left corner in viewport px after the user drags the Tester; undefined = default spot.
  position?: GmxBlockTesterPosition;
};

const PARAM = "gmxBlockTester";
const STORAGE_KEY = "gmx-block-tester-state-v1";
const DEFAULT_STORE: GmxBlockTesterStore = { enabled: false, state: "ready", isCollapsed: false };

// The documents the GMX block reads: only they follow the Tester, the rest of the page keeps its live data.
const GMX_BLOCK_DOCUMENTS = new Set(["gmx-token", "gmx-distribution"]);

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

// The picked state for one of the GMX block's documents; undefined for live data, other documents, while the Tester
// is off and always on gmx.io, so the page uses its own.
export function useGmxBlockTesterState(id: string): Exclude<StatsPageChartState, "ready"> | undefined {
  const { enabled, state } = useGmxBlockTester();
  if (!isDevelopment() || !enabled || state === "ready" || !GMX_BLOCK_DOCUMENTS.has(id)) return undefined;
  return state;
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

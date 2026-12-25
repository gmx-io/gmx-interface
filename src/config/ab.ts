import mapValues from "lodash/mapValues";

import { isDevelopment } from "./env";
import { BASIS_POINTS_DIVISOR_BIGINT } from "./factors";
import { AB_FLAG_STORAGE_KEY } from "./localStorage";
import { getSolanaLaunchAvailability } from "./solanaLaunch";

type AbFlagValue = {
  enabled: boolean;
  isOverride?: boolean;
};

type AbStorage = {
  [key in AbFlag]: AbFlagValue;
};

const abFlagsConfig = {
  abSdk3: 0,
  useTestApi: 0,
  solanaNetwork: 0,
  abWebsocket: 0,
  keepOrderToastOpen: 0,
  wrapped2026: 0,
};

export type AbFlag = keyof typeof abFlagsConfig;

// index.html mirrors these defaults before the app loads. Regression uses the same build at a hash URL.
const RELEASE_DEFAULT_FLAGS: readonly AbFlag[] = ["abSdk3", "solanaNetwork", "abWebsocket"];

export const AB_FLAG_NAMES = Object.keys(abFlagsConfig) as readonly AbFlag[];

let abStorage: AbStorage;

const enableReleaseExperiments = self.location.hostname === "release.gmx-interface.pages.dev" && isDevelopment();

function rollAbFlag(flag: AbFlag): AbFlagValue {
  return { enabled: Math.random() < abFlagsConfig[flag] };
}

function initAbStorage() {
  abStorage = {} as AbStorage;

  for (const flag of AB_FLAG_NAMES) {
    abStorage[flag] = rollAbFlag(flag);
  }

  localStorage.setItem(AB_FLAG_STORAGE_KEY, JSON.stringify(abStorage));
}

function loadAbStorage(): void {
  const rawAbStorage = localStorage.getItem(AB_FLAG_STORAGE_KEY);

  if (rawAbStorage === null) {
    initAbStorage();
  } else {
    try {
      abStorage = JSON.parse(rawAbStorage);

      let changed = false;

      for (const flag of AB_FLAG_NAMES) {
        if (!abStorage[flag]) {
          abStorage[flag] = rollAbFlag(flag);
          changed = true;
        } else if (abFlagsConfig[flag] === 1 && !abStorage[flag].enabled) {
          abStorage[flag] = { enabled: true };
          changed = true;
        } else if (abFlagsConfig[flag] === 0 && abStorage[flag].enabled && !isDevelopment()) {
          // a deployed build rolls nobody into a zero-share flag, so an enabled one was written by
          // hand; clearing it here retires the values older builds accepted from the url
          abStorage[flag] = { enabled: false };
          changed = true;
        }
      }

      for (const flag of Object.keys(abStorage)) {
        if (!AB_FLAG_NAMES.includes(flag as AbFlag)) {
          // @ts-ignore
          delete abStorage[flag];
          changed = true;
        }
      }

      if (changed) {
        localStorage.setItem(AB_FLAG_STORAGE_KEY, JSON.stringify(abStorage));
      }
    } catch (error) {
      initAbStorage();
    }
  }
}

loadAbStorage();

export function setAbFlagEnabled(flag: AbFlag, enabled: boolean) {
  abStorage[flag] = enableReleaseExperiments ? { enabled, isOverride: true } : { enabled };

  localStorage.setItem(AB_FLAG_STORAGE_KEY, JSON.stringify(abStorage));
}

export function getIsFlagEnabled(flag: AbFlag): boolean {
  const stored = abStorage[flag];
  if (enableReleaseExperiments && !stored?.isOverride && RELEASE_DEFAULT_FLAGS.includes(flag)) return true;
  return Boolean(stored?.enabled);
}

export function getIsSolanaNetworkEnabled(): boolean {
  return getSolanaLaunchAvailability() ?? getIsFlagEnabled("solanaNetwork");
}

export function getAbFlags(): Record<AbFlag, boolean> {
  return mapValues(abStorage, (_, flag) => getIsFlagEnabled(flag as AbFlag));
}

// Config for deterministic ab flags based on address

export const AB_HIGH_LEVERAGE_WARNING_GROUP = "alert-high-leverage";
export const AB_HIGH_LEVERAGE_WARNING_PROBABILITY = 0.5;
export const AB_HIGH_LEVERAGE_WARNING_MAJOR_TOKEN_LEVERAGE = 15n * BASIS_POINTS_DIVISOR_BIGINT;
export const AB_HIGH_LEVERAGE_WARNING_ALTCOIN_LEVERAGE = 10n * BASIS_POINTS_DIVISOR_BIGINT;

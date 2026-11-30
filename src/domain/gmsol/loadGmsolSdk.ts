import type * as GmsolSdkModule from "@gmsol-labs/gmsol-sdk";

import { getIsSolanaNetworkEnabled } from "config/ab";
import { GMSOL_SDK_ASSET_PATH } from "config/gmsol/sdk";

export type GmsolSdk = typeof GmsolSdkModule;

type GmsolSdkEntry = { initialize: () => Promise<GmsolSdk> };

class GmsolSdkLoader {
  private entryPromise: Promise<GmsolSdkEntry> | undefined;
  private entryLoadFailures = 0;

  load(): Promise<GmsolSdk> {
    if (!getIsSolanaNetworkEnabled()) {
      return Promise.reject(new Error("Solana network is disabled"));
    }

    if (!this.entryPromise) {
      // An absolute URL keeps Vite dev from adding ?import to this public artifact.
      const url = new URL(`${import.meta.env.BASE_URL}${GMSOL_SDK_ASSET_PATH}/entry.js`, window.location.origin);
      if (this.entryLoadFailures > 0) {
        // Browsers cache failed module loads by URL, even after the network recovers.
        url.searchParams.set("retry", String(this.entryLoadFailures));
      }
      // Keep the independent artifact outside the application's module graph.
      this.entryPromise = import(/* @vite-ignore */ url.href).catch((error) => {
        this.entryLoadFailures++;
        this.entryPromise = undefined;
        throw error;
      });
    }

    return this.entryPromise.then((entry) => entry.initialize());
  }

  // A failed entry import is not cached, so the next load retries it and reports the error.
  preload() {
    void this.load().catch(() => undefined);
  }
}

const gmsolSdkLoader = new GmsolSdkLoader();

export function loadGmsolSdk(): Promise<GmsolSdk> {
  return gmsolSdkLoader.load();
}

export function preloadGmsolSdk() {
  gmsolSdkLoader.preload();
}

import { PRODUCTION_PREVIEW_KEY } from "./localStorage";
import staticConfig from "../../public/config.json";

export const UI_VERSION = staticConfig.uiVersion;

export const isWebWorker = Boolean(self.WorkerGlobalScope);

// index.html repeats this list for the startup error report
const PRODUCTION_HOSTS = ["gmx.io", "gmxapp.io", "gmxalt.io"];

export function isDevelopment() {
  const isProductionPreview = isWebWorker
    ? // @ts-ignore
      Boolean((self as DedicatedWorkerGlobalScope).PRODUCTION_PREVIEW_KEY)
    : Boolean(localStorage.getItem(PRODUCTION_PREVIEW_KEY));
  const host = self.location.host;

  return !PRODUCTION_HOSTS.some((productionHost) => host?.includes(productionHost)) && !isProductionPreview;
}

export function isLocal() {
  return self.location.host?.includes("localhost");
}

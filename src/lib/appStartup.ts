import { reportStartupError } from "lib/metrics/startupErrors";
import { getIsReloadingFromNetwork } from "lib/pwa/recoveryNavigation";

declare global {
  interface Window {
    __reportAppLoadError?: (source: string, message: string) => Promise<boolean>;
  }
}

export function completeAppStartup() {
  document.getElementById("app-splash")?.remove();
  const loadingScreen = document.getElementById("app-loading");
  if (loadingScreen) {
    loadingScreen.hidden = true;
  }
}

export function showAppLoadError(error: unknown) {
  document.getElementById("app-splash")?.remove();
  const loadingScreen = document.getElementById("app-loading");
  const message = document.getElementById("app-loading-message");
  if (loadingScreen) {
    loadingScreen.hidden = false;
  }
  if (message) {
    message.textContent = "Something went wrong";
  }
  // A recovery reload of a stale build throws on its way out; the user never sees this screen
  if (getIsReloadingFromNetwork()) {
    return;
  }

  const discardQueuedCopy = reportStartupError(error, "app.startup");

  // Without this, a later load in the same tab would report the error a second time
  if (discardQueuedCopy) {
    void reportAppLoadErrorNow("app.startup", error).then((isSent) => {
      if (isSent) {
        discardQueuedCopy();
      }
    });
  }
}

/** Sends the report straight from the page script in index.html, for when the app's metrics never started */
export function reportAppLoadErrorNow(source: string, error: unknown): Promise<boolean> {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);

  return window.__reportAppLoadError?.(source, message) ?? Promise.resolve(false);
}

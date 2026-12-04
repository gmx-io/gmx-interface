import { getErrorReportFields } from "lib/metrics/errorReportFields";
import { getHasStartupErrorReporter, getStartupErrorFields, reportStartupError } from "lib/metrics/startupErrors";
import { getIsReloadingFromNetwork } from "lib/pwa/recoveryNavigation";

type AppLoadErrorDetails = { name?: string; stack?: string; kind: string; fingerprint: string };

declare global {
  interface Window {
    __reportAppLoadError?: (source: string, message: string, details?: AppLoadErrorDetails) => Promise<boolean>;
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

  // Metrics sends it if it already runs; a recovery reload is leaving for a fresh load, which sends the queued copy
  if (getHasStartupErrorReporter() || getIsReloadingFromNetwork()) {
    reportStartupError(error, "app.startup");
    return;
  }

  // Queued only when the direct report fails, so a later load in this tab can't send it again
  void reportAppLoadErrorNow("app.startup", getStartupErrorFields(error)).then((isSent) => {
    if (!isSent) {
      reportStartupError(error, "app.startup");
    }
  });
}

/** Sends the report straight from the page script in index.html, for when the app's metrics never started */
export function reportAppLoadErrorNow(
  source: string,
  { name, message, stack }: { name?: string; message: string; stack?: string }
): Promise<boolean> {
  const { errorKind, errorFingerprint } = getErrorReportFields("error", {
    errorSource: source,
    errorName: name,
    errorMessage: message,
    errorStack: stack,
  });

  return (
    window.__reportAppLoadError?.(source, message, { name, stack, kind: errorKind, fingerprint: errorFingerprint }) ??
    Promise.resolve(false)
  );
}

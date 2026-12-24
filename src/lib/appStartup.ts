import { type ErrorKind, getErrorReportFields } from "lib/metrics/errorReportFields";
import { getStartupErrorFields, reportStartupError } from "lib/metrics/startupErrors";
import { getIsReloadingFromNetwork } from "lib/pwa/recoveryNavigation";

type AppLoadErrorReport = {
  source: string;
  // Also on the copy a later load may send, so a count can skip it if both arrive
  reportId: string;
  name?: string;
  message: string;
  stack?: string;
  kind: ErrorKind;
  fingerprint: string;
};

declare global {
  interface Window {
    __reportAppLoadError?: (report: AppLoadErrorReport) => Promise<boolean>;
    // index.html's reading of the saved network, for reports sent before the app knows it
    __getLastNetworkId?: () => number | undefined;
    // Errors our scripts threw before the app rendered, collected by index.html
    __appErrorsBeforeStart?: unknown[];
  }
}

export function completeAppStartup() {
  document.getElementById("app-splash")?.remove();
  const loadingScreen = document.getElementById("app-loading");
  if (loadingScreen) {
    loadingScreen.hidden = true;
  }

  // Metrics reports them like any later uncaught error; if the app boundary crashed first, they go out from index.html
  const errorsBeforeStart = window.__appErrorsBeforeStart ?? [];
  window.__appErrorsBeforeStart = undefined;
  errorsBeforeStart.forEach((error) => reportAppLoadError("globalError", error));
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

  // A recovery reload is leaving for a fresh load, which sends the queued copy
  if (getIsReloadingFromNetwork()) {
    reportStartupError(error, "app.startup");
    return;
  }

  reportAppLoadError("app.startup", error);
}

/**
 * For an error that stops the app before its metrics run: sends it straight from index.html.
 * A queued copy waits for the next load until that send succeeds, so a reload mid-send can't lose it.
 */
export function reportAppLoadError(source: string, error: unknown) {
  const queuedCopy = reportStartupError(error, source);

  // Metrics already runs and has sent it
  if (!queuedCopy) {
    return;
  }

  const { name, message, stack } = getStartupErrorFields(error);
  const { errorKind, errorFingerprint } = getErrorReportFields("error", {
    errorSource: source,
    errorName: name,
    errorMessage: message,
    errorStack: stack,
  });
  const report = {
    source,
    reportId: queuedCopy.reportId,
    name,
    message,
    stack,
    kind: errorKind,
    fingerprint: errorFingerprint,
  };

  void (window.__reportAppLoadError?.(report) ?? Promise.resolve(false)).then((isSent) => {
    if (isSent) {
      queuedCopy.discard();
    }
  });
}

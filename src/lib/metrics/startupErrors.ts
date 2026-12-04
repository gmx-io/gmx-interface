import { getSessionStorage } from "lib/pwa/sessionStorage";

const STARTUP_ERRORS_KEY = "gmx-startup-errors";
const MAX_STARTUP_ERRORS = 10;

type StartupErrorFields = { name?: string; message: string; stack?: string };
type StartupError = StartupErrorFields & { source: string };

function readStartupErrors(): StartupError[] {
  try {
    const errors: unknown = JSON.parse(getSessionStorage()?.getItem(STARTUP_ERRORS_KEY) ?? "[]");
    return Array.isArray(errors)
      ? errors
          .filter((error) => typeof error?.message === "string" && typeof error?.source === "string")
          .slice(-MAX_STARTUP_ERRORS)
      : [];
  } catch {
    return [];
  }
}

let pendingErrors = readStartupErrors();
let reporter: ((error: Error, source: string) => void) | undefined;

function persistStartupErrors() {
  try {
    const storage = getSessionStorage();
    if (pendingErrors.length) {
      storage?.setItem(STARTUP_ERRORS_KEY, JSON.stringify(pendingErrors));
    } else {
      storage?.removeItem(STARTUP_ERRORS_KEY);
    }
  } catch {
    // Keep errors in memory when storage is unavailable.
  }
}

/** How a startup error is reported, on a later load and in a direct report alike */
export function getStartupErrorFields(error: unknown): StartupErrorFields {
  return error instanceof Error
    ? { name: error.name, message: `${error.name}: ${error.message}`, stack: error.stack }
    : { name: "Error", message: String(error) };
}

/**
 * Sends the error to metrics now, or queues it for a later load that starts metrics.
 * A queued error comes with a callback that drops it, for when it got reported another way.
 */
export function reportStartupError(error: unknown, source: string): (() => void) | undefined {
  if (reporter) {
    try {
      reporter(error instanceof Error ? error : new Error(String(error)), source);
      return undefined;
    } catch {
      // Preserve the error until reporting is available again.
    }
  }

  const pending: StartupError = { ...getStartupErrorFields(error), source };
  pendingErrors.push(pending);
  pendingErrors = pendingErrors.slice(-MAX_STARTUP_ERRORS);

  persistStartupErrors();

  return () => {
    pendingErrors = pendingErrors.filter((queued) => queued !== pending);
    persistStartupErrors();
  };
}

export function setStartupErrorReporter(reportError: (error: Error, source: string) => void) {
  reporter = reportError;
  pendingErrors = pendingErrors.filter((pending) => {
    const error = new Error(pending.message);
    // Same name as a direct report of this error, so both get one fingerprint
    if (typeof pending.name === "string") {
      error.name = pending.name;
    }
    if (typeof pending.stack === "string") {
      error.stack = pending.stack;
    }
    try {
      reportError(error, pending.source);
      return false;
    } catch {
      return true;
    }
  });
  persistStartupErrors();
}

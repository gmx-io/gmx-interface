import { getSessionStorage } from "lib/pwa/sessionStorage";
import { getAppVersion } from "lib/version";

const STARTUP_ERRORS_KEY = "gmx-startup-errors";
const MAX_STARTUP_ERRORS = 10;

type StartupErrorFields = { name?: string; message: string; stack?: string };
type StartupError = StartupErrorFields & {
  source: string;
  id?: string;
  version?: string;
  time?: number;
  // index.html keeps the kind and fingerprint it sent its own reports with
  fields?: Record<string, unknown>;
};
type StartupErrorReporter = (error: Error, source: string, fields?: Record<string, unknown>) => void;

// Only for when session storage is unavailable: index.html writes the stored list too, so it is read on every change
let memoryErrors: StartupError[] = [];
let reporter: StartupErrorReporter | undefined;

function readStartupErrors(): StartupError[] {
  const storage = getSessionStorage();
  if (!storage) {
    return memoryErrors;
  }

  try {
    const errors: unknown = JSON.parse(storage.getItem(STARTUP_ERRORS_KEY) ?? "[]");
    return Array.isArray(errors)
      ? errors
          .filter((error) => typeof error?.message === "string" && typeof error?.source === "string")
          .slice(-MAX_STARTUP_ERRORS)
      : [];
  } catch {
    return memoryErrors;
  }
}

function updateStartupErrors(update: (errors: StartupError[]) => StartupError[]) {
  memoryErrors = update(readStartupErrors()).slice(-MAX_STARTUP_ERRORS);

  try {
    const storage = getSessionStorage();
    if (memoryErrors.length) {
      storage?.setItem(STARTUP_ERRORS_KEY, JSON.stringify(memoryErrors));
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

  const pending: StartupError = {
    ...getStartupErrorFields(error),
    source,
    id: `${Date.now()}-${Math.random()}`,
    version: getAppVersion(),
    time: Date.now(),
  };
  updateStartupErrors((errors) => [...errors, pending]);

  return () => updateStartupErrors((errors) => errors.filter((queued) => queued.id !== pending.id));
}

export function setStartupErrorReporter(reportError: StartupErrorReporter) {
  reporter = reportError;
  updateStartupErrors((errors) =>
    errors.filter((pending) => {
      const error = new Error(pending.message);
      // Same name as a direct report of this error, so both get one fingerprint
      if (typeof pending.name === "string") {
        error.name = pending.name;
      }
      if (typeof pending.stack === "string") {
        error.stack = pending.stack;
      }
      try {
        // Marked with the load it happened in, so a count can tell it from the direct report of the same error
        reportError(error, pending.source, {
          ...pending.fields,
          isReplayed: true,
          errorVersion: pending.version,
          errorTime: pending.time,
        });
        return false;
      } catch {
        return true;
      }
    })
  );
}

import { getSessionStorage } from "lib/pwa/sessionStorage";
import { getAppVersion } from "lib/version";
import type { ErrorLike } from "sdk/utils/errors";

const STARTUP_ERRORS_KEY = "gmx-startup-errors";
const MAX_STARTUP_ERRORS = 10;

type StartupErrorFields = { name?: string; message: string; stack?: string };
type StartupError = StartupErrorFields & {
  source: string;
  id?: string;
  version?: string;
  time?: number;
  // The network at the time of the error; index.html also keeps the kind and fingerprint it sent its own reports with
  fields?: Record<string, unknown>;
};
type StartupErrorReporter = (error: ErrorLike | string, source: string, fields?: Record<string, unknown>) => void;
type QueuedStartupError = { reportId: string; discard: () => void };

// Only for when session storage can't be used: index.html writes the stored list too, so it is read on every change
let memoryErrors: StartupError[] = [];
let isStorageWritable = true;
let reporter: StartupErrorReporter | undefined;

function readStartupErrors(): StartupError[] {
  const storage = getSessionStorage();
  if (!storage || !isStorageWritable) {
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
    isStorageWritable = false;
  }
}

/** How a startup error is reported, on a later load and in a direct report alike */
export function getStartupErrorFields(error: unknown): StartupErrorFields {
  if (error instanceof Error) {
    return { name: error.name, message: `${error.name}: ${error.message}`, stack: error.stack };
  }

  // A thrown object such as a wallet's { code, message } keeps its message; metrics reads it the same way
  if (typeof error === "object" && error !== null && "message" in error && typeof error.message === "string") {
    const name = "name" in error && typeof error.name === "string" ? error.name : "";
    return { name, message: name ? `${name}: ${error.message}` : error.message };
  }

  return { name: "Error", message: String(error) };
}

function toReportedValue(error: unknown): ErrorLike {
  return typeof error === "object" && error !== null ? error : new Error(String(error));
}

/**
 * Sends the error to metrics now, or queues it for a later load that starts metrics.
 * A queued error comes with a callback that drops it, for when it got reported another way.
 */
export function reportStartupError(error: unknown, source: string): QueuedStartupError | undefined {
  if (reporter) {
    try {
      reporter(toReportedValue(error), source);
      return undefined;
    } catch {
      // Preserve the error until reporting is available again.
    }
  }

  const reportId = `${Date.now()}-${Math.random()}`;
  const pending: StartupError = {
    ...getStartupErrorFields(error),
    source,
    id: reportId,
    version: getAppVersion(),
    time: Date.now(),
    fields: { networkId: window.__getLastNetworkId?.() },
  };
  updateStartupErrors((errors) => [...errors, pending]);

  return {
    reportId,
    discard: () => updateStartupErrors((errors) => errors.filter((queued) => queued.id !== reportId)),
  };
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
        // A copy can still be sent after its direct report got through, when the page closed or the app started
        // during the send: the shared reportId lets a count skip it
        reportError(error, pending.source, {
          ...pending.fields,
          reportId: pending.id,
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

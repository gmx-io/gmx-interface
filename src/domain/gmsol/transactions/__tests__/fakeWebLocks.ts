type FakeLockMode = "shared" | "exclusive";
type FakeLockOptions = { mode?: FakeLockMode; ifAvailable?: boolean; signal?: AbortSignal };
type FakeLock = { name: string; mode: FakeLockMode };
type FakeLockCallback = (lock: FakeLock | null) => unknown;

/** In-memory Web Locks for one test process: shared/exclusive modes, ifAvailable and abort, as the browser grants them. */
export function createFakeLockManager() {
  const held = new Map<string, FakeLock[]>();
  const waiters = new Set<() => void>();
  const canGrant = (name: string, mode: FakeLockMode) => {
    const locks = held.get(name) ?? [];
    return mode === "shared" ? locks.every((lock) => lock.mode === "shared") : locks.length === 0;
  };

  async function request(
    name: string,
    optionsOrCallback: FakeLockOptions | FakeLockCallback,
    maybeCallback?: FakeLockCallback
  ) {
    const options = typeof optionsOrCallback === "function" ? {} : optionsOrCallback;
    const callback = typeof optionsOrCallback === "function" ? optionsOrCallback : maybeCallback!;
    const mode = options.mode ?? "exclusive";
    if (options.signal?.aborted) throw new DOMException("The request was aborted", "AbortError");
    if (!canGrant(name, mode)) {
      if (options.ifAvailable) return callback(null);
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          waiters.delete(retry);
          reject(new DOMException("The request was aborted", "AbortError"));
        };
        const retry = () => {
          if (!canGrant(name, mode)) return;
          waiters.delete(retry);
          options.signal?.removeEventListener("abort", onAbort);
          resolve();
        };
        waiters.add(retry);
        options.signal?.addEventListener("abort", onAbort);
      });
    }
    const lock = { name, mode };
    held.set(name, [...(held.get(name) ?? []), lock]);
    try {
      return await callback(lock);
    } finally {
      held.set(
        name,
        (held.get(name) ?? []).filter((item) => item !== lock)
      );
      [...waiters].forEach((retry) => retry());
    }
  }

  return { request };
}

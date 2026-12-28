/**
 * Runs `callback` while no other tab of this origin runs one under the same name. It runs at once without Web Locks,
 * and when the browser refuses a lock because site storage is blocked: the tabs share nothing then.
 */
export async function runExclusiveAcrossTabs<T>(name: string, callback: () => Promise<T>): Promise<T> {
  if (!navigator.locks) {
    return callback();
  }

  let isLockGranted = false;

  try {
    return await navigator.locks.request(name, () => {
      isLockGranted = true;
      return callback();
    });
  } catch (error) {
    if (isLockGranted) {
      throw error;
    }

    return callback();
  }
}

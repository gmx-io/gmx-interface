import { getCanUseSessionStorage as getCanUseStorage } from "lib/pwa/sessionStorage";

let isPersistent = true;

class MemoryStorage implements Storage {
  private items = new Map<string, string>();

  get length() {
    return this.items.size;
  }

  key(index: number) {
    return Array.from(this.items.keys())[index] ?? null;
  }

  getItem(key: string) {
    return this.items.get(String(key)) ?? null;
  }

  setItem(key: string, value: string) {
    this.items.set(String(key), String(value));
  }

  removeItem(key: string) {
    this.items.delete(String(key));
  }

  clear() {
    this.items.clear();
  }
}

function createMemoryStorage(source: Storage | undefined) {
  const memoryStorage = new MemoryStorage();

  try {
    // Storage that is full still has the user's settings
    for (let index = 0; source && index < source.length; index++) {
      const key = source.key(index);
      const value = key === null ? null : source.getItem(key);
      if (key !== null && value !== null) {
        memoryStorage.setItem(key, value);
      }
    }
  } catch {
    // Nothing readable to start from.
  }

  return memoryStorage;
}

/** False when what the app saves is lost on reload */
export function getIsLocalStoragePersistent() {
  return isPersistent;
}

/**
 * The app and its libraries read window.localStorage directly. Safari can answer null in the middle of a session, and
 * a browser that blocks storage answers null or throws. So it is read once, before the app's code, and fixed on window;
 * when it doesn't work, memory stands in for it. sessionStorage is left alone: the reload guards need the real one.
 */
export function pinLocalStorage() {
  let storage: Storage | undefined;

  try {
    storage = window.localStorage ?? undefined;
  } catch {
    // Blocked.
  }

  isPersistent = storage !== undefined && getCanUseStorage(storage);

  try {
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      enumerable: true,
      value: isPersistent ? storage : createMemoryStorage(storage),
    });
  } catch {
    // The browser keeps its own property.
  }
}

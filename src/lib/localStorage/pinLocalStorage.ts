import { getCanUseStorage } from "lib/pwa/sessionStorage";

let isPersistent = true;
// Storage that works only in part: full storage can still be read, and freed. Other tabs change it too
let limitedStorage: Storage | undefined;
// Only what the browser refuses to save or, as null, to remove
const memoryItems = new Map<string, string | null>();

class MemoryStorage implements Storage {
  [key: string]: unknown;

  constructor() {
    memoryItems.clear();
    getKeys().forEach((key) => mirrorItem(this, key));
  }

  get length() {
    return getKeys().length;
  }

  key(index: number) {
    return getKeys()[index] ?? null;
  }

  getItem(key: string) {
    const item = memoryItems.get(String(key));
    return item !== undefined ? item : tryLimitedStorage((storage) => storage.getItem(key)) ?? null;
  }

  setItem(key: string, value: string) {
    tryLimitedStorage((storage) => storage.setItem(key, value));
    keepRefusedItem(this, String(key), String(value));
  }

  removeItem(key: string) {
    tryLimitedStorage((storage) => storage.removeItem(key));
    keepRefusedItem(this, String(key), null);
  }

  clear() {
    getKeys().forEach((key) => this.removeItem(key));
  }
}

function tryLimitedStorage<T>(callback: (storage: Storage) => T): T | undefined {
  try {
    return limitedStorage && callback(limitedStorage);
  } catch {
    return undefined;
  }
}

function getKeys() {
  const keys = new Set(tryLimitedStorage(Object.keys));
  memoryItems.forEach((value, key) => (value === null ? keys.delete(key) : keys.add(key)));
  return Array.from(keys);
}

function keepRefusedItem(storage: MemoryStorage, key: string, value: string | null) {
  memoryItems.delete(key);
  if (storage.getItem(key) !== value) {
    memoryItems.set(key, value);
  }
  mirrorItem(storage, key);
}

/** As in a real Storage, items are properties too: wallet libraries list them with Object.keys */
function mirrorItem(storage: MemoryStorage, key: string) {
  if (key in MemoryStorage.prototype) {
    return;
  }

  const value = storage.getItem(key);

  if (value === null) {
    delete storage[key];
  } else {
    storage[key] = value;
  }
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
  limitedStorage = isPersistent ? undefined : storage;

  try {
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      enumerable: true,
      value: isPersistent ? storage : new MemoryStorage(),
    });
  } catch {
    // The browser keeps its own property.
  }
}

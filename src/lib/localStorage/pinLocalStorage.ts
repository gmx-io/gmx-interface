import { getCanUseStorage } from "lib/pwa/sessionStorage";

let isPersistent = true;
// Storage that works only in part: full storage can still be read, and freed
let limitedStorage: Storage | undefined;
const memoryItems = new Map<string, string>();

class MemoryStorage implements Storage {
  [key: string]: unknown;

  constructor(items: [string, string][]) {
    memoryItems.clear();
    items.forEach(([key, value]) => keepItem(this, key, value));
  }

  get length() {
    return memoryItems.size;
  }

  key(index: number) {
    return Array.from(memoryItems.keys())[index] ?? null;
  }

  getItem(key: string) {
    return memoryItems.get(String(key)) ?? null;
  }

  setItem(key: string, value: string) {
    keepItem(this, String(key), String(value));

    try {
      limitedStorage?.setItem(key, value);
    } catch {
      // The value lives until the reload.
    }
  }

  removeItem(key: string) {
    if (memoryItems.delete(String(key))) {
      delete this[key];
    }

    try {
      limitedStorage?.removeItem(key);
    } catch {
      // Nothing to remove.
    }
  }

  clear() {
    Array.from(memoryItems.keys()).forEach((key) => this.removeItem(key));
  }
}

function keepItem(storage: MemoryStorage, key: string, value: string) {
  memoryItems.set(key, value);

  // As in a real Storage, items are properties too: wallet libraries list them with Object.keys
  if (!(key in MemoryStorage.prototype)) {
    storage[key] = value;
  }
}

function getItems(storage: Storage | undefined): [string, string][] {
  try {
    return storage ? Object.keys(storage).map((key) => [key, storage.getItem(key) ?? ""]) : [];
  } catch {
    return [];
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
      value: isPersistent ? storage : new MemoryStorage(getItems(limitedStorage)),
    });
  } catch {
    // The browser keeps its own property.
  }
}

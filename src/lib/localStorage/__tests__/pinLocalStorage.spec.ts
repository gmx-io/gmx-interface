import { afterEach, describe, expect, it, vi } from "vitest";

import { getIsLocalStoragePersistent, pinLocalStorage } from "../pinLocalStorage";

const realStorage = window.localStorage;

function stubLocalStorage(get: () => Storage | null) {
  Object.defineProperty(window, "localStorage", { configurable: true, get });
}

afterEach(() => {
  realStorage.clear();
  stubLocalStorage(() => realStorage);
});

describe("pinLocalStorage", () => {
  it("keeps the working storage when the browser later answers null", () => {
    let reads = 0;
    stubLocalStorage(() => (reads++ ? null : realStorage));

    pinLocalStorage();
    localStorage.setItem("key", "value");

    expect(window.localStorage).toBe(realStorage);
    expect(getIsLocalStoragePersistent()).toBe(true);
  });

  it.each([
    ["null", () => null],
    [
      "an exception",
      () => {
        throw new DOMException("Access is denied", "SecurityError");
      },
    ],
  ])("keeps settings in memory when storage is %s", (_, get) => {
    stubLocalStorage(get);

    pinLocalStorage();
    // Named like a method of Storage
    localStorage.setItem("key", "1");
    localStorage.setItem("theme", "dark");
    localStorage.setItem("other", "2");
    localStorage.removeItem("other");

    expect(["key", "theme", "other"].map((key) => localStorage.getItem(key))).toEqual(["1", "dark", null]);
    expect([localStorage.length, localStorage.key(0), Object.keys(localStorage)]).toEqual([2, "key", ["theme"]]);
    expect(getIsLocalStoragePersistent()).toBe(false);
  });

  it("starts from the saved settings and still frees space when storage is full", () => {
    realStorage.setItem("theme", "light");
    realStorage.setItem("wallet", "connected");
    let isFull = true;
    const setItem = (key: string, value: string) => {
      if (isFull) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
      realStorage.setItem(key, value);
    };
    const fullStorage = new Proxy(realStorage, {
      get: (target, key) => (key === "setItem" ? setItem : Reflect.get(target, key).bind(target)),
    });
    stubLocalStorage(() => fullStorage);

    pinLocalStorage();
    expect(localStorage.getItem("theme")).toBe("light");
    expect(getIsLocalStoragePersistent()).toBe(false);
    localStorage.setItem("theme", "dark");
    localStorage.removeItem("wallet");

    expect([localStorage.getItem("theme"), localStorage.getItem("wallet")]).toEqual(["dark", null]);
    expect([realStorage.getItem("theme"), realStorage.getItem("wallet")]).toEqual(["light", null]);

    // Another tab saves and removes
    realStorage.setItem("session", "1");
    expect(localStorage.getItem("session")).toBe("1");
    realStorage.removeItem("session");
    expect([localStorage.getItem("session"), Object.keys(localStorage)]).toEqual([null, ["theme"]]);

    isFull = false;
    localStorage.setItem("theme", "dark");
    expect(realStorage.getItem("theme")).toBe("dark");
    // Memory no longer answers for a saved item
    realStorage.setItem("theme", "light");
    expect([localStorage.getItem("theme"), localStorage.length]).toEqual(["light", 1]);
    localStorage.clear();
    expect(realStorage.length).toBe(0);
  });

  it("keeps changes in memory when storage reads but ignores or refuses them", () => {
    realStorage.setItem("session", "1");
    stubLocalStorage(
      () =>
        ({
          session: "1",
          getItem: (key: string) => realStorage.getItem(key),
          setItem: () => undefined,
          removeItem: () => {
            throw new DOMException("The operation failed.", "InvalidStateError");
          },
        }) as unknown as Storage
    );

    pinLocalStorage();
    localStorage.setItem("theme", "dark");
    localStorage.removeItem("session");

    expect([localStorage.getItem("theme"), localStorage.getItem("session")]).toEqual(["dark", null]);
  });

  it("pins the storage before the app's code loads", async () => {
    stubLocalStorage(() => null);
    let storageOfApp: Storage | undefined;
    vi.doMock("../../../App/bootstrap", () => {
      storageOfApp = window.localStorage;
      return {};
    });

    await import("../../../index");

    await vi.waitFor(() => expect(storageOfApp?.getItem("key")).toBeNull());
  });
});

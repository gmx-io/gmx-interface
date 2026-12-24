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
    const refuse = () => {
      throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
    };
    const fullStorage = new Proxy(realStorage, {
      get: (target, key) => (key === "setItem" ? refuse : Reflect.get(target, key).bind(target)),
    });
    stubLocalStorage(() => fullStorage);

    pinLocalStorage();
    expect(localStorage.getItem("theme")).toBe("light");
    expect(getIsLocalStoragePersistent()).toBe(false);
    localStorage.setItem("theme", "dark");
    localStorage.removeItem("wallet");

    expect([localStorage.getItem("theme"), localStorage.getItem("wallet")]).toEqual(["dark", null]);
    expect([realStorage.getItem("theme"), realStorage.getItem("wallet")]).toEqual(["light", null]);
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

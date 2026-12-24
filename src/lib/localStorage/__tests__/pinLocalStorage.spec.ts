import { afterEach, describe, expect, it } from "vitest";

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
    localStorage.setItem("key", "value");
    localStorage.setItem("other", "1");
    localStorage.removeItem("other");

    expect([localStorage.getItem("key"), localStorage.getItem("other"), localStorage.length]).toEqual([
      "value",
      null,
      1,
    ]);
    expect(localStorage.key(0)).toBe("key");
    expect(getIsLocalStoragePersistent()).toBe(false);
  });

  it("starts from the saved settings when storage can only be read", () => {
    realStorage.setItem("theme", "light");
    const fullStorage: Storage = {
      length: 1,
      key: () => "theme",
      getItem: (key) => realStorage.getItem(key),
      setItem: () => {
        throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
      },
      removeItem: () => undefined,
      clear: () => undefined,
    };
    stubLocalStorage(() => fullStorage);

    pinLocalStorage();
    localStorage.setItem("theme", "dark");

    expect(localStorage.getItem("theme")).toBe("dark");
    expect(realStorage.getItem("theme")).toBe("light");
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";

import { isDevelopment } from "../env";

describe("isDevelopment", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ["app.gmx.io", false],
    ["gmx.io", false],
    ["gmxapp.io", false],
    ["gmxalt.io", false],
    ["localhost:3010", true],
    ["release.gmx-interface.pages.dev", true],
  ])("treats %s as development: %s TRD-330", (host, expected) => {
    vi.stubGlobal("self", { location: new URL(`https://${host}`) });

    expect(isDevelopment()).toBe(expected);
  });
});

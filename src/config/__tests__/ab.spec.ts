import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

async function importAbConfig() {
  return import("../ab");
}

describe("AB flags", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_APP_BUILD_BRANCH", "release");
    localStorage.clear();
    vi.resetModules();
  });

  afterEach(() => vi.unstubAllEnvs());

  it.each([undefined, { abSdk3: { enabled: false }, useTestApi: { enabled: false } }])(
    "applies release defaults until overridden with previous flags %j",
    async (previous) => {
      if (previous) localStorage.setItem("ab-flags", JSON.stringify(previous));
      let abConfig = await importAbConfig();

      expect(abConfig.getAbFlags()).toEqual({
        abSdk3: true,
        useTestApi: false,
        solanaNetwork: true,
        abWebsocket: true,
        keepOrderToastOpen: false,
      });
      abConfig.setAbFlagEnabled("abSdk3", false);

      vi.resetModules();
      abConfig = await importAbConfig();

      expect(abConfig.getIsFlagEnabled("abSdk3")).toBe(false);
    }
  );

  it("drops release defaults but keeps manual choices on the same origin TRD-385", async () => {
    const release = await importAbConfig();
    release.setAbFlagEnabled("useTestApi", true);

    vi.stubEnv("VITE_APP_BUILD_BRANCH", "release-140");
    vi.resetModules();
    const regression = await importAbConfig();
    expect(regression.getAbFlags()).toMatchObject({
      abSdk3: false,
      solanaNetwork: false,
      abWebsocket: false,
      useTestApi: true,
    });
  });

  it.each(["release-139-1", "test", "feature-branch", ""])("keeps experiments opt-in on branch %j", async (branch) => {
    vi.stubEnv("VITE_APP_BUILD_BRANCH", branch);
    const abConfig = await importAbConfig();
    expect(abConfig.getIsFlagEnabled("abSdk3")).toBe(false);
  });

  it("clears a hand-set zero-probability flag on a deployed build", async () => {
    localStorage.setItem("production-preview", "true");
    localStorage.setItem(
      "ab-flags",
      JSON.stringify({
        useTestApi: { enabled: true },
      })
    );

    const abConfig = await importAbConfig();

    expect(abConfig.getIsFlagEnabled("abSdk3")).toBe(false);
    expect(abConfig.getIsFlagEnabled("useTestApi")).toBe(false);
    expect(JSON.parse(localStorage.getItem("ab-flags")!).useTestApi).toEqual({ enabled: false });
  });

  it("removes old flags when config changes", async () => {
    localStorage.setItem(
      "ab-flags",
      JSON.stringify({
        apiSdk2: { enabled: true },
      })
    );

    const abConfig = await importAbConfig();

    expect(abConfig.getAbFlags()).not.toHaveProperty("apiSdk2");
    expect(abConfig.getAbFlags()).toHaveProperty("abSdk3");
  });
});

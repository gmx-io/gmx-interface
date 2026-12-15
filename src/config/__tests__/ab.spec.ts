import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({ isDevelopment: true }));

vi.mock("../env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../env")>()),
  isDevelopment: () => env.isDevelopment,
}));

async function importAbConfig() {
  return import("../ab");
}

describe("AB flags", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_APP_BUILD_BRANCH", "release");
    localStorage.clear();
    vi.resetModules();
    env.isDevelopment = true;
  });

  afterEach(() => vi.unstubAllEnvs());

  it("enables experiments for returning testers and keeps their next choice after reload", async () => {
    localStorage.setItem("ab-flags", JSON.stringify({ abSdk3: { enabled: false }, useTestApi: { enabled: true } }));
    let abConfig = await importAbConfig();

    expect(abConfig.getAbFlags()).toMatchObject({
      abSdk3: true,
      useTestApi: true,
      solanaNetwork: true,
      abWebsocket: true,
      keepOrderToastOpen: false,
    });
    abConfig.setAbFlagEnabled("abSdk3", false);

    vi.resetModules();
    abConfig = await importAbConfig();

    expect(abConfig.getIsFlagEnabled("abSdk3")).toBe(false);
  });

  it.each(["release-139-1", "test", "feature-branch", ""])("keeps experiments opt-in on branch %j", async (branch) => {
    vi.stubEnv("VITE_APP_BUILD_BRANCH", branch);
    const abConfig = await importAbConfig();
    expect(abConfig.getIsFlagEnabled("abSdk3")).toBe(false);
  });

  it("clears a hand-set zero-probability flag on a deployed build", async () => {
    env.isDevelopment = false;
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

    expect(abConfig.getAbStorage()).not.toHaveProperty("apiSdk2");
    expect(abConfig.getAbStorage()).toHaveProperty("abSdk3");
  });
});

import { describe, expect, it, vi } from "vitest";

import { IS_EXPRESS_AVAILABLE_UI_FLAG } from "domain/synthetics/uiFlags/uiFlags";
import { renderHookProbe } from "domain/testUtils/renderHookProbe";

import { useIsGmxAccountTradingPaused } from "../useIsGmxAccountTradingPaused";

const state = vi.hoisted(() => ({ enabled: true }));

vi.mock("domain/synthetics/uiFlags/useUiFlagsRequest", () => ({
  useUiFlagsRequest: () => ({
    uiFlags: { [IS_EXPRESS_AVAILABLE_UI_FLAG]: { enabled: state.enabled, createdAt: "", updatedAt: "" } },
  }),
}));

describe("useIsGmxAccountTradingPaused", () => {
  it("pauses GMX Account trading only while the relay flag is off TRD-256", () => {
    state.enabled = false;
    expect(renderHookProbe(useIsGmxAccountTradingPaused, undefined).result.current).toBe(true);
    state.enabled = true;
    expect(renderHookProbe(useIsGmxAccountTradingPaused, undefined).result.current).toBe(false);
  });
});

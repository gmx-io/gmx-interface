import { act } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { OracleSettingsData } from "domain/synthetics/common/useOracleSettingsData";
import { renderHookProbe } from "domain/testUtils/renderHookProbe";
import { OrderType } from "sdk/utils/orders/types";
import type { OrderInfo } from "sdk/utils/orders/types";

import { useDisabledCancelMarketOrderMessage } from "../useDisabledCancelMarketOrderMessage";

const NOW = 1_000_000;
const order = { orderType: OrderType.MarketDecrease, updatedAtTime: BigInt(NOW) } as OrderInfo;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW * 1000);
});

afterEach(() => {
  vi.useRealTimers();
});

it("counts down from settings that load after the row mounts and clears at expiry", () => {
  const { result, rerender } = renderHookProbe(
    (settings: OracleSettingsData | undefined) => useDisabledCancelMarketOrderMessage(order, settings),
    undefined as OracleSettingsData | undefined
  );
  expect(result.current).toBeUndefined();

  rerender({ requestExpirationTime: 90n });
  expect(result.current).toBe("Cancellable in 1m 30s");

  act(() => void vi.advanceTimersByTime(30_000));
  expect(result.current).toBe("Cancellable in 1m 0s");

  act(() => void vi.advanceTimersByTime(61_000));
  expect(result.current).toBeUndefined();
});

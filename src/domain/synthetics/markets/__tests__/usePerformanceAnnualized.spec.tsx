import { act, cleanup, render } from "@testing-library/react";
import { SWRConfig } from "swr";
import { afterEach, expect, it, vi } from "vitest";

import { AVALANCHE } from "config/chains";
import { GmxSdkProvider } from "context/GmxSdkContext/GmxSdkContext";
import { expandDecimals, PRECISION_DECIMALS } from "lib/numbers";
import { HttpClient } from "sdk/utils/http/http";

import { usePerformanceAnnualized } from "../usePerformanceAnnualized";

const POOL = "0xB7e69749E3d2EDd90ea59A4932EFEa2D41E245d7";
const FULL_LIST = [{ address: POOL, entity: "Market", uniswapV2Performance: "0.5" }];
const VALUE = expandDecimals(5, PRECISION_DECIMALS - 1);
const REFRESH_INTERVAL = 5000;
const SWR_CONFIG = { provider: () => new Map(), refreshInterval: REFRESH_INTERVAL, shouldRetryOnError: false };

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it.each<[string, { address?: string; answers: unknown[]; expected: unknown[] }]>([
  [
    "shows loading for all pools until the first values and keeps them through an empty answer",
    { answers: [[], FULL_LIST, []], expected: ["loading", "loading", VALUE, VALUE] },
  ],
  ["shows N/A for one pool without data", { address: POOL, answers: [[]], expected: ["loading", "N/A"] }],
  [
    "shows N/A for all pools when the API fails after an empty answer",
    { answers: [[], new Error("504")], expected: ["loading", "loading", "N/A"] },
  ],
])("%s TRD-434", async (_name, { address, answers, expected }) => {
  vi.useFakeTimers();
  const fetchJson = vi.spyOn(HttpClient.prototype, "fetchJson");
  answers.forEach((answer) =>
    answer instanceof Error ? fetchJson.mockRejectedValueOnce(answer) : fetchJson.mockResolvedValueOnce(answer)
  );

  let shown: bigint | string | undefined;
  function Probe() {
    const { performance, isLoading } = usePerformanceAnnualized({ chainId: AVALANCHE, period: "30d", address });
    shown = isLoading ? "loading" : performance[POOL] ?? "N/A";
    return null;
  }
  render(
    <SWRConfig value={SWR_CONFIG}>
      <GmxSdkProvider>
        <Probe />
      </GmxSdkProvider>
    </SWRConfig>
  );

  const seen = [shown];
  for (let answered = 0; answered < answers.length; answered++) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(answered === 0 ? 1 : REFRESH_INTERVAL);
    });
    seen.push(shown);
  }

  expect(seen).toEqual(expected);
});

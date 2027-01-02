import { act, cleanup, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderHookProbe } from "domain/testUtils/renderHookProbe";
import { ARBITRUM } from "sdk/configs/chains";
import { getContract } from "sdk/configs/contracts";
import { getWrappedToken, getTokenBySymbol } from "sdk/configs/tokens";

import {
  getKyberSwapBuildFromRoute,
  getKyberSwapRoute,
  type KyberSwapQuote,
  type KyberSwapRouteResult,
} from "../kyberSwap";
import { useExternalSwapInputRequest } from "../useExternalSwapInputRequest";

const allowance = vi.hoisted(() => vi.fn(() => ({})));

vi.mock("../../tokens", () => ({
  getNeedTokenApprove: () => false,
  useTokensAllowanceData: allowance,
}));

vi.mock("lib/metrics", () => ({ metrics: { pushError: vi.fn() } }));

vi.mock("../kyberSwap", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  KYBER_SWAP_REQUEST_TIMEOUT_MS: 10_000,
  getKyberSwapRoute: vi.fn(),
  getKyberSwapBuildFromRoute: vi.fn(),
}));

const initial = 1_000_000_000n;
const enough = 1_002_340_000n;
const insufficient = 1_002_250_000n;
const fetchRoute = vi.mocked(getKyberSwapRoute);
const buildQuote = vi.mocked(getKyberSwapBuildFromRoute);

function renderInputQuote(amount: bigint, key = "wallet-a") {
  const cache = new Map();
  const swrConfig = { provider: () => cache, revalidateOnFocus: false };
  return renderHookProbe(
    ({ amount, key }) =>
      useExternalSwapInputRequest({
        chainId: ARBITRUM,
        tokenInAddress: getTokenBySymbol(ARBITRUM, "USDC").address,
        tokenOutAddress: getWrappedToken(ARBITRUM).address,
        receiverAddress: getContract(ARBITRUM, "ExternalHandler"),
        desiredAmountOut: 990_000_000n,
        initialAmountIn: initial,
        gasPrice: 1n,
        slippage: 100,
        recoveryBudgetKey: key,
        recoveryBudget: { key, amount },
      }),
    { amount, key },
    ({ children }: { children: ReactNode }) => <SWRConfig value={swrConfig}>{children}</SWRConfig>
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  fetchRoute.mockImplementation(async ({ amountIn }) => {
    const first = 998_800_000n + (amountIn - initial) / 2n;
    const second = 997_670_000n + amountIn - initial;
    const outputAmount = first > second ? first : second;
    return {
      amountIn,
      outputAmount,
      routerAddress: getContract(ARBITRUM, "KyberSwapRouter"),
      routeSummary: {
        amountIn: String(amountIn),
        amountOut: String(outputAmount),
      } as KyberSwapRouteResult["routeSummary"],
    };
  });
  buildQuote.mockImplementation(async ({ routeSummary }) => ({
    to: getContract(ARBITRUM, "KyberSwapRouter"),
    data: "0x",
    value: 0n,
    estimatedGas: 1n,
    usdIn: 0n,
    usdOut: 0n,
    priceIn: 0n,
    priceOut: 0n,
    gasPrice: 1n,
    amountIn: BigInt(routeSummary.amountIn),
    outputAmount: BigInt(routeSummary.amountOut),
    slippage: 100,
  }));
});

afterEach(cleanup);

describe("Receive recovery budget", () => {
  it("retries after a top-up makes the additional probe affordable", async () => {
    const { result, rerender } = renderInputQuote(insufficient);
    await waitFor(() => expect(result.current.error).toBeDefined());
    expect(fetchRoute).toHaveBeenCalledTimes(5);
    expect(buildQuote).not.toHaveBeenCalled();

    rerender({ amount: insufficient - 1n, key: "wallet-a" });
    expect(fetchRoute).toHaveBeenCalledTimes(5);

    rerender({ amount: enough, key: "wallet-a" });
    await waitFor(() => expect(result.current.quote?.amountIn).toBe(enough));
    expect(fetchRoute).toHaveBeenCalledTimes(11);
    expect(buildQuote).toHaveBeenCalledTimes(1);
    expect(allowance).toHaveBeenLastCalledWith(ARBITRUM, {
      ownerAddress: getContract(ARBITRUM, "ExternalHandler"),
      spenderAddress: getContract(ARBITRUM, "KyberSwapRouter"),
      tokenAddresses: [getTokenBySymbol(ARBITRUM, "USDC").address],
    });
  });

  it.each(["wallet-a", "wallet-b"])("checks the current budget for %s again after build", async (key) => {
    let releaseBuild!: () => void;
    const holdBuild = new Promise<void>((resolve) => {
      releaseBuild = resolve;
    });
    const build = buildQuote.getMockImplementation()!;
    buildQuote.mockImplementationOnce(async (params): Promise<KyberSwapQuote | undefined> => {
      await holdBuild;
      return build(params);
    });

    const { result, rerender } = renderInputQuote(enough);
    try {
      await waitFor(() => expect(buildQuote).toHaveBeenCalledTimes(1));
      rerender({ amount: insufficient, key });
      await act(async () => releaseBuild());
      await waitFor(() => expect(fetchRoute).toHaveBeenCalledTimes(key === "wallet-a" ? 6 : 11));
      await waitFor(() => {
        expect(result.current.isDataUpToDate).toBe(true);
        expect(result.current.quote).toBeUndefined();
      });
      expect(buildQuote).toHaveBeenCalledTimes(1);
    } finally {
      releaseBuild();
    }
  });

  it("hides a cached additional quote when the current budget falls", async () => {
    const { result, rerender } = renderInputQuote(enough);
    await waitFor(() => expect(result.current.quote?.amountIn).toBe(enough));
    rerender({ amount: insufficient, key: "wallet-a" });

    expect(result.current.quote).toBeUndefined();
    expect(result.current.error).toBeDefined();
    expect(fetchRoute).toHaveBeenCalledTimes(6);
  });

  it("does not retry a missing provider quote after a top-up", async () => {
    fetchRoute.mockResolvedValueOnce(undefined);
    const { result, rerender } = renderInputQuote(insufficient);
    await waitFor(() => expect(result.current.error).toBeDefined());
    rerender({ amount: enough, key: "wallet-a" });

    expect(fetchRoute).toHaveBeenCalledTimes(1);
    expect(buildQuote).not.toHaveBeenCalled();
  });
});

import { test, expect } from "@playwright/experimental-ct-react";
import type { Locator, Page, Route } from "playwright-core";
import { encodeFunctionData, formatUnits, parseAbi, type Address } from "viem";

import { DEFAULT_SLIPPAGE_AMOUNT } from "config/factors";
import { MOCK_ACCOUNT_PRIVATE_KEY, MockChain } from "domain/testUtils/rpc/mockChain";
import { installRpcResponder } from "domain/testUtils/rpc/playwrightAdapter";
import { getDataQALocator } from "lib/__tests__/testUtils";
import { ARBITRUM } from "sdk/configs/chains";
import { getContract } from "sdk/configs/contracts";
import { getTokenBySymbol } from "sdk/configs/tokens";

import { TradeBoxStory } from "./TradeBox.ct.stories";

// Real Arbitrum addresses mirrored by the fixtures (mockTokens pulls them from sdk configs).
const USDC_ADDRESS = "0xaf88d065e77c8cC2239327C5EDb3A432268e5831";
const WETH_ADDRESS = "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1";
const KYBER_ROUTER = "0x6131B5fae19EA4f9D964eAc0408E4408b66337b5";
const ARB_ADDRESS = getTokenBySymbol(ARBITRUM, "ARB").address;
const ARB_TO_WETH = { from: ARB_ADDRESS, to: WETH_ADDRESS };
const USDC_TO_WETH = { from: USDC_ADDRESS, to: WETH_ADDRESS };
const EXTERNAL_HANDLER = getContract(ARBITRUM, "ExternalHandler");
const KYBER_SWAP_ABI = parseAbi([
  "struct Description { address srcToken; address dstToken; address[] srcReceivers; uint256[] srcAmounts; address[] feeReceivers; uint256[] feeAmounts; address dstReceiver; uint256 amount; uint256 minReturnAmount; uint256 flags; bytes permit; }",
  "function swapSimpleMode(address caller, Description desc, bytes executorData, bytes clientData)",
]);

const KYBER_ROUTES_URL = "**/aggregator-api.kyberswap.com/arbitrum/api/v1/routes**";
const KYBER_BUILD_URL = "**/aggregator-api.kyberswap.com/arbitrum/api/v1/route/build**";

// 1000 USDC -> 0.5 ETH
const ROUTE_SUMMARY = {
  tokenIn: USDC_ADDRESS,
  amountIn: "1000000000",
  amountInUsd: "1000",
  tokenOut: WETH_ADDRESS,
  amountOut: "500000000000000000",
  amountOutUsd: "1000",
  gas: "500000",
  gasPrice: "10000000",
  gasUsd: "0.5",
  extraFee: { feeAmount: "0", chargeFeeBy: "", isInBps: false, feeReceiver: "" },
  route: [[]],
};

// 1 WETH -> 2000 USDC
const WETH_TO_USDC_SUMMARY: Partial<typeof ROUTE_SUMMARY> = {
  tokenIn: WETH_ADDRESS,
  amountIn: "1000000000000000000",
  amountInUsd: "2000",
  tokenOut: USDC_ADDRESS,
  amountOut: "2000000000",
  amountOutUsd: "2000",
};

async function mockKyberSuccess(
  page: Page,
  {
    delayMs = 0,
    amountOut,
    amountOutUsd,
    amountOutForInput,
    beforeRouteReply,
    summary: summaryOverride,
  }: {
    delayMs?: number;
    amountOut?: string;
    amountOutUsd?: string;
    amountOutForInput?: (amountIn: bigint) => bigint | undefined;
    beforeRouteReply?: (requestCount: number) => Promise<void> | undefined;
    summary?: Partial<typeof ROUTE_SUMMARY>;
  } = {}
) {
  const summary = {
    ...ROUTE_SUMMARY,
    ...summaryOverride,
    ...(amountOut !== undefined ? { amountOut } : {}),
    ...(amountOutUsd !== undefined ? { amountOutUsd } : {}),
  };
  const counters = { routes: 0, builds: 0, minimum: 0n, inputs: [] as bigint[] };
  await page.route(KYBER_ROUTES_URL, async (route: Route) => {
    counters.routes++;
    if (delayMs) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    const amountIn = new URL(route.request().url()).searchParams.get("amountIn");
    if (amountIn) counters.inputs.push(BigInt(amountIn));
    await beforeRouteReply?.(counters.routes);
    const output = amountIn ? amountOutForInput?.(BigInt(amountIn)) : undefined;
    if (amountOutForInput && output === undefined) {
      await route.fulfill({ json: { code: 4008, message: "route not found", data: null } });
      return;
    }
    const routeSummary = output !== undefined ? { ...summary, amountIn, amountOut: output.toString() } : summary;
    await route.fulfill({
      json: { code: 0, message: "ok", data: { routeSummary, routerAddress: KYBER_ROUTER } },
    });
  });
  await page.route(KYBER_BUILD_URL, (route: Route) => {
    const { sender, recipient, slippageTolerance, routeSummary } = route.request().postDataJSON();
    expect(sender).toBe(EXTERNAL_HANDLER);
    expect(recipient).toBe(EXTERNAL_HANDLER);
    const quoted = amountOutForInput ? (routeSummary as typeof summary) : summary;
    counters.builds++;
    counters.minimum = (BigInt(quoted.amountOut) * BigInt(10_000 - slippageTolerance)) / 10_000n;
    const data = encodeFunctionData({
      abi: KYBER_SWAP_ABI,
      functionName: "swapSimpleMode",
      args: [
        KYBER_ROUTER,
        {
          srcToken: quoted.tokenIn as Address,
          dstToken: quoted.tokenOut as Address,
          srcReceivers: [],
          srcAmounts: [],
          feeReceivers: [],
          feeAmounts: [],
          dstReceiver: EXTERNAL_HANDLER,
          amount: BigInt(quoted.amountIn),
          minReturnAmount: counters.minimum,
          flags: 32n,
          permit: "0x",
        },
        "0x",
        "0x",
      ],
    });
    return route.fulfill({
      json: {
        code: 0,
        message: "ok",
        data: {
          amountIn: quoted.amountIn,
          amountInUsd: quoted.amountInUsd,
          amountOut: quoted.amountOut,
          amountOutUsd: quoted.amountOutUsd,
          gas: quoted.gas,
          gasUsd: quoted.gasUsd,
          outputChange: { amount: "0", percent: 0, level: 0 },
          data,
          routerAddress: KYBER_ROUTER,
        },
      },
    });
  });
  return counters;
}

async function mockKyberNoRoute(page: Page) {
  await page.route(KYBER_ROUTES_URL, (route: Route) =>
    route.fulfill({ json: { code: 4008, message: "route not found", data: null } })
  );
}

type PageLike = {
  locator: (selector: string) => Locator;
  getByText: (text: string | RegExp, options?: { exact?: boolean }) => Locator;
};

test.beforeEach(async ({ page }) => {
  // Hermetic: fixtures provide all data, the mock chain answers RPC (unlimited allowance), other requests are dropped.
  // Kyber mocks are registered per-test after this and take precedence (later routes win).
  const chain = new MockChain({ walletPrivateKey: MOCK_ACCOUNT_PRIVATE_KEY });
  await installRpcResponder(page, {
    handle: (chainId, request) =>
      request.method === "eth_getTransactionCount" ? Promise.resolve("0x1") : chain.handle(chainId, request),
  });
});

async function openSwap(page: PageLike) {
  await page.locator(getDataQALocator("trade-direction-swap")).getByRole("button", { name: "Swap" }).click();
}

async function openExecutionDetails(page: PageLike) {
  await page.getByText("Execution details").click();
}

async function armLatch(page: PageLike) {
  await page.locator(getDataQALocator("test-external-swap-latch")).click();
}

test.describe("External swaps", () => {
  for (const { name, accountCode, eligible } of [
    { name: "a fresh ordinary wallet", accountCode: "0x", eligible: true },
    { name: "a contract wallet", accountCode: "0x6080604052", eligible: false },
    { name: "an unreadable wallet", accountCode: undefined, eligible: false },
  ]) {
    test(`external Express quote eligibility for ${name}`, async ({ mount, page }) => {
      const chain = new MockChain({ walletPrivateKey: MOCK_ACCOUNT_PRIVATE_KEY });
      await installRpcResponder(page, {
        handle: async (chainId, request) => {
          if (
            request.method === "eth_getCode" &&
            Array.isArray(request.params) &&
            request.params[0] === chain.account
          ) {
            if (accountCode === undefined) throw new Error("Account code unavailable");
            return accountCode;
          }
          return chain.handle(chainId, request);
        },
      });
      const calls = await mockKyberSuccess(page);
      await mount(<TradeBoxStory connected expressOn withExternalSwapHandler marketScenario="drainedEthPool" />);
      await openSwap(page);
      await page.locator(getDataQALocator("pay-input")).fill("1000");
      const button = page.locator(getDataQALocator("confirm-trade-button"));

      if (eligible) {
        await openExecutionDetails(page);
        await expect(page.getByText("KyberSwap (external)", { exact: true })).toBeVisible();
        expect(calls.routes).toBeGreaterThan(0);
      } else {
        await expect(button).toHaveText("Insufficient GMX pool liquidity");
        await expect(button).toBeDisabled();
        expect(calls.routes).toBe(0);
      }
    });
  }

  test("an external swap can use Classic when the wallet can only pay the native fee", async ({ mount, page }) => {
    await mockKyberSuccess(page);
    await mount(
      <TradeBoxStory
        connected
        expressOn
        withExpressFeeEstimate
        inactiveForm
        withExternalSwapHandler
        marketScenario="drainedEthPool"
        seedSwapPair={USDC_TO_WETH}
        seedGasPaymentTokenAddress={WETH_ADDRESS}
        usdcWalletBalance="1000000000"
        zeroWethBalance
      />
    );
    await page.locator(getDataQALocator("pay-input")).fill("1000");
    await openExecutionDetails(page);
    await expect(page.getByText("KyberSwap (external)", { exact: true })).toBeVisible();
    await expect(page.locator(getDataQALocator("confirm-trade-button"))).toBeEnabled();
  });

  for (const { name, slope, capped } of [
    { name: "nonlinear", slope: 500n, capped: false },
    { name: "capped", slope: 997n, capped: true },
  ]) {
    test(`Receive finds a sufficient ${name} external route`, async ({ mount, page }) => {
      const desired = 500000000000000000n;
      const scale = 10_000n - BigInt(DEFAULT_SLIPPAGE_AMOUNT);
      const target = (desired * 10_000n + scale - 1n) / scale;
      let initial: bigint | undefined;
      const counters = await mockKyberSuccess(page, {
        amountOutForInput: (amountIn) => {
          if (initial === undefined) initial = amountIn;
          if (capped && amountIn * 1_000n > initial * 1_003n) return undefined;
          return (target * 9_988n) / 10_000n + ((amountIn - initial) * target * slope) / (1_000n * initial);
        },
      });
      await mount(<TradeBoxStory connected withExternalSwapHandler marketScenario="drainedEthPool" />);

      await openSwap(page);
      const receive = page.locator(getDataQALocator("swap-receive-input"));
      await receive.fill("0.5");
      await openExecutionDetails(page);

      await expect(page.getByText("KyberSwap (external)", { exact: true })).toBeVisible({ timeout: 15_000 });
      await expect(receive).toHaveValue("0.5");
      if (capped) {
        expect(counters.routes).toBeLessThanOrEqual(5);
      } else {
        expect(counters.routes).toBe(6);
      }
      expect(counters.builds).toBe(1);
      expect(counters.minimum).toBeGreaterThanOrEqual(desired);
    });
  }

  for (const { name, limit, expectedRequests, insufficient } of [
    { name: "uses the affordable estimate", limit: 1_002_340_000n, expectedRequests: 6, insufficient: false },
    {
      name: "bounds the extra estimate to the balance",
      limit: 1_002_250_000n,
      expectedRequests: 6,
      insufficient: true,
    },
  ]) {
    test(`Receive ${name} when the route changes late`, async ({ mount, page }) => {
      const desired = 495000000000000000n;
      const scale = 10_000n - BigInt(DEFAULT_SLIPPAGE_AMOUNT);
      const target = (desired * 10_000n + scale - 1n) / scale;
      const initial = 1_000_000_000n;
      const counters = await mockKyberSuccess(page, {
        amountOutForInput: (amountIn) => {
          if (!insufficient && amountIn > limit) return undefined;
          const first = 998_800_000n + (amountIn - initial) / 2n;
          const second = 997_670_000n + (amountIn - initial);
          return (target * (first > second ? first : second)) / initial;
        },
      });
      await mount(
        <TradeBoxStory
          connected
          withExternalSwapHandler
          marketScenario="drainedEthPool"
          usdcWalletBalance={limit.toString()}
          expressOrdersDisabled
        />
      );

      await openSwap(page);
      await page.locator(getDataQALocator("swap-receive-input")).fill("0.495");
      const button = page.locator(getDataQALocator("confirm-trade-button"));
      if (!insufficient) {
        await openExecutionDetails(page);
        await expect(page.getByText("KyberSwap (external)", { exact: true })).toBeVisible();
        await expect(button).toBeEnabled();
        expect(counters.inputs.at(-1)).toBe(limit);
        expect(counters.minimum).toBeGreaterThanOrEqual(desired);
        expect(counters.builds).toBe(1);
      } else {
        await expect(button).toHaveText("Insufficient GMX pool liquidity");
        await expect(button).toBeDisabled();
        expect(counters.builds).toBe(0);
      }
      expect(counters.routes).toBe(expectedRequests);
      expect(counters.inputs.at(-1)).toBeLessThanOrEqual(limit);
    });
  }

  test("Receive skips the old extra request when the user changes the amount", async ({ mount, page }) => {
    const scale = 10_000n - BigInt(DEFAULT_SLIPPAGE_AMOUNT);
    const target = (500000000000000000n * 10_000n + scale - 1n) / scale;
    const newDesired = 510000000000000000n;
    let initial: bigint | undefined;
    let releaseFifthQuote!: () => void;
    const holdFifthQuote = new Promise<void>((resolve) => {
      releaseFifthQuote = resolve;
    });
    const counters = await mockKyberSuccess(page, {
      beforeRouteReply: (requestCount) => (requestCount === 5 ? holdFifthQuote : undefined),
      amountOutForInput: (amountIn) => {
        if (initial === undefined) initial = amountIn;
        if (amountIn * 100n > initial * 101n) return (newDesired * 10_000n + scale - 1n) / scale;
        return (target * 9_988n) / 10_000n + ((amountIn - initial) * target) / (2n * initial);
      },
    });
    await mount(<TradeBoxStory connected withExternalSwapHandler marketScenario="drainedEthPool" />);

    await openSwap(page);
    const receive = page.locator(getDataQALocator("swap-receive-input"));
    try {
      await receive.fill("0.5");
      await expect.poll(() => counters.routes).toBe(5);
      await receive.fill("0.51");
      await expect.poll(() => counters.builds).toBe(1);
      releaseFifthQuote();
      await expect(receive).toHaveValue("0.51");
      expect(counters.minimum).toBeGreaterThanOrEqual(newDesired);
      expect(counters.routes).toBe(6);
    } finally {
      releaseFifthQuote();
    }
  });

  for (const { name, status, code, delay, onRefresh } of [
    { name: "ten-second outage", status: 503, code: 503, delay: 10_000, onRefresh: false },
    { name: "rate limit", status: 429, code: 429, delay: 45_000, onRefresh: false },
    { name: "initial missing route", status: 200, code: 4008, delay: 30_000, onRefresh: false },
    { name: "missing route at refresh", status: 200, code: 4008, delay: 30_000, onRefresh: true },
  ]) {
    test(`Receive automatic recovery after ${name}`, async ({ mount, page }) => {
      await page.clock.install();
      const counters = await mockKyberSuccess(page, { amountOutForInput: (amount) => amount * 500_000_000n });
      const failures: number[] = [];
      let firstFailure = 0;
      async function intercept(route: Route) {
        const now = await page.evaluate(() => Date.now());
        if (status === 503 && firstFailure && now - firstFailure >= delay) return route.fallback();
        firstFailure = firstFailure || now;
        failures.push(now);
        return route.fulfill({
          status,
          headers: status === 429 ? { "Retry-After": "45", "Access-Control-Expose-Headers": "Retry-After" } : {},
          json: { code, message: name, data: null },
        });
      }
      if (!onRefresh) await page.route(KYBER_ROUTES_URL, intercept, status === 503 ? undefined : { times: 1 });
      await mount(
        <TradeBoxStory connected withExternalSwapHandler refreshExternalQuotes marketScenario="drainedEthPool" />
      );
      await openSwap(page);
      const input = page.locator(getDataQALocator("swap-receive-input"));
      await input.fill("0.495");
      const routeName = page.getByText("KyberSwap (external)", { exact: true });
      if (onRefresh) {
        await openExecutionDetails(page);
        await expect(routeName).toBeVisible();
        await page.route(KYBER_ROUTES_URL, intercept, { times: 1 });
        await page.clock.runFor(5_100);
      }
      await expect.poll(() => failures.length).toBeGreaterThan(0);
      await expect(page.locator(getDataQALocator("confirm-trade-button"))).toBeDisabled();
      if (status === 429) {
        await page.clock.fastForward(40_000);
        expect(counters.routes).toBe(0);
        await page.evaluate(() => window.dispatchEvent(new Event("online")));
        await page.clock.runFor(500);
        expect(counters.routes).toBe(0);
      }
      await page.clock.runFor(status === 429 ? 5_500 : 38_000);
      if (!onRefresh) await openExecutionDetails(page);
      await expect(routeName).toBeVisible();
      expect(counters.minimum).toBeGreaterThanOrEqual(495000000000000000n);
      await expect(input).toHaveValue("0.495");
      if (status === 503) expect(failures).toHaveLength(3);
    });
  }

  for (const onRefresh of [false, true]) {
    for (const status of [200, 400, 422, undefined]) {
      const failure = status === undefined ? "an empty search" : `a price change (HTTP ${status})`;
      test(`Receive recovers after ${failure} on ${onRefresh ? "refresh" : "first quote"}`, async ({ mount, page }) => {
        await page.clock.install();
        const desired = 495000000000000000n;
        const scale = BigInt(10_000 - DEFAULT_SLIPPAGE_AMOUNT);
        const target = (desired * 10_000n + scale - 1n) / scale;
        let missedProbes = 0;
        let seed: bigint | undefined;
        let failSearch = status === undefined && !onRefresh;
        const counters = await mockKyberSuccess(page, {
          amountOutForInput: (amount) => {
            if (!failSearch || missedProbes === 5) return target;
            seed = seed ?? amount;
            missedProbes++;
            return (amount * target * (10_000n - 2n * BigInt(missedProbes))) / (seed * 10_000n);
          },
        });
        let failedBuilds = 0;
        const interceptBuild = () =>
          page.route(
            KYBER_BUILD_URL,
            (route) => {
              failedBuilds++;
              return route.fulfill({ status, json: { code: 4222, message: "Price changed", data: null } });
            },
            { times: 1 }
          );
        if (status !== undefined && !onRefresh) await interceptBuild();
        await mount(
          <TradeBoxStory connected withExternalSwapHandler refreshExternalQuotes marketScenario="drainedEthPool" />
        );
        await openSwap(page);
        await openExecutionDetails(page);
        const input = page.locator(getDataQALocator("swap-receive-input"));
        const routeName = page.getByText("KyberSwap (external)", { exact: true });
        const button = page.locator(getDataQALocator("confirm-trade-button"));
        await input.fill("0.495");
        if (onRefresh) {
          await expect(routeName).toBeVisible();
          if (status === undefined) failSearch = true;
          else await interceptBuild();
          await page.clock.runFor(5_100);
        }
        await expect
          .poll(() => (status === undefined ? missedProbes : failedBuilds))
          .toBe(status === undefined ? 5 : 1);
        await expect(routeName).not.toBeVisible();
        await expect(button).toBeDisabled();
        const before = counters.routes;
        await page.clock.runFor(status === undefined ? 29_000 : 1_500);
        expect(counters.routes).toBe(before);
        await page.clock.runFor(1_500);
        await expect(routeName).toBeVisible();
        await expect(input).toHaveValue("0.495");
        expect(counters.routes).toBe(before + 1);
        expect(counters.minimum).toBeGreaterThanOrEqual(desired);
      });
    }
  }

  test("Receive discards the delayed search after the amount changes", async ({ mount, page }) => {
    await page.clock.install();
    let unavailable = true;
    const counters = await mockKyberSuccess(page, {
      amountOutForInput: () => (unavailable ? 250000000000000000n : 600000000000000000n),
    });
    await mount(<TradeBoxStory connected withExternalSwapHandler marketScenario="drainedEthPool" />);
    await openSwap(page);
    const input = page.locator(getDataQALocator("swap-receive-input"));
    await input.fill("0.495");
    await expect(page.getByText("Swap on an external aggregator")).toBeVisible();
    const before = counters.routes;
    unavailable = false;
    await input.fill("0.594");
    await page.clock.runFor(500);
    await expect.poll(() => counters.builds).toBe(1);
    await page.clock.fastForward(31_000);
    expect(counters.routes).toBe(before + 1);
    expect(counters.minimum).toBeGreaterThanOrEqual(594000000000000000n);
  });

  for (const event of ["online", "visibilitychange"]) {
    test(`Receive resumes the current input on ${event}`, async ({ mount, page }) => {
      await page.clock.install();
      const counters = await mockKyberSuccess(page, { amountOutForInput: (amount) => amount * 500_000_000n });
      await page.route(KYBER_ROUTES_URL, (route) => route.fulfill({ status: 503 }), { times: 1 });
      await mount(<TradeBoxStory connected withExternalSwapHandler marketScenario="drainedEthPool" />);
      await openSwap(page);
      const input = page.locator(getDataQALocator("swap-receive-input"));
      await input.fill("0.495");
      await expect(page.getByText("Swap on an external aggregator")).toBeVisible();
      await page.evaluate((event) => {
        if (event === "online") {
          window.dispatchEvent(new Event("offline"));
        } else {
          Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
          document.dispatchEvent(new CustomEvent("visibilitychange", { detail: undefined }));
        }
      }, event);
      await page.clock.fastForward(38_000);
      expect(counters.routes).toBe(0);
      await page.evaluate((event) => {
        if (event === "online") {
          window.dispatchEvent(new Event("online"));
        } else {
          Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
          document.dispatchEvent(new CustomEvent("visibilitychange", { detail: undefined }));
        }
      }, event);
      await page.clock.runFor(500);
      await openExecutionDetails(page);
      await expect(page.getByText("KyberSwap (external)", { exact: true })).toBeVisible();
      await expect(input).toHaveValue("0.495");
      expect(counters.builds).toBe(1);
    });
  }

  test("Receive refreshes the original amount after a sub-debounce edit", async ({ mount, page }) => {
    await page.clock.install();
    let release!: () => void;
    const heldReply = new Promise<void>((resolve) => {
      release = resolve;
    });
    const counters = await mockKyberSuccess(page, {
      beforeRouteReply: (count) => (count === 1 ? heldReply : undefined),
      amountOutForInput: () => 500000000000000000n,
    });
    await mount(<TradeBoxStory connected withExternalSwapHandler marketScenario="drainedEthPool" />);
    await openSwap(page);
    const input = page.locator(getDataQALocator("swap-receive-input"));
    try {
      await input.fill("0.495");
      await page.clock.runFor(310);
      await expect.poll(() => counters.routes).toBe(1);
      await input.fill("0.49");
      await input.fill("0.495");
      await page.clock.runFor(500);
      await expect.poll(() => counters.builds).toBe(1);
      expect(counters.routes).toBe(2);
      expect(counters.inputs[0]).toBe(counters.inputs[1]);
      release();
      await openExecutionDetails(page);
      const routeName = page.getByText("KyberSwap (external)", { exact: true });
      await expect(routeName).toBeVisible();
      expect(counters.builds).toBe(1);

      await input.fill("0.49");
      await input.fill("0.495");
      await expect(routeName).not.toBeVisible();
      await expect(page.locator(getDataQALocator("confirm-trade-button"))).toBeDisabled();
      await page.clock.runFor(500);
      await expect(routeName).toBeVisible();
      expect(counters.builds).toBe(2);
      expect(counters.routes).toBe(3);
    } finally {
      release();
    }
  });

  for (const express of [false, true]) {
    for (const liquidity of [false, true]) {
      test(`Receive wallet balance with Express ${express}, GMX liquidity ${liquidity}`, async ({ mount, page }) => {
        const counters = await mockKyberSuccess(page, { amountOutForInput: (amount) => amount * 501_000_000n });
        await mount(
          <TradeBoxStory
            connected
            withExternalSwapHandler
            expressOn={express}
            expressOrdersDisabled={!express}
            withExpressFeeEstimate={express}
            inactiveForm={express}
            seedGasPaymentTokenAddress={express ? USDC_ADDRESS : undefined}
            usdcWalletBalance="20000000"
            marketScenario={liquidity ? "expensivePartialEthPool" : express ? "feeOnlyEthPool" : "drainedEthPool"}
          />
        );
        await openSwap(page);
        await openExecutionDetails(page);
        const input = page.locator(getDataQALocator("swap-receive-input"));
        const button = page.locator(getDataQALocator("confirm-trade-button"));
        await input.fill("0.005");
        await expect(page.getByText("KyberSwap (external)", { exact: true })).toBeVisible();
        await expect(button).toBeEnabled();
        expect(counters.inputs.at(-1)).toBeLessThan(20_000_000n);
        expect(counters.minimum).toBeGreaterThanOrEqual(5_000_000_000_000_000n);
        await expect(page.locator(getDataQALocator("info-row-network-fee"))).toContainText(express ? "USDC" : "ETH");
        if (express) await expect(page.getByText(/Low USDC balance/)).toBeVisible();

        const nearlyFullBalance = (19_999_999n * 501_000_000n * BigInt(10_000 - DEFAULT_SLIPPAGE_AMOUNT)) / 10_000n;
        await input.fill(formatUnits(nearlyFullBalance, 18));
        await expect.poll(() => counters.minimum).toBeGreaterThanOrEqual(nearlyFullBalance);
        expect(counters.inputs.at(-1)).toBeLessThan(20_000_000n);
        await expect(button).toBeEnabled();
        await input.fill("0.011");
        await expect(button).toHaveText("Insufficient USDC balance");
        await expect(button).toBeDisabled();
        await expect(page.getByText("KyberSwap (external)", { exact: true })).toBeVisible();
        expect(counters.inputs.at(-1)).toBeGreaterThan(20_000_000n);
      });
    }
  }

  test("Receive recovers after one temporary route error without editing", async ({ mount, page }) => {
    await page.clock.install();
    const desired = 495000000000000000n;
    const scale = 10_000n - BigInt(DEFAULT_SLIPPAGE_AMOUNT);
    const target = (desired * 10_000n + scale - 1n) / scale;
    const counters = await mockKyberSuccess(page, { amountOutForInput: () => target });
    await page.route(
      KYBER_ROUTES_URL,
      (route) => route.fulfill({ status: 503, json: { code: 503, message: "Service unavailable" } }),
      { times: 1 }
    );
    await mount(<TradeBoxStory connected withExternalSwapHandler marketScenario="drainedEthPool" />);
    await openSwap(page);
    const input = page.locator(getDataQALocator("swap-receive-input"));
    await input.fill("0.495");
    await expect(page.getByText("Swap on an external aggregator")).toBeVisible();
    await page.clock.runFor(6_000);
    await openExecutionDetails(page);
    await expect(page.getByText("KyberSwap (external)", { exact: true })).toBeVisible();
    await expect(input).toHaveValue("0.495");
    expect(counters.routes).toBe(1);
    expect(counters.minimum).toBeGreaterThanOrEqual(desired);
  });

  for (const externalOnly of [false, true]) {
    test(`Receive refreshes tight ARB routes from 1 to 1.5 ETH (external only: ${externalOnly})`, async ({
      mount,
      page,
    }) => {
      await page.clock.install();
      let threshold = 0n;
      let target = 0n;
      const counters = await mockKyberSuccess(page, {
        summary: { tokenIn: ARB_ADDRESS },
        amountOutForInput: (input) => {
          const band = threshold / 20_000n;
          if (input < threshold) {
            return input >= threshold - band ? target - (target * 3n) / 10_000_000n : (input * target) / threshold;
          }
          const divisor = input > threshold + band ? threshold - band / 2n : threshold;
          return (input * target) / divisor;
        },
      });
      await mount(
        <TradeBoxStory
          connected
          withExternalSwapHandler
          withArbSwapMarket
          refreshExternalQuotes
          marketScenario={externalOnly ? "drainedEthPool" : undefined}
          seedSwapPair={ARB_TO_WETH}
        />
      );
      await openExecutionDetails(page);

      for (const tenths of [10, 11, 12, 13, 14, 15]) {
        const desired = BigInt(tenths) * 10n ** 17n;
        const scale = 10_000n - BigInt(DEFAULT_SLIPPAGE_AMOUNT);
        target = (desired * 10_000n + scale - 1n) / scale;
        const buildsBefore = counters.builds;
        const routesBefore = counters.routes;
        threshold = target * 17_480n;
        await page.locator(getDataQALocator("swap-receive-input")).fill((tenths / 10).toString());
        await expect.poll(() => counters.builds).toBeGreaterThan(buildsBefore);
        await expect(page.getByText("KyberSwap (external)", { exact: true })).toBeVisible();
        expect(counters.routes - routesBefore).toBeLessThanOrEqual(6);
        expect(counters.minimum).toBeGreaterThanOrEqual(desired);

        const beforeRefresh = counters.routes;
        threshold = target * 17_500n;
        await page.clock.runFor(5_100);
        await expect.poll(() => counters.builds).toBeGreaterThan(buildsBefore + 1);
        await expect(page.getByText("KyberSwap (external)", { exact: true })).toBeVisible();
        expect(counters.routes - beforeRefresh).toBeLessThanOrEqual(6);
        expect(counters.minimum).toBeGreaterThanOrEqual(desired);
      }

      const buildsBeforeBetterGmxRoute = counters.builds;
      threshold = target * 19_000n;
      await page.clock.runFor(5_100);
      await expect.poll(() => counters.builds).toBeGreaterThan(buildsBeforeBetterGmxRoute);
      await expect(page.getByText(externalOnly ? "KyberSwap (external)" : "GMX pools", { exact: true })).toBeVisible();
    });
  }

  test("Receive clears an older quote and recovers after a temporary build error", async ({ mount, page }) => {
    await page.clock.install();
    const desired = 495000000000000000n;
    const scale = 10_000n - BigInt(DEFAULT_SLIPPAGE_AMOUNT);
    const target = (desired * 10_000n + scale - 1n) / scale;
    const counters = await mockKyberSuccess(page, { amountOutForInput: () => target });
    await mount(
      <TradeBoxStory connected withExternalSwapHandler refreshExternalQuotes marketScenario="drainedEthPool" />
    );
    await openSwap(page);
    await page.locator(getDataQALocator("swap-receive-input")).fill("0.495");
    await openExecutionDetails(page);
    const externalRoute = page.getByText("KyberSwap (external)", { exact: true });
    await expect(externalRoute).toBeVisible();

    let failedBuilds = 0;
    await page.route(
      KYBER_BUILD_URL,
      (route) => {
        failedBuilds++;
        return route.fulfill({ status: 502, json: { code: 502, message: "Service unavailable" } });
      },
      { times: 1 }
    );
    await page.clock.runFor(5_100);
    await expect.poll(() => failedBuilds).toBe(1);
    await expect(externalRoute).not.toBeVisible();
    await expect(page.locator(getDataQALocator("confirm-trade-button"))).toBeDisabled();
    await page.clock.runFor(2_100);
    await expect(externalRoute).toBeVisible();
    expect(counters.builds).toBe(2);
    expect(counters.minimum).toBeGreaterThanOrEqual(desired);
  });

  test("Receive backs off to sparse retries while the provider stays unavailable", async ({ mount, page }) => {
    await page.clock.install();
    const times: number[] = [];
    await page.route(KYBER_ROUTES_URL, async (route) => {
      times.push(await page.evaluate(() => Date.now()));
      await route.fulfill({ status: 503, json: { code: 503, message: "Service unavailable" } });
    });
    await mount(<TradeBoxStory connected withExternalSwapHandler marketScenario="drainedEthPool" />);
    await openSwap(page);
    await page.locator(getDataQALocator("swap-receive-input")).fill("0.495");
    await expect(page.getByText("Swap on an external aggregator")).toBeVisible();
    await page.clock.runFor(45_000);

    expect(times).toHaveLength(4);
    expect(times[1] - times[0]).toBeGreaterThanOrEqual(2_000);
    expect(times[2] - times[1]).toBeGreaterThanOrEqual(4_000);
    expect(times[3] - times[2]).toBeGreaterThanOrEqual(30_000);
  });

  test("Receive does not resume an old retry after the amount changes", async ({ mount, page }) => {
    await page.clock.install();
    const requests: string[] = [];
    await page.route(KYBER_ROUTES_URL, (route) => {
      const amount = new URL(route.request().url()).searchParams.get("amountIn")!;
      requests.push(amount);
      const temporary = requests.length === 1;
      return route.fulfill({
        status: temporary ? 503 : 200,
        json: { code: temporary ? 503 : 4008, message: "No response", data: null },
      });
    });
    await mount(<TradeBoxStory connected withExternalSwapHandler marketScenario="drainedEthPool" />);
    await openSwap(page);
    const receive = page.locator(getDataQALocator("swap-receive-input"));
    await receive.fill("0.495");
    await expect(page.getByText("Swap on an external aggregator")).toBeVisible();
    await receive.fill("0.6");
    await page.clock.runFor(10_000);

    expect(requests).toHaveLength(2);
    expect(requests[1]).not.toBe(requests[0]);
    await expect(page.locator(getDataQALocator("confirm-trade-button"))).toBeDisabled();
  });

  test("Receive avoids retrying after the provider denies access", async ({ mount, page }) => {
    await page.clock.install();
    let requests = 0;
    await page.route(KYBER_ROUTES_URL, async (route) => {
      requests++;
      await route.fulfill({ status: 403, json: { code: 403, message: "Access denied", data: null } });
    });
    await mount(<TradeBoxStory connected withExternalSwapHandler marketScenario="drainedEthPool" />);

    await openSwap(page);
    await page.locator(getDataQALocator("swap-receive-input")).fill("0.5");
    await expect(page.getByText("Swap on an external aggregator")).toBeVisible();
    await page.clock.runFor(45_000);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    await page.clock.runFor(5_000);

    expect(requests).toBe(1);
  });

  test("routes a swap through KyberSwap when GMX pools can't fill it", async ({ mount, page }) => {
    await mockKyberSuccess(page);
    await mount(<TradeBoxStory withExternalSwapHandler marketScenario="drainedEthPool" />);

    await openSwap(page);
    await page.locator(getDataQALocator("pay-input")).fill("1000");

    const receiveInput = page.locator(getDataQALocator("swap-receive-input"));
    await expect(receiveInput).toHaveValue("0.5", { timeout: 15_000 });

    await openExecutionDetails(page);
    await expect(page.getByText("Swap route")).toBeVisible();
    await expect(page.getByText("KyberSwap (external)")).toBeVisible();
  });

  test("shows the no-route banner with an aggregator escape when Kyber has nothing either", async ({ mount, page }) => {
    await mockKyberNoRoute(page);
    await mount(<TradeBoxStory connected withExternalSwapHandler marketScenario="drainedEthPool" />);

    await openSwap(page);
    await page.locator(getDataQALocator("pay-input")).fill("1000");

    await expect(
      page.getByText("GMX pools can't fill this swap, and no external route is available", { exact: false })
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("Swap on an external aggregator")).toBeVisible();

    const submitButton = page.locator(getDataQALocator("confirm-trade-button"));
    await expect(submitButton).toHaveText("Insufficient GMX pool liquidity");
    await expect(submitButton).toBeDisabled();
  });

  test("TWAP swap can't use external routes: warns and switches back to market", async ({ mount, page }) => {
    await mockKyberSuccess(page);
    await mount(<TradeBoxStory connected withExternalSwapHandler marketScenario="drainedEthPool" />);

    await openSwap(page);
    // In swap mode TWAP is a direct trade-mode tab (no "More" dropdown).
    await page.locator(getDataQALocator("trade-mode")).getByRole("button", { name: "TWAP", exact: true }).click();
    await page.locator(getDataQALocator("pay-input")).fill("1000");

    await expect(page.getByText("TWAP swaps use GMX pool liquidity only", { exact: false })).toBeVisible({
      timeout: 15_000,
    });

    const submitButton = page.locator(getDataQALocator("confirm-trade-button"));
    await expect(submitButton).toHaveText("Insufficient GMX pool liquidity");
    await submitButton.hover({ force: true });
    await expect(page.getByRole("button", { name: "Switch to a market order" })).toBeVisible();

    await page.getByText("Switch to market order", { exact: true }).click();

    await expect(page.getByText("TWAP swaps use GMX pool liquidity only")).not.toBeVisible();
    await expect(page.locator(getDataQALocator("swap-receive-input"))).toHaveValue("0.5", { timeout: 15_000 });
  });

  test("keeps a healthy swap on GMX pools when the external quote is worse", async ({ mount, page }) => {
    // 1000 USDC -> 0.4 ETH ($800): clearly worse than the internal route.
    await mockKyberSuccess(page, { amountOut: "400000000000000000", amountOutUsd: "800" });
    await mount(<TradeBoxStory withExternalSwapHandler />);

    await openSwap(page);
    await page.locator(getDataQALocator("pay-input")).fill("1000");

    const receiveInput = page.locator(getDataQALocator("swap-receive-input"));
    await expect(receiveInput).not.toHaveValue("");

    await openExecutionDetails(page);
    await expect(page.getByText("GMX pools", { exact: true })).toBeVisible();
    await page.waitForTimeout(800); // give the (losing) external quote a chance to arrive
    await expect(page.getByText("KyberSwap (external)")).not.toBeVisible();
    await expect(
      page.getByText("GMX pools can't fill this swap, and no external route is available", { exact: false })
    ).not.toBeVisible();
  });

  test("limit swap is not blocked by pool liquidity and stays on GMX pools", async ({ mount, page }) => {
    await mockKyberSuccess(page);
    await mount(<TradeBoxStory connected withExternalSwapHandler marketScenario="expensivePartialEthPool" />);

    await openSwap(page);
    await page.locator(getDataQALocator("trade-mode")).getByRole("button", { name: "Limit", exact: true }).click();
    await page.locator(getDataQALocator("pay-input")).fill("1000");

    const submitButton = page.locator(getDataQALocator("confirm-trade-button"));
    await expect(submitButton).not.toHaveText("Insufficient GMX pool liquidity");

    await openExecutionDetails(page);
    await expect(page.getByText("Swap route")).toBeVisible();
    await expect(page.getByText("GMX pools", { exact: true })).toBeVisible();
  });

  test("shows a loading state while the external quote is in flight, then unblocks", async ({ mount, page }) => {
    await mockKyberSuccess(page, { delayMs: 1500 });
    await mount(<TradeBoxStory connected withExternalSwapHandler marketScenario="drainedEthPool" />);

    await openSwap(page);
    await page.locator(getDataQALocator("pay-input")).fill("1000");

    const submitButton = page.locator(getDataQALocator("confirm-trade-button"));
    await expect(submitButton).toHaveText("Loading swap path…", { timeout: 10_000 });

    await expect(page.locator(getDataQALocator("swap-receive-input"))).toHaveValue("0.5", { timeout: 15_000 });
    await expect(submitButton).not.toHaveText("Loading swap path…");
    await expect(submitButton).toBeEnabled();
  });

  test("an optional external quote loads in the background without blocking the button", async ({ mount, page }) => {
    await mockKyberSuccess(page, { delayMs: 1500 });
    await mount(<TradeBoxStory connected withExternalSwapHandler marketScenario="expensiveInternalSwap" />);

    await openSwap(page);
    await page.locator(getDataQALocator("pay-input")).fill("1000");

    const submitButton = page.locator(getDataQALocator("confirm-trade-button"));
    await expect(submitButton).toBeEnabled({ timeout: 10_000 });
    await expect(submitButton).not.toHaveText("Loading swap path…");

    await openExecutionDetails(page);
    await expect(page.getByText("KyberSwap (external)")).toBeVisible({ timeout: 15_000 });
    await expect(submitButton).toBeEnabled();
  });

  test("the fallback latch does NOT suppress a required external route", async ({ mount, page }) => {
    await mockKyberSuccess(page);
    await mount(<TradeBoxStory withExternalSwapHandler withExternalSwapLatchControl marketScenario="drainedEthPool" />);

    await openSwap(page);
    await page.locator(getDataQALocator("pay-input")).fill("1000");

    const receiveInput = page.locator(getDataQALocator("swap-receive-input"));
    await expect(receiveInput).toHaveValue("0.5", { timeout: 15_000 });

    await armLatch(page);
    await page.waitForTimeout(800); // give the latch a chance to (wrongly) suppress the route

    await expect(receiveInput).toHaveValue("0.5");
    await openExecutionDetails(page);
    await expect(page.getByText("KyberSwap (external)")).toBeVisible();
  });

  test("the fallback latch suppresses an optional external route and resets on a pair change", async ({
    mount,
    page,
  }) => {
    await mockKyberSuccess(page);
    await mount(
      <TradeBoxStory withExternalSwapHandler withExternalSwapLatchControl marketScenario="expensiveInternalSwap" />
    );

    await openSwap(page);
    await page.locator(getDataQALocator("pay-input")).fill("1000");

    await openExecutionDetails(page);
    await expect(page.getByText("KyberSwap (external)")).toBeVisible({ timeout: 15_000 });

    await armLatch(page);
    await expect(page.getByText("GMX pools", { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("KyberSwap (external)")).not.toBeVisible();

    // Flipping the pair (and back) is a context change that resets the latch.
    await page.locator(getDataQALocator("swap-ball")).click();
    await page.locator(getDataQALocator("swap-ball")).click();
    await page.locator(getDataQALocator("pay-input")).fill("1000");

    await expect(page.getByText("KyberSwap (external)")).toBeVisible({ timeout: 15_000 });
  });

  test("a latched optional route raises the paused banner, and its Retry brings the external route back", async ({
    mount,
    page,
  }) => {
    await mockKyberSuccess(page);
    await mount(
      <TradeBoxStory withExternalSwapHandler withExternalSwapLatchControl marketScenario="expensiveInternalSwap" />
    );

    await openSwap(page);
    await page.locator(getDataQALocator("pay-input")).fill("1000");

    await openExecutionDetails(page);
    await expect(page.getByText("KyberSwap (external)")).toBeVisible({ timeout: 15_000 });

    await armLatch(page);
    await expect(page.getByText("Retry to check for a better rate", { exact: false })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText("GMX pools", { exact: true })).toBeVisible();

    await page.getByText("Retry external route").click();

    await expect(page.getByText("Retry to check for a better rate")).not.toBeVisible();
    await expect(page.getByText("KyberSwap (external)")).toBeVisible({ timeout: 15_000 });
  });

  test("after dismissing the paused banner the Swap route row still explains and retries the pause", async ({
    mount,
    page,
  }) => {
    await mockKyberSuccess(page);
    await mount(
      <TradeBoxStory withExternalSwapHandler withExternalSwapLatchControl marketScenario="expensiveInternalSwap" />
    );

    await openSwap(page);
    await page.locator(getDataQALocator("pay-input")).fill("1000");

    await openExecutionDetails(page);
    await expect(page.getByText("KyberSwap (external)")).toBeVisible({ timeout: 15_000 });

    await armLatch(page);
    await expect(page.getByText("Retry to check for a better rate", { exact: false })).toBeVisible({
      timeout: 15_000,
    });

    // The close button is icon-only (no accessible name).
    await page
      .locator("div.border-l-2", { hasText: "Retry to check for a better rate" })
      .locator("button")
      .filter({ hasText: /^$/ })
      .click();
    await expect(page.getByText("Retry to check for a better rate")).not.toBeVisible();

    const routeValue = page.getByText("GMX pools", { exact: true });
    await expect(routeValue).toBeVisible();
    await routeValue.hover();
    await expect(
      page.getByText("External routing is temporarily paused after a failed attempt", { exact: false })
    ).toBeVisible();
    await page.getByText("Retry external route").click();

    await expect(page.getByText("KyberSwap (external)")).toBeVisible({ timeout: 15_000 });
  });

  test("the drained pool rescue keeps working while the latch is armed (required route)", async ({ mount, page }) => {
    await mockKyberSuccess(page);
    await mount(
      <TradeBoxStory
        connected
        withExternalSwapHandler
        withExternalSwapLatchControl
        marketScenario="expensivePartialEthPool"
      />
    );

    await openSwap(page);
    await page.locator(getDataQALocator("pay-input")).fill("1000");

    // The 0.2 ETH pool can't fill $1000, so the route is required and the external quote rescues the trade.
    const receiveInput = page.locator(getDataQALocator("swap-receive-input"));
    await expect(receiveInput).toHaveValue("0.5", { timeout: 15_000 });

    const submitButton = page.locator(getDataQALocator("confirm-trade-button"));
    await expect(submitButton).toBeEnabled({ timeout: 15_000 });

    await armLatch(page);
    await page.waitForTimeout(800);

    await expect(receiveInput).toHaveValue("0.5");
    await expect(submitButton).toBeEnabled();
  });

  test("no-route button tooltip links to 1inch with the pair preselected by symbols", async ({ mount, page }) => {
    await mockKyberNoRoute(page);
    await mount(<TradeBoxStory connected withExternalSwapHandler marketScenario="drainedEthPool" />);

    await openSwap(page);
    await page.locator(getDataQALocator("pay-input")).fill("1000");

    const submitButton = page.locator(getDataQALocator("confirm-trade-button"));
    await expect(submitButton).toHaveText("Insufficient GMX pool liquidity", { timeout: 15_000 });

    await submitButton.hover({ force: true });
    // getByText would also match the banner's "Swap on an external aggregator" button — target the tooltip's anchor.
    const aggregatorLink = page.getByRole("link", { name: "swapping on an external aggregator" });
    await expect(aggregatorLink).toBeVisible();
    // The receive side is native ETH, resolved to the "ETH" ticker.
    await expect(aggregatorLink).toHaveAttribute("href", "https://1inch.com/swap?src=42161:USDC&dst=42161:ETH");
  });

  test.describe("Position increase with a collateral swap", () => {
    test("a required external route rescues the increase", async ({ mount, page }) => {
      await mockKyberSuccess(page, { summary: WETH_TO_USDC_SUMMARY });
      await mount(
        <TradeBoxStory connected withExternalSwapHandler seedIncreaseCollateralSwap marketScenario="drainedUsdcPool" />
      );

      await page.locator(getDataQALocator("margin-input")).fill("1");

      const submitButton = page.locator(getDataQALocator("confirm-trade-button"));
      await expect(submitButton).toBeEnabled({ timeout: 15_000 });
      await expect(submitButton).not.toHaveText("Insufficient liquidity to swap collateral");
    });

    test("with no external route either, the increase blocks and raises the no-route banner", async ({
      mount,
      page,
    }) => {
      await mockKyberNoRoute(page);
      await mount(
        <TradeBoxStory connected withExternalSwapHandler seedIncreaseCollateralSwap marketScenario="drainedUsdcPool" />
      );

      await page.locator(getDataQALocator("margin-input")).fill("1");

      await expect(
        page.getByText("GMX pools can't fill this swap, and no external route is available", { exact: false })
      ).toBeVisible({ timeout: 15_000 });

      const submitButton = page.locator(getDataQALocator("confirm-trade-button"));
      await expect(submitButton).toBeDisabled();
    });
  });

  // Express is available (feature flags + sponsored calls mocked on), the default gas payment token
  // on Arbitrum is USDC, and the swap receives USDC — the gas-conflict scenarios out of the box.
  test.describe("Gas conflict (express)", () => {
    const WETH_TO_USDC_PAIR = { from: WETH_ADDRESS, to: USDC_ADDRESS };

    test("silently auto-switches the conflicting gas token and keeps the entered amount", async ({ mount, page }) => {
      await mockKyberSuccess(page, { summary: WETH_TO_USDC_SUMMARY });
      await mount(
        <TradeBoxStory
          connected
          withExternalSwapHandler
          expressOn
          hugeGasTokenBalances
          marketScenario="drainedUsdcPool"
          seedSwapPair={WETH_TO_USDC_PAIR}
        />
      );

      const payInput = page.locator(getDataQALocator("pay-input"));
      await payInput.fill("1");

      await expect(page.getByText("Gas token switched to ETH to enable external swap routing")).toBeVisible({
        timeout: 15_000,
      });

      // The regression this flow was built around: the switch must NOT clear the pay input.
      await expect(payInput).toHaveValue("1");
      await expect(page.locator(getDataQALocator("swap-receive-input"))).toHaveValue("2000", { timeout: 15_000 });
    });

    test("re-picking the conflicting gas token shows the red banner instead of fighting the user", async ({
      mount,
      page,
    }) => {
      await mockKyberSuccess(page, { summary: WETH_TO_USDC_SUMMARY });
      await mount(
        <TradeBoxStory
          connected
          withExternalSwapHandler
          withGasTokenControl
          expressOn
          hugeGasTokenBalances
          marketScenario="drainedUsdcPool"
          seedSwapPair={WETH_TO_USDC_PAIR}
        />
      );

      const receiveInput = page.locator(getDataQALocator("swap-receive-input"));
      await page.locator(getDataQALocator("pay-input")).fill("1");

      // First the silent auto-switch resolves the conflict (spends its one attempt for this pair)...
      await expect(page.getByText("Gas token switched to ETH to enable external swap routing")).toBeVisible({
        timeout: 15_000,
      });
      await expect(receiveInput).toHaveValue("2000", { timeout: 15_000 });

      await page.locator(getDataQALocator("test-set-conflicting-gas-token")).click();

      await expect(page.getByText("This swap requires external routing. Pay gas in ETH to enable it.")).toBeVisible({
        timeout: 15_000,
      });

      const submitButton = page.locator(getDataQALocator("confirm-trade-button"));
      await expect(submitButton).toHaveText("Insufficient GMX pool liquidity");
      await submitButton.hover({ force: true });
      await expect(
        page.getByText("gas payment token matches the token you're swapping to", { exact: false })
      ).toBeVisible();

      await page.getByText("Use ETH for gas").click();

      await expect(
        page.getByText("This swap requires external routing. Pay gas in ETH to enable it.")
      ).not.toBeVisible();
      await expect(receiveInput).toHaveValue("2000", { timeout: 15_000 });
    });

    test("with no viable gas-token candidate offers the Classic Trading escape", async ({ mount, page }) => {
      await mockKyberSuccess(page, { summary: WETH_TO_USDC_SUMMARY });
      await mount(
        <TradeBoxStory
          connected
          withExternalSwapHandler
          expressOn
          zeroWethBalance
          marketScenario="drainedUsdcPool"
          seedSwapPair={WETH_TO_USDC_PAIR}
        />
      );

      await page.locator(getDataQALocator("pay-input")).fill("1");

      await expect(page.getByText("no other gas token has sufficient balance", { exact: false })).toBeVisible({
        timeout: 15_000,
      });

      await page.getByText("Switch to Classic Trading").click();

      // Classic transactions don't pay gas through the relay, so the conflict is gone and the quote lands.
      await expect(page.locator(getDataQALocator("swap-receive-input"))).toHaveValue("2000", { timeout: 15_000 });
    });

    test("optional route blocked by the gas conflict shows the better-rate hint", async ({ mount, page }) => {
      await mockKyberSuccess(page, { summary: WETH_TO_USDC_SUMMARY });
      await mount(
        <TradeBoxStory
          connected
          withExternalSwapHandler
          expressOn
          hugeGasTokenBalances
          marketScenario="expensiveInternalSwap"
          seedSwapPair={WETH_TO_USDC_PAIR}
        />
      );

      await page.locator(getDataQALocator("pay-input")).fill("1");

      await expect(page.getByText("Paying gas in ETH may give a better rate on this swap")).toBeVisible({
        timeout: 15_000,
      });

      await page.getByText("Use ETH for gas").click();

      await openExecutionDetails(page);
      await expect(page.getByText("KyberSwap (external)")).toBeVisible({ timeout: 15_000 });
    });

    test("One-Click Trading takes priority over the gas conflict and explains itself", async ({ mount, page }) => {
      await mockKyberSuccess(page, { summary: WETH_TO_USDC_SUMMARY });
      await mount(
        <TradeBoxStory
          connected
          withExternalSwapHandler
          expressOn
          withOneClickSubaccount
          hugeGasTokenBalances
          marketScenario="drainedUsdcPool"
          seedSwapPair={WETH_TO_USDC_PAIR}
        />
      );

      await page.locator(getDataQALocator("pay-input")).fill("1");

      await expect(
        page.getByText("This swap requires external routing, which isn't available with One-Click Trading", {
          exact: false,
        })
      ).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText("Disable One-Click Trading")).toBeVisible();

      const submitButton = page.locator(getDataQALocator("confirm-trade-button"));
      await expect(submitButton).toHaveText("Insufficient GMX pool liquidity");
      await submitButton.hover({ force: true });
      await expect(page.getByText("Disable One-Click Trading to proceed", { exact: false })).toBeVisible();
    });
  });

  test("with the External swaps setting off the aggregator is never asked", async ({ mount, page }) => {
    const kyber = await mockKyberSuccess(page);
    await mount(
      <TradeBoxStory connected withExternalSwapHandler externalSwapsSettingOff marketScenario="drainedEthPool" />
    );

    await openSwap(page);
    await page.locator(getDataQALocator("pay-input")).fill("1000");

    const submitButton = page.locator(getDataQALocator("confirm-trade-button"));
    await expect(submitButton).toHaveText("Insufficient GMX pool liquidity", { timeout: 15_000 });
    await expect(
      page.getByText("GMX pools can't fill this swap, and no external route is available", { exact: false })
    ).not.toBeVisible();

    await submitButton.hover({ force: true });
    await expect(
      page.getByText("GMX pools don't have enough liquidity for this swap size", { exact: false })
    ).toBeVisible();

    await page.waitForTimeout(700); // past the quote debounce
    expect(kyber.routes).toBe(0);
  });

  test.describe("Disconnected wallet", () => {
    test("shows the pool liquidity error next to Connect wallet", async ({ mount, page }) => {
      await mount(<TradeBoxStory withExternalSwapHandler externalSwapsSettingOff marketScenario="drainedEthPool" />);

      await openSwap(page);
      await page.locator(getDataQALocator("pay-input")).fill("1000");

      await expect(
        page.getByText("GMX pools don't have enough liquidity for this swap size", { exact: false })
      ).toBeVisible({ timeout: 15_000 });

      const submitButton = page.locator(getDataQALocator("confirm-trade-button"));
      await expect(submitButton).toHaveText("Connect wallet");
      await expect(submitButton).toBeEnabled();
    });

    test("no liquidity banner when GMX pools can fill the swap", async ({ mount, page }) => {
      await mount(<TradeBoxStory withExternalSwapHandler externalSwapsSettingOff />);

      await openSwap(page);
      await page.locator(getDataQALocator("pay-input")).fill("1000");

      await expect(page.locator(getDataQALocator("swap-receive-input"))).not.toHaveValue("");
      await expect(page.locator(getDataQALocator("confirm-trade-button"))).toHaveText("Connect wallet");
      await page.waitForTimeout(700); // past the quote debounce
      await expect(
        page.getByText("GMX pools don't have enough liquidity for this swap size", { exact: false })
      ).not.toBeVisible();
    });

    test("keeps only the no-route card when the aggregator has no route either", async ({ mount, page }) => {
      await mockKyberNoRoute(page);
      await mount(<TradeBoxStory withExternalSwapHandler marketScenario="drainedEthPool" />);

      await openSwap(page);
      await page.locator(getDataQALocator("pay-input")).fill("1000");

      await expect(
        page.getByText("GMX pools can't fill this swap, and no external route is available", { exact: false })
      ).toBeVisible({ timeout: 15_000 });
      await expect(
        page.getByText("GMX pools can't fill this swap size, and no external route is available", { exact: false })
      ).not.toBeVisible();
      await expect(page.locator(getDataQALocator("confirm-trade-button"))).toHaveText("Connect wallet");
    });
  });
});

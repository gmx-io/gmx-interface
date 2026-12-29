import { act, cleanup, render } from "@testing-library/react";
import keyBy from "lodash/keyBy";
import { useMemo, useState } from "react";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { SyntheticsState } from "context/SyntheticsStateContext/SyntheticsStateContextProvider";
import { StateCtx } from "context/SyntheticsStateContext/utils";
import { Mode, Operation } from "domain/synthetics/markets/types";
import type { TransitRouteProgress } from "domain/synthetics/paxosTransit/transitRouteProgress";
import { emptySyntheticsEventsState } from "domain/testUtils/emptySyntheticsEventsState";
import { createMockMarketInfo } from "domain/testUtils/mockMarketInfo";
import { createMockSyntheticsState } from "domain/testUtils/mockSyntheticsState";
import { ETH_TOKEN, USDC_ADDRESS, USDC_TOKEN } from "domain/testUtils/mockTokens";
import { expandDecimals } from "lib/numbers";
import { ARBITRUM } from "sdk/configs/chains";
import { getTokenBySymbol } from "sdk/configs/tokens";
import type { ERC20Address, TokenData } from "sdk/utils/tokens/types";

import { usePaxosTransitState } from "../usePaxosTransitState";
import { useUpdateInputAmounts } from "../useUpdateInputAmounts";

const mocks = vi.hoisted(() => ({ account: "0x1111111111111111111111111111111111111111", sdk: {}, events: {} }));

vi.mock("context/GmxSdkContext/GmxSdkContext", () => ({ useGmxSdk: () => mocks.sdk }));
vi.mock("context/SyntheticsEvents", () => ({ useSyntheticsEvents: () => mocks.events }));
vi.mock("lib/wallets/useWallet", () => ({ default: () => ({ account: mocks.account }) }));
vi.mock("lib/wallets/useAccountType", () => ({ AccountType: {}, useAccountType: () => ({}) }));
vi.mock("domain/synthetics/paxosTransit/useTransitApprovalProposal", () => ({
  useTransitApprovalProposal: () => ({}),
}));

const POOL_ADDRESS = "0xe57B97F2f83F39E74Ec83f3e039FD370884784fF";
const SWAP_POOL_ADDRESS = "0x408E8e83d4b8Ac4BDefFDF896B49268A5FE5Ef44";
const USDG_ADDRESS = getTokenBySymbol(ARBITRUM, "USDG").address;

const SWR_CONFIG = { provider: () => new Map() };

const usd = (cents: bigint) => expandDecimals(cents, 28);
const usdc: TokenData = { ...USDC_TOKEN, prices: { minPrice: usd(99n), maxPrice: usd(99n) } };
const usdg: TokenData = {
  ...usdc,
  address: USDG_ADDRESS,
  symbol: "USDG",
  prices: { minPrice: usd(100n), maxPrice: usd(100n) },
};
const GM_TOKEN = {
  ...USDC_TOKEN,
  address: POOL_ADDRESS,
  symbol: "GM",
  decimals: 18,
  prices: { minPrice: usd(200n), maxPrice: usd(200n) },
};

const usdgPool = createMockMarketInfo(ETH_TOKEN, {
  marketTokenAddress: POOL_ADDRESS,
  longTokenAddress: USDG_ADDRESS,
  shortTokenAddress: USDG_ADDRESS,
  longToken: usdg,
  shortToken: usdg,
  longPoolAmount: expandDecimals(5_000_000, 6),
  shortPoolAmount: expandDecimals(5_000_000, 6),
  isSameCollaterals: true,
});
// 0.05% to swap USDG to USDC, more than Paxos takes
const swapPool = createMockMarketInfo(ETH_TOKEN, {
  marketTokenAddress: SWAP_POOL_ADDRESS,
  isSpotOnly: true,
  longTokenAddress: USDC_ADDRESS,
  shortTokenAddress: USDG_ADDRESS,
  longToken: usdc,
  shortToken: usdg,
  longPoolAmount: expandDecimals(2_000_000, 6),
  shortPoolAmount: expandDecimals(2_000_000, 6),
  maxLongPoolAmount: expandDecimals(20_000_000, 6),
  swapFeeFactorForBalanceWasImproved: expandDecimals(5, 26),
  swapFeeFactorForBalanceWasNotImproved: expandDecimals(5, 26),
  swapImpactFactorPositive: 0n,
  swapImpactFactorNegative: 0n,
});

const MIN_ORDER_SIZE = 181_000_000n;
// 0.85 USDG plus 0.03%
const getPaxosFee = (offerAmount: bigint) => 850_000n + (offerAmount * 3n) / 10_000n;
const getPaxosPayout = (offerAmount: bigint) => offerAmount - getPaxosFee(offerAmount);

const FORM_KEYS = [
  "firstTokenAddress",
  "firstTokenInputValue",
  "secondTokenInputValue",
  "marketOrGlvTokenInputValue",
  "focusedInput",
  "isTransitRoute",
  "transitAmountOut",
  "transitFeeAmount",
  "conversionRoutePreference",
];

let form: NonNullable<SyntheticsState["poolsDetails"]>;
let transit: ReturnType<typeof usePaxosTransitState>;

function Hooks() {
  transit = usePaxosTransitState({
    isWhitelistIgnored: false,
    thresholdUsdOverride: undefined,
    isMocked: false,
    shouldDisableValidation: false,
  });
  useUpdateInputAmounts();
  return null;
}

function SaleForm({ isSwapEnabled, firstTokenAddress }: { isSwapEnabled: boolean; firstTokenAddress: string }) {
  const [values, setValues] = useState<Record<string, unknown>>({
    glvOrMarketAddress: POOL_ADDRESS,
    operation: Operation.Withdrawal,
    mode: Mode.Single,
    paySource: "settlementChain",
    withdrawalMarketTokensData: { [POOL_ADDRESS]: GM_TOKEN },
    firstTokenAddress,
    firstTokenInputValue: "",
    secondTokenInputValue: "",
    marketOrGlvTokenInputValue: "",
    focusedInput: "market",
    isTransitRoute: false,
    conversionRoutePreference: "auto",
  });
  const setters = useMemo(
    () =>
      Object.fromEntries(
        FORM_KEYS.map((key) => [
          `set${key[0].toUpperCase()}${key.slice(1)}`,
          (value: unknown) => setValues((prev) => (Object.is(prev[key], value) ? prev : { ...prev, [key]: value })),
        ])
      ),
    []
  );

  const state = useMemo(
    () => ({
      ...createMockSyntheticsState({
        marketsInfoData: keyBy([usdgPool, swapPool], "marketTokenAddress"),
        tokensData: { [USDC_ADDRESS]: usdc, [USDG_ADDRESS]: usdg },
        account: mocks.account,
        poolsDetails: { ...values, ...setters },
      }),
      features: { withdrawalSwapEnabled: isSwapEnabled, glvWithdrawalSwapEnabled: isSwapEnabled },
    }),
    [values, setters, isSwapEnabled]
  ) as unknown as SyntheticsState;
  form = state.poolsDetails!;

  return (
    <StateCtx.Provider value={state}>
      <Hooks />
    </StateCtx.Provider>
  );
}

async function wait(ms: number) {
  for (let left = ms; left > 0; left -= 100) {
    await act(() => vi.advanceTimersByTimeAsync(100));
  }
}

async function openForm(p: { isSwapEnabled: boolean; firstTokenAddress?: string }) {
  render(
    <SWRConfig value={SWR_CONFIG}>
      <SaleForm isSwapEnabled={p.isSwapEnabled} firstTokenAddress={p.firstTokenAddress ?? USDC_ADDRESS} />
    </SWRConfig>
  );
  await wait(100);
}

const typeReceive = (value: string) =>
  act(() => {
    form.setFocusedInput("first");
    form.setFirstTokenInputValue(value);
  });

const typePay = (value: string) =>
  act(() => {
    form.setFocusedInput("market");
    form.setMarketOrGlvTokenInputValue(value);
  });

beforeEach(() => {
  vi.useFakeTimers();
  mocks.events = emptySyntheticsEventsState;
  mocks.sdk = {
    fetchTransitRoutes: async () => [
      {
        sourceChainId: ARBITRUM,
        destinationChainId: ARBITRUM,
        offerAsset: USDG_ADDRESS,
        wantAsset: USDC_ADDRESS,
        minOrderSize: MIN_ORDER_SIZE,
      },
    ],
    fetchTransitFeeTier: async () => ({ feeTier: "standardFee", zeroFeeCapacity: 0n, isZeroFeeAvailable: true }),
    fetchTransitPrice: async ({ offerAmount }: { offerAmount: bigint }) => ({
      amountOut: getPaxosPayout(offerAmount),
      totalFees: getPaxosFee(offerAmount),
    }),
    fetchTransitOrders: async () => ({ orders: [] }),
  };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it.each([
  { isSwapEnabled: false, typed: "1000" },
  { isSwapEnabled: true, typed: "300000" },
])("sells enough USDG for a typed $typed USDC, pool swap enabled: $isSwapEnabled", async (testCase) => {
  await openForm(testCase);

  for (let length = 1; length <= testCase.typed.length; length++) {
    typeReceive(testCase.typed.slice(0, length));
    await wait(700);

    expect(transit.isTransitInProgress).toBe(false);
  }

  await wait(3_000);

  expect(form.firstTokenInputValue).toBe(testCase.typed);
  expect(transit.isPoolRouteOff).toBe(!testCase.isSwapEnabled);
  expect(transit.isTransitRoute).toBe(true);
  expect(transit.submitState).toBeUndefined();
  expect(getPaxosPayout(transit.usdgStepAmount!)).toBe(BigInt(testCase.typed) * 1_000_000n);
});

it("adds the Paxos fee to an amount typed for USDG once USDC is picked", async () => {
  await openForm({ isSwapEnabled: false, firstTokenAddress: USDG_ADDRESS });
  typeReceive("1000");
  await wait(700);

  act(() => form.setFirstTokenAddress(USDC_ADDRESS as ERC20Address));
  await wait(3_000);

  expect(form.firstTokenInputValue).toBe("1000");
  expect(getPaxosPayout(transit.usdgStepAmount!)).toBe(1_000_000_000n);
});

it("does not add the fee of the previous amount to a new one", async () => {
  await openForm({ isSwapEnabled: false });
  typeReceive("300000");
  await wait(3_000);

  typeReceive("1000");

  expect(transit.usdgStepAmount).toBe(1_000_000_000n);
  expect(transit.submitState?.disabled).toBe(true);

  await wait(3_000);
  expect(transit.submitState).toBeUndefined();
});

it("checks the Paxos minimum against the current amount", async () => {
  await openForm({ isSwapEnabled: false });
  typePay("1000");
  await wait(3_000);
  expect(transit.submitState).toBeUndefined();

  typePay("10");
  expect(transit.submitState?.text).toContain("181");
  expect(transit.submitState?.disabled).toBe(true);
});

it("keeps the amount fixed once the sale is sent", async () => {
  const transitRouteProgress: TransitRouteProgress = {
    id: 1,
    chainId: ARBITRUM,
    account: mocks.account,
    direction: "usdgToUsdc",
    glvOrMarketAddress: POOL_ADDRESS,
    withdrawalTxnHash: "0x1",
    withdrawalExecutedTxnHash: undefined,
    withdrawalEstimatedUsdgAmount: 1_000_000_000n,
    conversion: undefined,
    depositTxnHash: undefined,
    isContinueRequested: false,
    isDismissed: false,
  };
  mocks.events = { ...emptySyntheticsEventsState, transitRouteProgress };
  await openForm({ isSwapEnabled: false });

  expect(transit.isTransitInProgress).toBe(true);
});

import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import type { PoolLiquidityFormState } from "domain/gmsol/pools/poolLiquidityForm";
import { Mode, Operation } from "domain/synthetics/markets/types";
import type { TokenData } from "domain/synthetics/tokens";

import { PoolLiquidityForm } from "../PoolLiquidityForm";

vi.mock("context/ConnectModalContext/ConnectModalContext", () => ({
  useConnectModal: () => ({ openConnectModal: vi.fn() }),
}));
vi.mock("components/Modal/Modal", () => ({
  default: ({ children, isVisible }: { children: ReactNode; isVisible: boolean }) =>
    isVisible ? <div data-testid="review">{children}</div> : null,
}));
vi.mock("components/DropdownSelector/DropdownSelector", () => ({ DropdownSelector: () => null }));
vi.mock("components/Button/Button", () => ({
  default: ({ children, onClick, disabled }: { children: ReactNode; onClick?: () => void; disabled?: boolean }) => (
    <button onClick={onClick} disabled={disabled}>
      {children}
    </button>
  ),
}));

afterEach(cleanup);

function renderAmounts(minimum: bigint | undefined, overrides?: Partial<PoolLiquidityFormState>) {
  i18n.load("en", {});
  i18n.activate("en");
  const token = {
    address: "sol",
    symbol: "SOL",
    decimals: 9,
    prices: { minPrice: 10n ** 30n, maxPrice: 10n ** 30n },
  } as TokenData;
  const noop = vi.fn();
  const onReview = vi.fn();
  const onConfirm = vi.fn();
  // Each render intentionally receives a fresh form fixture.
  // eslint-disable-next-line react-perf/jsx-no-new-object-as-prop
  const state: PoolLiquidityFormState = {
    operation: Operation.Withdrawal,
    mode: Mode.Single,
    supportsPair: true,
    isGlv: false,
    fields: [],
    receiveTokens: [token],
    poolMarkets: [],
    hasAmount: true,
    highPriceImpact: false,
    highNetworkFee: false,
    outputs: [{ token, amount: 669098n, minimum }],
    fees: [{ token, amount: 1n }],
    slippageBps: 100,
    markets: [],
    selectedMarket: "",
    connected: true,
    restoring: false,
    busy: false,
    canReview: true,
    stage: "review",
    onModeChange: noop,
    onSlippageChange: noop,
    onMarketChange: noop,
    onReceiveNativeSolChange: noop,
    onReview,
    onConfirm,
    onCloseReview: noop,
    ...overrides,
  };
  render(
    <I18nProvider i18n={i18n}>
      <PoolLiquidityForm state={state} />
    </I18nProvider>
  );
  return { onReview, onConfirm };
}

it("preserves exact small output, minimum and fee amounts in the form and confirmation", () => {
  renderAmounts(662407n);
  expect(screen.getByDisplayValue("0.000669098").getAttribute("readonly")).not.toBeNull();
  const confirmation = within(screen.getByTestId("review"));
  expect(confirmation.getByText("0.000669098")).toBeTruthy();
  expect(confirmation.getByText("0.000662407")).toBeTruthy();
  expect(confirmation.getByText("0.000000001")).toBeTruthy();
  expect(screen.queryByText("0.000700")).toBeNull();
});

it("keeps an unavailable minimum unknown instead of displaying zero", () => {
  renderAmounts(undefined);
  expect(within(screen.getByTestId("review")).getByText("...")).toBeTruthy();
});

it.each([
  { operation: Operation.Deposit, supportsPair: false },
  { operation: Operation.Withdrawal, supportsPair: true },
  { operation: Operation.Shift, supportsPair: true },
])("shows only Single when Pair is unavailable for $operation", ({ operation, supportsPair }) => {
  renderAmounts(undefined, { operation, supportsPair, stage: "idle" });
  expect(screen.getByRole("button", { name: "Single" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Pair" })).toBeNull();
});

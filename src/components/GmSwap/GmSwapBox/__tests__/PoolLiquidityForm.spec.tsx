import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import type { PoolLiquidityFormState } from "domain/synthetics/markets/poolLiquidityForm";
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

function renderAmounts(minimum: bigint | undefined) {
  i18n.load("en", {});
  i18n.activate("en");
  const token = { address: "sol", symbol: "SOL", decimals: 9 } as TokenData;
  const noop = vi.fn();
  const onReview = vi.fn();
  const onConfirm = vi.fn();
  // Each render intentionally receives a fresh form fixture.
  // eslint-disable-next-line react-perf/jsx-no-new-object-as-prop
  const state: PoolLiquidityFormState = {
    operation: Operation.Withdrawal,
    mode: Mode.Single,
    isGlv: false,
    fields: [],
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
  };
  render(
    <I18nProvider i18n={i18n}>
      <PoolLiquidityForm state={state} />
    </I18nProvider>
  );
  return { onReview, onConfirm };
}

it("requires the confirmation button separately from the form button TRD-116", () => {
  const { onReview, onConfirm } = renderAmounts(662407n);
  const [formButton, confirmButton] = screen.getAllByRole("button", { name: "Sell GM" });
  fireEvent.click(formButton);
  expect(onReview).toHaveBeenCalledTimes(1);
  expect(onConfirm).not.toHaveBeenCalled();
  fireEvent.click(confirmButton);
  expect(onConfirm).toHaveBeenCalledTimes(1);
});

it("preserves exact small output, minimum and fee amounts in the form and confirmation", () => {
  renderAmounts(662407n);
  expect(screen.getAllByText("0.000669098")).toHaveLength(2);
  expect(screen.getAllByText("0.000662407")).toHaveLength(2);
  expect(screen.getAllByText("0.000000001")).toHaveLength(2);
  expect(screen.queryByText("0.000700")).toBeNull();
});

it("keeps an unavailable minimum unknown instead of displaying zero", () => {
  renderAmounts(undefined);
  expect(screen.getAllByText("...")).toHaveLength(2);
});

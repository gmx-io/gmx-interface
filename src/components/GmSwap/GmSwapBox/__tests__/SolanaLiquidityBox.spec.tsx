import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { Operation } from "domain/synthetics/markets/types";
import { getAppUpdateAction, HIDDEN_IDLE_MS } from "lib/pwa/appUpdateDecision";
import { useIsAutoReloadBlocked } from "lib/pwa/blockAutoReload";

import { SolanaLiquidityBox } from "components/GmSwap/GmSwapBox/SolanaLiquidityBox";
const source = vi.hoisted(() => ({ pending: false }));
vi.mock("context/PoolsDetailsContext/selectors", () => ({
  selectPoolsDetailsHasPendingInput: "pending",
  selectPoolsDetailsAvailableOperations: "available",
  selectPoolsDetailsOperation: "operation",
  selectPoolsDetailsSetOperation: "setOperation",
}));
vi.mock("context/SyntheticsStateContext/selectors/shiftSelectors", () => ({ selectShiftAvailableMarkets: "shift" }));
vi.mock("context/SyntheticsStateContext/utils", () => ({
  useSelector: (key: string) =>
    ({
      pending: source.pending,
      available: [Operation.Deposit, Operation.Withdrawal],
      operation: Operation.Deposit,
      setOperation: () => undefined,
      shift: [],
    })[key],
}));
vi.mock("lib/useBreakpoints", () => ({ useBreakpoints: () => ({ isDesktop: false }) }));
vi.mock("components/GmSwap/GmSwapBox/GmSwapBoxHeader", () => ({ GmSwapBoxHeader: () => null }));
vi.mock("components/GmSwap/GmSwapBox/PoolLiquidityForm", () => ({ PoolLiquidityForm: () => null }));
vi.mock("domain/gmsol/pools/GmsolLiquidityController", () => ({ default: () => null }));
let blocked = false;
function Reader() {
  blocked = useIsAutoReloadBlocked();
  return null;
}
afterEach(cleanup);
it("protects Solana pool input from automatic reload and releases on clear/unmount TRD-116", () => {
  i18n.loadAndActivate({ locale: "en", messages: {} });
  const content = () => (
    <I18nProvider i18n={i18n}>
      <SolanaLiquidityBox />
      <Reader />
    </I18nProvider>
  );
  const view = render(content());
  expect(blocked).toBe(false);
  source.pending = true;
  view.rerender(content());
  expect(blocked).toBe(true);
  expect(
    getAppUpdateAction({
      updateBuildId: "new",
      isReloadBlocked: blocked,
      isOnline: true,
      hiddenSince: 0,
      snoozedUntil: undefined,
      hasReloaded: false,
      canPersistReload: true,
      hasInteracted: true,
      appStartedAt: 0,
      now: HIDDEN_IDLE_MS + 1,
    })
  ).toBe("offer");
  source.pending = false;
  view.rerender(content());
  expect(blocked).toBe(false);
  source.pending = true;
  view.rerender(content());
  view.rerender(<Reader />);
  expect(blocked).toBe(false);
});

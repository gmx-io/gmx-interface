import { i18n } from "@lingui/core";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import {
  selectPoolsDetailsCollateralSwapTokens,
  selectPoolsDetailsFlags,
  selectPoolsDetailsIsWithdrawalSwapBlocked,
  selectPoolsDetailsMarketOrGlvTokenAmount,
  selectPoolsDetailsPaySource,
} from "context/PoolsDetailsContext/selectors";
import { selectIsGmxAccountTradingPaused } from "context/SyntheticsStateContext/selectors/expressSelectors";
import { selectChainId } from "context/SyntheticsStateContext/selectors/globalSelectors";
import type { GmPaySource } from "domain/synthetics/markets";
import { renderHookProbe } from "domain/testUtils/renderHookProbe";

import { useGmSwapSubmitState } from "../useGmSwapSubmitState";

const state = vi.hoisted(() => ({
  paySource: "gmxAccount" as GmPaySource,
  isPaused: true,
  isDeposit: true,
  isWithdrawalSwapBlocked: false,
  collateralSwapTokens: undefined as object | undefined,
  marketOrGlvTokenAmount: undefined as bigint | undefined,
}));

vi.mock("context/SyntheticsStateContext/utils", async (original) => ({
  ...(await original<object>()),
  useSelector: (selector: unknown) => {
    if (selector === selectIsGmxAccountTradingPaused) return state.isPaused;
    if (selector === selectPoolsDetailsPaySource) return state.paySource;
    if (selector === selectPoolsDetailsFlags) return { isDeposit: state.isDeposit, isPair: false };
    if (selector === selectPoolsDetailsIsWithdrawalSwapBlocked) return state.isWithdrawalSwapBlocked;
    if (selector === selectPoolsDetailsCollateralSwapTokens) return state.collateralSwapTokens;
    if (selector === selectPoolsDetailsMarketOrGlvTokenAmount) return state.marketOrGlvTokenAmount;
    if (selector === selectChainId) return ARBITRUM;
    return undefined;
  },
}));
vi.mock("context/ConnectModalContext/ConnectModalContext", () => ({ useConnectModal: () => ({}) }));
vi.mock("lib/wallets/useWallet", () => ({
  default: () => ({ account: "0x0000000000000000000000000000000000000001" }),
}));
vi.mock("lib/wallets/useIsWalletInitializing", () => ({ useIsWalletInitializing: () => false }));
vi.mock("lib/useHasOutdatedUi", async (original) => ({
  ...(await original<object>()),
  useHasOutdatedUi: () => false,
}));
vi.mock("lib/chains/getMultipleWalletExtensionsChainError", () => ({
  useMultipleWalletExtensionsChainError: () => ({}),
}));
vi.mock("domain/multichain/useSourceChainNetworkFeeError", () => ({ useSourceChainNativeFeeError: () => undefined }));
vi.mock("domain/synthetics/express/useGasPaymentTokenUnavailableToast", () => ({
  useGasPaymentTokenUnavailableToast: () => undefined,
}));
vi.mock("domain/synthetics/express/useSwitchGasPaymentTokenIfRequired", () => ({
  useSwitchGasPaymentTokenIfRequired: () => undefined,
}));
vi.mock("../lpTxn/useLpTransactions", () => ({
  useLpTransactions: () => ({ isSubmitting: false, onSubmit: vi.fn(), isLoading: false, error: undefined }),
}));
vi.mock("../useTokensToApprove", () => ({
  useTokensToApprove: () => ({
    approve: vi.fn(),
    isAllowanceLoaded: true,
    isAllowanceLoading: false,
    tokensToApproveSymbols: [],
    isApproving: false,
    approvalBatch: undefined,
  }),
}));

function renderSubmitState() {
  return renderHookProbe(useGmSwapSubmitState, {
    allowGmDepositForTesting: false,
    technicalFees: undefined,
    technicalFeesError: undefined,
    logicalFees: undefined,
    glvAndMarketsInfoData: {},
    onSent: vi.fn(),
  }).result.current;
}

beforeAll(() => {
  i18n.load("en", {});
  i18n.activate("en");
});
afterEach(cleanup);

describe("useGmSwapSubmitState while GMX Account trading is paused TRD-256", () => {
  it.each(["gmxAccount", "sourceChain"] as const)("disables buying paid from %s", (paySource) => {
    state.paySource = paySource;

    expect(renderSubmitState()).toEqual({ text: "GMX Account trading paused", disabled: true });
  });

  it("leaves buying from the Arbitrum wallet to its own checks", () => {
    state.paySource = "settlementChain";

    expect(renderSubmitState().text).not.toBe("GMX Account trading paused");
  });
});

describe("useGmSwapSubmitState for a sale whose swap is switched off", () => {
  it.each([
    { isWithdrawalSwapBlocked: true, isShown: true },
    { isWithdrawalSwapBlocked: false, isShown: false },
  ])("shows the blocked route: $isShown", ({ isWithdrawalSwapBlocked, isShown }) => {
    Object.assign(state, { paySource: "sourceChain", isPaused: false, isDeposit: false, isWithdrawalSwapBlocked });

    const { text, disabled } = renderSubmitState();

    expect(text === "Route temporarily unavailable" && disabled).toBe(isShown);
  });

  it.each([
    { marketOrGlvTokenAmount: 0n, isShown: false },
    { marketOrGlvTokenAmount: 1n, isShown: true },
  ])(
    "waits for an amount when Paxos may convert the received USDG: $isShown",
    ({ marketOrGlvTokenAmount, isShown }) => {
      Object.assign(state, {
        paySource: "settlementChain",
        isPaused: false,
        isDeposit: false,
        isWithdrawalSwapBlocked: true,
        collateralSwapTokens: {},
        marketOrGlvTokenAmount,
      });

      expect(renderSubmitState().text === "Route temporarily unavailable").toBe(isShown);
    }
  );
});

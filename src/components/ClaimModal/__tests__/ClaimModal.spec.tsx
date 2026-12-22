import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ARBITRUM, SOURCE_BASE_MAINNET } from "config/chains";
import {
  selectGmxAccountExpressFeeTokenAddress,
  selectGmxAccountGasPaymentToken,
  selectIsGmxAccountTradingPaused,
} from "context/SyntheticsStateContext/selectors/expressSelectors";
import { USDC_TOKEN } from "domain/testUtils/mockTokens";

import { ClaimModal } from "../ClaimModal";

const state = vi.hoisted(() => ({ isPaused: false }));

vi.mock("lib/chains", async (original) => ({
  ...(await original<object>()),
  useChainId: () => ({ chainId: ARBITRUM, srcChainId: SOURCE_BASE_MAINNET }),
}));
vi.mock("lib/wallets/useWallet", () => ({
  default: () => ({ account: "0x0000000000000000000000000000000000000001" }),
}));
vi.mock("lib/rpc", () => ({ useJsonRpcProvider: () => ({ provider: {} }) }));
vi.mock("lib/useHasOutdatedUi", async (original) => ({
  ...(await original<object>()),
  useHasOutdatedUi: () => false,
}));
vi.mock("context/SyntheticsStateContext/hooks/globalsHooks", () => ({
  useMarketsInfoData: () => ({}),
  useTokensData: () => ({}),
}));
vi.mock("context/SyntheticsStateContext/utils", async (original) => ({
  ...(await original<object>()),
  useSelector: (selector: unknown) => {
    if (selector === selectIsGmxAccountTradingPaused) return state.isPaused;
    if (selector === selectGmxAccountExpressFeeTokenAddress) return USDC_TOKEN.address;
    if (selector === selectGmxAccountGasPaymentToken) return USDC_TOKEN;
    return undefined;
  },
}));
vi.mock("context/GmxAccountContext/hooks", () => ({
  useGmxAccountModalOpen: () => [false, vi.fn()],
  useGmxAccountWithdrawalViewChain: () => [undefined, vi.fn()],
}));
vi.mock("components/GmxAccountModal/hooks", async (original) => ({
  ...(await original<object>()),
  useAvailableToTradeAssetSettlementChain: () => ({ gmxAccountUsd: 0n }),
}));
vi.mock("domain/multichain/arbitraryRelayParams", () => ({
  useArbitraryRelayParamsAndPayload: () => ({
    data: { gasPaymentParams: { gasPaymentToken: USDC_TOKEN, gasPaymentTokenAmount: 10_000n } },
    error: undefined,
    promise: new Promise(() => undefined),
  }),
  useArbitraryError: () => undefined,
}));
vi.mock("../useClaimableFunding", () => ({
  useClaimableFundingSelection: () => ({
    selectedEntries: [
      { marketAddress: "0x0000000000000000000000000000000000000002", tokenAddress: USDC_TOKEN.address },
    ],
    isLimitReached: false,
  }),
  useClaimableFunding: () => ({ totalClaimableFundingUsd: 0n, hasInsufficientBalance: false, allInsufficient: false }),
}));
vi.mock("components/Modal/Modal", () => ({
  default: ({ isVisible, children }: { isVisible: boolean; children: ReactNode }) =>
    isVisible ? <div>{children}</div> : null,
}));

function renderModal() {
  return render(
    <I18nProvider i18n={i18n}>
      <ClaimModal isVisible onClose={vi.fn()} setPendingTxns={vi.fn()} />
    </I18nProvider>
  );
}

describe("ClaimModal from another network", () => {
  beforeAll(() => {
    i18n.load("en", {});
    i18n.activate("en");
  });
  afterEach(() => {
    cleanup();
    state.isPaused = false;
  });

  it("disables the GMX Account claim while GMX Account trading is paused TRD-256", () => {
    state.isPaused = true;
    const view = renderModal();

    const button = view.getByRole("button", { name: "GMX Account trading paused" });
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(view.getByText(/GMX Account trading is paused/)).toBeTruthy();
  });

  it("offers the claim when the relay is available", () => {
    const view = renderModal();

    expect(view.getByRole("button", { name: "Claim" }).hasAttribute("disabled")).toBe(false);
    expect(view.queryByText(/GMX Account trading is paused/)).toBeNull();
  });
});

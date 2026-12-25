import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import type { FundingClaimBalancesData } from "domain/synthetics/markets";
import { createMockMarketInfo, SECOND_ETH_MARKET_ADDRESS } from "domain/testUtils/mockMarketInfo";
import { ETH_ADDRESS, ETH_TOKEN, USDC_ADDRESS } from "domain/testUtils/mockTokens";

import { ClaimModal } from "../ClaimModal";

const ETHER = 10n ** 18n;
const USDC = 10n ** 6n;
const SINGLE_TOKEN_MARKET_ADDRESS = "0x7C11F78Ce78768518D743E81Fdfa2F860C6b9A77";

const mocks = vi.hoisted(() => ({
  marketsInfoData: {},
  balancesData: undefined as FundingClaimBalancesData | undefined,
  claim: vi.fn(async (..._args: unknown[]) => undefined),
}));

vi.mock("lib/chains", async (original) => ({
  ...(await original<object>()),
  useChainId: () => ({ chainId: ARBITRUM }),
}));
vi.mock("lib/wallets/useWallet", () => ({
  default: () => ({ account: "0x0000000000000000000000000000000000000001", signer: {} }),
}));
vi.mock("lib/useHasOutdatedUi", async (original) => ({
  ...(await original<object>()),
  useHasOutdatedUi: () => false,
}));
vi.mock("domain/synthetics/fees", () => ({ useGasPrice: () => 1n }));
vi.mock("context/SyntheticsStateContext/hooks/globalsHooks", () => ({
  useMarketsInfoData: () => mocks.marketsInfoData,
  useTokensData: () => undefined,
}));
vi.mock("domain/synthetics/markets/claimFundingFeesTxn", () => ({
  claimFundingFeesTxn: mocks.claim,
  estimateClaimFundingFeesGas: async () => 1n,
}));
vi.mock("domain/synthetics/markets/useFundingClaimBalancesRequest", () => ({
  useFundingClaimBalancesRequest: () => mocks.balancesData,
}));
vi.mock("components/Modal/Modal", () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

const payable = createMockMarketInfo(undefined, {
  isDisabled: true,
  claimableFundingAmountLong: ETHER,
  claimableFundingAmountShort: 100n * USDC,
});
const blocked = createMockMarketInfo(undefined, {
  marketTokenAddress: SECOND_ETH_MARKET_ADDRESS,
  name: "BLOCKED",
  claimableFundingAmountLong: 0n,
  claimableFundingAmountShort: 50n * USDC,
});

// 0.1 ETH to claim: with one token the amount is stored as two halves
const singleToken = createMockMarketInfo(undefined, {
  marketTokenAddress: SINGLE_TOKEN_MARKET_ADDRESS,
  name: "SINGLE",
  isSameCollaterals: true,
  shortTokenAddress: ETH_ADDRESS,
  shortToken: ETH_TOKEN,
  claimableFundingAmountLong: ETHER / 20n,
  claimableFundingAmountShort: ETHER / 20n,
});

const getBalance = (claimableAmount: bigint, expectedMinBalance: bigint) => ({
  claimableAmount,
  marketBalance: claimableAmount,
  expectedMinBalance,
  collateralSum: 0n,
  totalClaimableFunding: claimableAmount,
});

const getModal = () => (
  <I18nProvider i18n={i18n}>
    <ClaimModal isVisible onClose={vi.fn()} setPendingTxns={vi.fn()} />
  </I18nProvider>
);

describe("ClaimModal", () => {
  beforeAll(() => {
    i18n.load("en", {});
    i18n.activate("en");
  });
  afterEach(cleanup);

  it("claims only the tokens the markets can pay, also in a disabled market TRD-458", async () => {
    mocks.marketsInfoData = {
      [payable.marketTokenAddress]: payable,
      [blocked.marketTokenAddress]: blocked,
      [singleToken.marketTokenAddress]: singleToken,
    };
    const view = render(getModal());
    const getText = () => view.container.textContent!.replace(/\s/g, "");
    const getRows = () =>
      Array.from(view.container.querySelectorAll(".ClaimModal-content .ClaimSettleModal-info-row")).map((row) => ({
        amount: row.querySelector(".ClaimSettleModal-info-label-usd")!.textContent!.replace(/\s/g, ""),
        isChecked: row.querySelector("button")!.classList.contains("selected"),
      }));
    const toggleFirstRow = () => fireEvent.click(view.container.querySelector(".ClaimModal-content button")!);

    // The user acts before the balances are loaded
    toggleFirstRow();
    mocks.balancesData = {
      [payable.marketTokenAddress]: {
        [ETH_ADDRESS]: getBalance(ETHER, 1n),
        [USDC_ADDRESS]: getBalance(100n * USDC, 0n),
      },
      [blocked.marketTokenAddress]: {
        [ETH_ADDRESS]: getBalance(0n, 0n),
        [USDC_ADDRESS]: getBalance(50n * USDC, 1n),
      },
      [singleToken.marketTokenAddress]: { [ETH_ADDRESS]: getBalance(ETHER / 10n, 0n) },
    };
    view.rerender(getModal());
    expect(getRows()).toEqual([
      { amount: "+$100.00", isChecked: false },
      { amount: "+$50.00", isChecked: false },
      { amount: "+$200.00", isChecked: true },
    ]);
    expect(getText()).toContain("Claim+$200.00of+$2,350.00");
    expect(view.container.querySelector(".ClaimSettleModal-checkbox-label .Tooltip")).toBeNull();

    toggleFirstRow();
    expect(getText()).toContain("Claim+$300.00of+$2,350.00");
    expect(getText()).toContain("Somemarketshaveinsufficientpoolbalance");

    fireEvent.click(await waitFor(() => view.getByRole("button", { name: "Claim" })));
    expect(mocks.claim.mock.calls[0][2]).toMatchObject({
      fundingFees: {
        marketAddresses: [payable.marketTokenAddress, singleToken.marketTokenAddress],
        tokenAddresses: [USDC_ADDRESS, ETH_ADDRESS],
      },
    });
  });
});

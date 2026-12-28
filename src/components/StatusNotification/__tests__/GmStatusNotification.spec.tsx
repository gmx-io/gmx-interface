import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, cleanup, render } from "@testing-library/react";
import { toast, ToastContainer } from "react-toastify";
import { beforeEach, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import type { PendingDepositData, PendingWithdrawalData } from "context/SyntheticsEvents/types";
import { RelayOutcomeUnknownError } from "domain/multichain/waitForRelayTxn";
import { emptySyntheticsEventsState } from "domain/testUtils/emptySyntheticsEventsState";

import { GmStatusNotification } from "../GmStatusNotification";

vi.mock("lib/chains", () => ({ useChainId: () => ({ chainId: ARBITRUM }) }));
vi.mock("context/SyntheticsEvents", async () => ({
  ...(await vi.importActual<object>("context/SyntheticsEvents/utils")),
  useSyntheticsEvents: () => emptySyntheticsEventsState,
}));

const ACCOUNT = "0xD2A54e7AFC36f6D09627c7c9ABdd033Ac3800613";
const MARKET = "0x70d95587d40A2caf56bd97485aB3Eec10Bee6336";
const WETH = "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1";
const USDC = "0xaf88d065e77c8cC2239327C5EDb3A432268e5831";

const buy: PendingDepositData = {
  account: ACCOUNT,
  marketAddress: MARKET,
  glvAddress: undefined,
  initialLongTokenAddress: WETH,
  initialShortTokenAddress: USDC,
  longTokenSwapPath: [],
  shortTokenSwapPath: [],
  initialLongTokenAmount: 10n ** 16n,
  initialShortTokenAmount: 0n,
  minMarketTokens: 1n,
  shouldUnwrapNativeToken: false,
  isGlvDeposit: false,
  isMarketDeposit: false,
};

const sell: PendingWithdrawalData = {
  account: ACCOUNT,
  marketAddress: MARKET,
  marketTokenAmount: 10n ** 18n,
  minLongTokenAmount: 0n,
  minShortTokenAmount: 0n,
  shouldUnwrapNativeToken: false,
};

const latestStatusesRef = { current: { depositStatuses: {}, withdrawalStatuses: {} } };
const created = { key: "0x01", createdTxnHash: "0x02", createdAt: 0 };

beforeEach(() => {
  i18n.load("en", {});
  i18n.activate("en");
  cleanup();
  toast.dismiss();
  latestStatusesRef.current = { depositStatuses: {}, withdrawalStatuses: {} };
});

it.each([
  ["buy", "wasn't created", true],
  ["buy", "was created after that", false],
  ["sell", "wasn't created", true],
  ["sell", "was created after that", false],
] as const)(
  "progress toast of a %s is closed and the request %s: unknown outcome shown is %s TRD-401",
  async (operation, creation, isShown) => {
    const relay = Promise.withResolvers<void>();
    const toasts = render(<ToastContainer />);
    const progressToast = render(
      <I18nProvider i18n={i18n}>
        <GmStatusNotification
          toastTimestamp={1}
          pendingDepositData={operation === "buy" ? buy : undefined}
          pendingWithdrawalData={operation === "sell" ? sell : undefined}
          relayResult={relay.promise}
          latestStatusesRef={latestStatusesRef}
        />
      </I18nProvider>
    );

    progressToast.unmount();
    if (creation === "was created after that") {
      latestStatusesRef.current = {
        depositStatuses: operation === "buy" ? { [created.key]: { ...created, data: buy } } : {},
        withdrawalStatuses: operation === "sell" ? { [created.key]: { ...created, data: sell } } : {},
      };
    }
    await act(async () => relay.reject(new RelayOutcomeUnknownError("pending")));

    expect(toasts.container.textContent?.includes("Transaction status unknown")).toBe(isShown);
  }
);

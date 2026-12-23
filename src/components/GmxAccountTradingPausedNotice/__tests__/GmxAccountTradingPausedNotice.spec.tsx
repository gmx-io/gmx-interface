import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ARBITRUM, SOURCE_BASE_MAINNET } from "config/chains";

import { GmxAccountTradingPausedNotice } from "../GmxAccountTradingPausedNotice";

const io = vi.hoisted(() => ({
  gmxAccountUsd: undefined as bigint | undefined,
  setModalOpen: vi.fn(),
  setWithdrawalViewChain: vi.fn(),
}));
vi.mock("lib/chains", async (original) => ({
  ...(await original<object>()),
  useChainId: () => ({ chainId: ARBITRUM, srcChainId: SOURCE_BASE_MAINNET }),
}));
vi.mock("components/GmxAccountModal/hooks", () => ({
  useAvailableToTradeAssetSettlementChain: () => ({ gmxAccountUsd: io.gmxAccountUsd }),
}));
vi.mock("context/GmxAccountContext/hooks", () => ({
  useGmxAccountModalOpen: () => [false, io.setModalOpen],
  useGmxAccountWithdrawalViewChain: () => [undefined, io.setWithdrawalViewChain],
}));

beforeEach(() => {
  i18n.load("en", {});
  i18n.activate("en");
  vi.clearAllMocks();
});
afterEach(cleanup);

function notice() {
  return render(
    <I18nProvider i18n={i18n}>
      <GmxAccountTradingPausedNotice />
    </I18nProvider>
  );
}

it("offers the withdrawal only when the GMX Account holds funds TRD-256", () => {
  io.gmxAccountUsd = 0n;
  expect(notice().queryByText("Withdraw to Arbitrum")).toBeNull();
  cleanup();

  io.gmxAccountUsd = 1n;
  const view = notice();
  fireEvent.click(view.getByText("Withdraw to Arbitrum"));
  // from Base the withdrawal goes to Arbitrum, the one that doesn't need the relay
  expect(io.setWithdrawalViewChain).toHaveBeenCalledWith(ARBITRUM);
  expect(io.setModalOpen).toHaveBeenCalledWith("withdraw");
});

import { cleanup, render } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { ARBITRUM, SOLANA_NETWORK_ID } from "config/chains";

import { TradeboxWalletReadiness } from "../TradeboxWalletReadiness";

const wallet = vi.hoisted(() => ({
  networkId: 42161,
  connect: vi.fn(() => ({ isConnected: true })),
  restoring: vi.fn(() => true),
  deposit: vi.fn(() => ({ shouldShowDepositButton: true })),
  extensions: vi.fn(() => ({ buttonErrorMessage: "wrong chain" })),
  balances: vi.fn(() => ({ tokenChainDataArray: [] })),
}));
vi.mock("lib/chains", () => ({ useChainId: () => ({ networkId: wallet.networkId }) }));
vi.mock("wagmi", () => ({ useAccount: wallet.connect }));
vi.mock("lib/wallets/useIsWalletInitializing", () => ({ useIsWalletInitializing: wallet.restoring }));
vi.mock("domain/multichain/useGmxAccountShowDepositButton", () => ({ useGmxAccountShowDepositButton: wallet.deposit }));
vi.mock("lib/chains/getMultipleWalletExtensionsChainError", () => ({
  useMultipleWalletExtensionsChainError: wallet.extensions,
}));
vi.mock("components/GmxAccountModal/hooks", () => ({ useMultichainTokens: wallet.balances }));

afterEach(cleanup);

it("does not mount EVM readiness or balance hooks for Solana and keeps the selected form mounted on rerender", () => {
  let mounts = 0;
  function FormProbe({ label }: { label: string }) {
    useEffect(() => {
      mounts++;
    }, []);
    return <span>{label}</span>;
  }
  const form = () => (
    <TradeboxWalletReadiness>
      {({ isWalletInitializing, shouldShowDepositButton, multipleWalletExtensionsChainError }) => (
        <FormProbe
          label={[
            isWalletInitializing,
            shouldShowDepositButton,
            multipleWalletExtensionsChainError?.buttonErrorMessage,
          ].join(":")}
        />
      )}
    </TradeboxWalletReadiness>
  );
  wallet.networkId = SOLANA_NETWORK_ID;
  const view = render(form());
  view.rerender(form());
  expect(view.container.textContent).toBe("false:false:");
  expect(mounts).toBe(1);
  for (const hook of [wallet.connect, wallet.restoring, wallet.deposit, wallet.extensions, wallet.balances]) {
    expect(hook).not.toHaveBeenCalled();
  }
  wallet.networkId = ARBITRUM;
  view.rerender(form());
  expect(view.container.textContent).toBe("true:true:wrong chain");
  const mountedOnEvm = mounts;
  view.rerender(form());
  expect(mounts).toBe(mountedOnEvm);
  for (const hook of [wallet.connect, wallet.restoring, wallet.deposit, wallet.extensions, wallet.balances]) {
    expect(hook).toHaveBeenCalled();
  }
});

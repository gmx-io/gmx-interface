import { cleanup, render } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ARBITRUM, SOLANA_NETWORK_ID } from "config/chains";

import { useShowSupportChat } from "./useShowSupportChat";

const mocks = vi.hoisted(() => ({
  networkId: 42161 as number,
  isEvmConnected: false,
  isEvmWalletInitializing: false,
  solanaSession: { address: undefined as string | undefined, isRestoring: false },
  lastConnectedState: false,
  setLastConnectedState: vi.fn(),
  wasOpenedWithoutWallet: false,
  setWasOpenedWithoutWallet: vi.fn(),
  openChat: undefined as string | undefined,
}));

vi.mock("wagmi", () => ({ useAccount: () => ({ isConnected: mocks.isEvmConnected }) }));
vi.mock("react-use", () => ({
  useSessionStorage: () => [mocks.wasOpenedWithoutWallet, mocks.setWasOpenedWithoutWallet],
}));
vi.mock("lib/chains", () => ({ useChainId: () => ({ networkId: mocks.networkId }) }));
vi.mock("lib/localStorage", () => ({
  useLocalStorageSerializeKey: () => [mocks.lastConnectedState, mocks.setLastConnectedState],
}));
vi.mock("lib/useSearchParams", () => ({ default: () => ({ openChat: mocks.openChat }) }));
vi.mock("lib/wallets/solanaWalletSession", () => ({ useSolanaWalletSession: () => mocks.solanaSession }));
vi.mock("lib/wallets/useIsWalletInitializing", () => ({
  useIsWalletInitializing: () => mocks.isEvmWalletInitializing,
}));

function renderHook<T>(callback: () => T) {
  const result = { current: undefined as T };
  function TestComponent() {
    result.current = callback();
    return null;
  }
  const { rerender } = render(createElement(TestComponent));
  return { result, rerender: () => rerender(createElement(TestComponent)) };
}

afterEach(() => cleanup());

beforeEach(() => {
  mocks.networkId = ARBITRUM;
  mocks.isEvmConnected = false;
  mocks.isEvmWalletInitializing = false;
  mocks.solanaSession = { address: undefined, isRestoring: false };
  mocks.lastConnectedState = false;
  mocks.wasOpenedWithoutWallet = false;
  mocks.openChat = undefined;
  mocks.setLastConnectedState.mockClear();
  mocks.setWasOpenedWithoutWallet.mockClear();
});

describe("useShowSupportChat on EVM", () => {
  it("follows the wagmi account and ignores the Solana session", () => {
    mocks.solanaSession = { address: "SoLaNa", isRestoring: false };
    const { result, rerender } = renderHook(() => useShowSupportChat());
    expect(result.current.isSolana).toBe(false);
    expect(result.current.shouldShowSupportChat).toBe(false);

    mocks.isEvmConnected = true;
    rerender();
    expect(result.current.shouldShowSupportChat).toBe(true);
  });

  it("keeps the chat visible while the EVM wallet restores after a connected session", () => {
    mocks.isEvmWalletInitializing = true;
    mocks.lastConnectedState = true;
    const { result } = renderHook(() => useShowSupportChat());
    expect(result.current.shouldShowSupportChat).toBe(true);
  });

  it("hides the chat while the EVM wallet initializes after a disconnected session", () => {
    mocks.isEvmWalletInitializing = true;
    mocks.lastConnectedState = false;
    const { result } = renderHook(() => useShowSupportChat());
    expect(result.current.shouldShowSupportChat).toBe(false);
  });

  it("remembers the connected state once the wallet is initialized", () => {
    mocks.isEvmConnected = true;
    renderHook(() => useShowSupportChat());
    expect(mocks.setLastConnectedState).toHaveBeenCalledWith(true);
    expect(mocks.setWasOpenedWithoutWallet).toHaveBeenCalledWith(false);
  });
});

describe("useShowSupportChat on Solana", () => {
  beforeEach(() => {
    mocks.networkId = SOLANA_NETWORK_ID;
  });

  it("shows the chat for a Solana-only session without a wagmi account", () => {
    mocks.isEvmConnected = false;
    mocks.solanaSession = { address: "SoLaNa", isRestoring: false };
    const { result } = renderHook(() => useShowSupportChat());
    expect(result.current.isSolana).toBe(true);
    expect(result.current.shouldShowSupportChat).toBe(true);
  });

  it("ignores a connected EVM wallet when no Solana wallet is connected", () => {
    mocks.isEvmConnected = true;
    const { result } = renderHook(() => useShowSupportChat());
    expect(result.current.shouldShowSupportChat).toBe(false);
  });

  it("keeps the chat visible while a remembered Solana wallet restores even after a disconnected EVM session", () => {
    mocks.solanaSession = { address: undefined, isRestoring: true };
    mocks.lastConnectedState = false;
    const { result } = renderHook(() => useShowSupportChat());
    expect(result.current.shouldShowSupportChat).toBe(true);
    expect(mocks.setLastConnectedState).not.toHaveBeenCalled();
  });

  it("does not use the EVM initializing state", () => {
    mocks.isEvmWalletInitializing = true;
    mocks.lastConnectedState = true;
    mocks.solanaSession = { address: undefined, isRestoring: false };
    const { result } = renderHook(() => useShowSupportChat());
    expect(result.current.shouldShowSupportChat).toBe(false);
    expect(mocks.setLastConnectedState).toHaveBeenCalledWith(false);
  });

  it("stays visible when the chat was opened without a wallet", () => {
    mocks.wasOpenedWithoutWallet = true;
    const { result } = renderHook(() => useShowSupportChat());
    expect(result.current.shouldShowSupportChat).toBe(true);
  });
});

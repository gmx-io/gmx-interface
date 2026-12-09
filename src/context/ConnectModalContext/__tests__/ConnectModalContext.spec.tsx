import type { ConnectedWallet, User, useConnectWallet } from "@privy-io/react-auth";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setAbFlagEnabled } from "config/ab";
import { SOLANA_NETWORK_ID } from "config/chains";
import { SOLANA_WALLET_LOCAL_STORAGE_KEY } from "config/localStorage";
import { ConnectModalProvider, useConnectModal } from "context/ConnectModalContext/ConnectModalContext";
import { getEvmWalletSelection, saveEvmWalletSelection } from "lib/wallets/evmWalletSelection";
import { PrivyWalletLoginContext } from "lib/wallets/PrivyWalletLoginContext";
import { logoutPrivyIfNoEmbeddedWallets } from "lib/wallets/privyWalletLogout";
import { SolanaWalletSessionContext } from "lib/wallets/solanaWalletSession";

const mocks = vi.hoisted(() => ({
  authenticated: false,
  ready: true,
  connectOrCreateWalletCallbacks: undefined as undefined | { onError: (error: string) => void; onSuccess: () => void },
  isPrivyModalOpen: false,
  connectOrCreateWallet: vi.fn(),
  isConnected: false,
  networkId: 42161,
  user: null as User | null,
  evmWallets: [] as ConnectedWallet[],
  login: vi.fn(),
  loginCallbacks: undefined as
    | undefined
    | { onComplete: (params: { user: User; wasAlreadyAuthenticated: boolean; loginMethod: string | null }) => void },
  createEvmWallet: vi.fn(),
  connectWalletCallbacks: undefined as Parameters<typeof useConnectWallet>[0],
  connectWallet: vi.fn(),
  logout: vi.fn<() => Promise<void>>(),
  pushError: vi.fn(),
  switchNetwork: vi.fn(),
}));

vi.mock("@privy-io/react-auth", () => ({
  usePrivy: () => ({
    authenticated: mocks.authenticated,
    ready: mocks.ready,
    user: mocks.user,
    logout: mocks.logout,
  }),
  useWallets: () => ({ ready: true, wallets: mocks.evmWallets }),
  useLogin: (callbacks: typeof mocks.loginCallbacks) => {
    mocks.loginCallbacks = callbacks;
    return { login: mocks.login };
  },
  useCreateWallet: () => ({ createWallet: mocks.createEvmWallet }),
  useModalStatus: () => ({
    isOpen: mocks.isPrivyModalOpen,
  }),
  useConnectOrCreateWallet: (callbacks: { onError: (error: string) => void; onSuccess: () => void }) => {
    mocks.connectOrCreateWalletCallbacks = callbacks;
    return { connectOrCreateWallet: mocks.connectOrCreateWallet };
  },
  useConnectWallet: (callbacks: Parameters<typeof useConnectWallet>[0]) => {
    mocks.connectWalletCallbacks = callbacks;
    return { connectWallet: mocks.connectWallet };
  },
}));

vi.mock("wagmi", () => ({ useAccount: () => ({ isConnected: mocks.isConnected }) }));
vi.mock("lib/chains", async (importOriginal) => ({
  ...(await importOriginal<typeof import("lib/chains")>()),
  useChainId: () => ({ networkId: mocks.networkId }),
}));
vi.mock("lib/helperToast", () => ({ helperToast: { error: vi.fn() } }));

vi.mock("context/GmxAccountContext/hooks", () => ({
  useGmxAccountSettlementChainId: () => [42161],
}));

vi.mock("config/multichain", async (importOriginal) => {
  const actual = await importOriginal<typeof import("config/multichain")>();
  return { ...actual, isSourceChain: () => false };
});

vi.mock("lib/metrics", () => ({
  metrics: {
    pushError: mocks.pushError,
  },
}));

vi.mock("lib/wallets", () => ({
  switchNetwork: mocks.switchNetwork,
}));

const PRIVY_WALLET_LOGIN_TEST_VALUE = {
  redirectChain: undefined,
  solanaLogin: true,
  setSolanaLogin: () => undefined,
};

function setup(solanaSession?: React.ContextType<typeof SolanaWalletSessionContext>) {
  let context!: ReturnType<typeof useConnectModal>;

  function TestComponent() {
    context = useConnectModal();
    return null;
  }

  const renderContent = () => (
    <ConnectModalProvider>
      <TestComponent />
    </ConnectModalProvider>
  );
  const renderApp = () =>
    solanaSession ? (
      <PrivyWalletLoginContext.Provider value={PRIVY_WALLET_LOGIN_TEST_VALUE}>
        <SolanaWalletSessionContext.Provider value={solanaSession}>
          {renderContent()}
        </SolanaWalletSessionContext.Provider>
      </PrivyWalletLoginContext.Provider>
    ) : (
      renderContent()
    );
  const { rerender } = render(renderApp());

  return Object.assign(() => context, { refresh: () => rerender(renderApp()) });
}

describe("ConnectModalProvider", () => {
  beforeEach(() => {
    mocks.authenticated = false;
    mocks.ready = true;
    mocks.user = null;
    mocks.evmWallets = [];
    mocks.networkId = 42161;
    mocks.connectOrCreateWalletCallbacks = undefined;
    mocks.isPrivyModalOpen = false;
    mocks.connectWalletCallbacks = undefined;
    mocks.logout.mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
    setAbFlagEnabled("solanaNetwork", false);
    localStorage.removeItem(SOLANA_WALLET_LOCAL_STORAGE_KEY);
    vi.clearAllMocks();
  });

  it("uses connectOrCreateWallet for unauthenticated users", () => {
    const getContext = setup();

    act(() => {
      getContext().openConnectModal?.();
    });

    expect(mocks.connectOrCreateWallet).toHaveBeenCalledTimes(1);
    expect(mocks.connectWallet).not.toHaveBeenCalled();
    expect(getContext().connectModalOpen).toBe(true);
  });

  it("uses connectWallet for authenticated users after extension-side disconnects", () => {
    mocks.authenticated = true;
    const getContext = setup();

    act(() => {
      getContext().openConnectModal?.();
    });

    expect(mocks.connectWallet).toHaveBeenCalledTimes(1);
    expect(mocks.connectOrCreateWallet).not.toHaveBeenCalled();
    expect(getContext().connectModalOpen).toBe(true);
  });

  it("does not start another Privy wallet request while one is pending", () => {
    mocks.authenticated = true;
    const getContext = setup();

    act(() => {
      getContext().openConnectModal?.();
      getContext().openConnectModal?.();
    });

    expect(mocks.connectWallet).toHaveBeenCalledTimes(1);
  });

  it("reports connect-or-create errors and allows another attempt", () => {
    const getContext = setup();

    act(() => {
      getContext().openConnectModal?.();
      mocks.connectOrCreateWalletCallbacks?.onError("connect_or_create_failed");
      getContext().openConnectModal?.();
    });

    expect(mocks.pushError).toHaveBeenCalledWith("connect_or_create_failed", "connectModal.connectOrCreateWallet");
    expect(mocks.connectOrCreateWallet).toHaveBeenCalledTimes(2);
  });

  it("reports connect errors and allows another attempt", () => {
    mocks.authenticated = true;
    const getContext = setup();

    act(() => {
      getContext().openConnectModal?.();
      mocks.connectWalletCallbacks?.onError?.("connect_failed" as never);
      getContext().openConnectModal?.();
    });

    expect(mocks.pushError).toHaveBeenCalledWith("connect_failed", "connectModal.connectWallet");
    expect(mocks.connectWallet).toHaveBeenCalledTimes(2);
  });

  it("selects a Solana external wallet without authenticating it with Privy TRD-210", () => {
    setAbFlagEnabled("solanaNetwork", true);
    mocks.networkId = SOLANA_NETWORK_ID;
    const externalAddress = "11111111111111111111111111111111";
    const createEmbeddedWallet = vi.fn();
    const rememberConnectedWallet = vi.fn();
    const getContext = setup({
      address: undefined,
      disconnect: undefined,
      isRestoring: false,
      ready: true,
      createEmbeddedWallet,
      rememberConnectedWallet,
      wallets: [{ kind: "external", walletId: "Phantom", address: externalAddress, signTransaction: vi.fn() }],
    });

    act(() => getContext().openConnectModal?.());
    expect(mocks.connectOrCreateWallet).toHaveBeenCalledTimes(1);
    expect(mocks.login).not.toHaveBeenCalled();
    expect(mocks.connectWallet).not.toHaveBeenCalled();

    act(() => {
      mocks.connectWalletCallbacks?.onSuccess?.({
        wallet: {
          type: "solana",
          address: externalAddress,
          provider: { standardWallet: { name: "Phantom", features: {} } },
        } as Parameters<NonNullable<NonNullable<Parameters<typeof useConnectWallet>[0]>["onSuccess"]>>[0]["wallet"],
      });
    });

    expect(rememberConnectedWallet).toHaveBeenCalledWith({
      kind: "external",
      walletId: "Phantom",
      address: externalAddress,
      userId: undefined,
    });
    expect(createEmbeddedWallet).not.toHaveBeenCalled();
    expect(getContext().connectModalOpen).toBe(false);
  });

  it("waits for the last embedded wallet's logout and opens fresh login without replacing the other chain's wallet TRD-210", async () => {
    const evmAddress = "0x0000000000000000000000000000000000000001";
    const solanaAddress = "11111111111111111111111111111111";
    const user = {
      id: "test-user",
      linkedAccounts: [
        { type: "wallet", chainType: "ethereum", walletClientType: "privy", walletIndex: 0, address: evmAddress },
        { type: "wallet", chainType: "solana", walletClientType: "privy", walletIndex: 0, address: solanaAddress },
      ],
    } as User;

    setAbFlagEnabled("solanaNetwork", true);
    for (const networkId of [42161, SOLANA_NETWORK_ID]) {
      const reconnectingSolana = networkId === SOLANA_NETWORK_ID;
      const evmSelection = reconnectingSolana ? { connectorId: "io.metamask", address: evmAddress } : false;
      const phantom = { kind: "external", walletId: "Phantom", address: solanaAddress } as const;
      saveEvmWalletSelection(evmSelection);
      localStorage.setItem(
        SOLANA_WALLET_LOCAL_STORAGE_KEY,
        JSON.stringify(reconnectingSolana ? {} : { selection: phantom })
      );
      mocks.networkId = networkId;
      mocks.ready = false;
      mocks.authenticated = false;
      mocks.user = null;
      let finishLogout!: () => void;
      mocks.logout.mockReturnValueOnce(
        new Promise<void>((resolve) => {
          finishLogout = resolve;
        })
      );
      mocks.evmWallets = [
        { address: evmAddress, meta: { id: "io.privy.wallet" }, walletClientType: "privy" } as ConnectedWallet,
      ];
      const createEmbeddedWallet = vi.fn();
      const rememberConnectedWallet = vi.fn();
      const getContext = setup({
        address: reconnectingSolana ? undefined : phantom.address,
        selection: reconnectingSolana ? undefined : phantom,
        disconnect: undefined,
        isRestoring: false,
        ready: true,
        createEmbeddedWallet,
        rememberConnectedWallet,
        wallets: [{ kind: "embedded", walletId: "Privy", address: solanaAddress, signTransaction: vi.fn() }],
      });

      act(() => getContext().openConnectModal?.());
      const pendingLogout = logoutPrivyIfNoEmbeddedWallets(mocks.logout);
      mocks.ready = true;
      mocks.authenticated = true;
      mocks.user = user;
      await act(async () => getContext.refresh());
      expect(mocks.connectWallet).not.toHaveBeenCalled();
      expect(mocks.connectOrCreateWallet).not.toHaveBeenCalled();
      expect(mocks.logout).toHaveBeenCalledTimes(1);
      await act(async () => {
        finishLogout();
        await pendingLogout;
      });
      expect(mocks.connectOrCreateWallet).not.toHaveBeenCalled();
      await act(async () => {
        mocks.authenticated = false;
        mocks.user = null;
        getContext.refresh();
      });
      expect(mocks.connectOrCreateWallet).toHaveBeenCalledTimes(1);
      mocks.isPrivyModalOpen = true;
      getContext.refresh();
      act(() => mocks.connectOrCreateWalletCallbacks?.onSuccess());
      mocks.isPrivyModalOpen = false;
      getContext.refresh();

      expect(getEvmWalletSelection()).toBe(evmSelection);
      expect(JSON.parse(localStorage.getItem(SOLANA_WALLET_LOCAL_STORAGE_KEY) ?? "{}")).toEqual(
        reconnectingSolana ? {} : { selection: phantom }
      );
      expect(rememberConnectedWallet).not.toHaveBeenCalled();
      expect(createEmbeddedWallet).not.toHaveBeenCalled();
      expect(getContext().connectModalOpen).toBe(false);
      cleanup();
      vi.clearAllMocks();
    }
  });

  it("lets a second chain connect without ending the first chain's Privy session TRD-210", () => {
    setAbFlagEnabled("solanaNetwork", true);
    saveEvmWalletSelection(false);
    localStorage.setItem(
      SOLANA_WALLET_LOCAL_STORAGE_KEY,
      JSON.stringify({
        selection: {
          kind: "embedded",
          walletId: "Privy",
          address: "11111111111111111111111111111111",
          userId: "test-user",
        },
      })
    );
    mocks.authenticated = true;
    mocks.user = {
      id: "test-user",
      createdAt: new Date(0),
      linkedAccounts: [],
      mfaMethods: [],
      hasAcceptedTerms: true,
      isGuest: false,
    };
    const getContext = setup();

    act(() => getContext().openConnectModal?.());
    expect(mocks.logout).not.toHaveBeenCalled();
    expect(mocks.connectOrCreateWallet).not.toHaveBeenCalled();
    expect(getContext().connectModalOpen).toBe(true);
  });

  it("creates the EVM embedded wallet after an email login when the account only links an external wallet TRD-210", async () => {
    setAbFlagEnabled("solanaNetwork", true);
    saveEvmWalletSelection(false);
    mocks.createEvmWallet.mockReturnValue(new Promise(() => undefined));
    const user = {
      id: "test-user",
      linkedAccounts: [
        {
          type: "wallet",
          chainType: "ethereum",
          walletClientType: "metamask",
          address: "0x0000000000000000000000000000000000000002",
        },
      ],
    } as User;
    const getContext = setup();

    act(() => getContext().openConnectModal?.());
    expect(mocks.connectOrCreateWallet).toHaveBeenCalledTimes(1);
    mocks.isPrivyModalOpen = true;
    getContext.refresh();
    act(() => mocks.loginCallbacks?.onComplete({ user, wasAlreadyAuthenticated: false, loginMethod: "email" }));
    mocks.isPrivyModalOpen = false;
    mocks.authenticated = true;
    mocks.user = user;
    await act(async () => getContext.refresh());

    expect(mocks.createEvmWallet).toHaveBeenCalledTimes(1);
    expect(getContext().connectModalOpen).toBe(true);
    cleanup();

    // A wallet (SIWE) login signed with the external wallet: no embedded wallet is created for it.
    mocks.createEvmWallet.mockClear();
    mocks.authenticated = false;
    mocks.user = null;
    const getSiweContext = setup();
    act(() => getSiweContext().openConnectModal?.());
    mocks.isPrivyModalOpen = true;
    getSiweContext.refresh();
    act(() => mocks.loginCallbacks?.onComplete({ user, wasAlreadyAuthenticated: false, loginMethod: "siwe" }));
    mocks.isPrivyModalOpen = false;
    mocks.authenticated = true;
    mocks.user = user;
    await act(async () => getSiweContext.refresh());

    expect(mocks.createEvmWallet).not.toHaveBeenCalled();
    expect(getSiweContext().connectModalOpen).toBe(false);
  });
});

import { t } from "@lingui/macro";
import {
  useConnectOrCreateWallet,
  useConnectWallet,
  useCreateWallet,
  useLogin,
  useModalStatus,
  usePrivy,
  useWallets,
} from "@privy-io/react-auth";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAccount } from "wagmi";

import { getIsSolanaNetworkEnabled } from "config/ab";
import { type SettlementChainId, isSolanaNetwork } from "config/chains";
import {
  SELECTED_NETWORK_LOCAL_STORAGE_KEY,
  SELECTED_NETWORK_WAS_APP_SELECTED_LOCAL_STORAGE_KEY,
} from "config/localStorage";
import { isSourceChain } from "config/multichain";
import { PrivyEmbeddedWalletButton } from "context/ConnectModalContext/PrivyEmbeddedWalletButton";
import { useGmxAccountSettlementChainId } from "context/GmxAccountContext/hooks";
import { useChainId } from "lib/chains";
import { helperToast } from "lib/helperToast";
import { metrics } from "lib/metrics";
import { useBlockAutoReload } from "lib/pwa/blockAutoReload";
import { getEmbeddedWalletLoginMethod } from "lib/userAnalytics/walletProvenance";
import { switchNetwork } from "lib/wallets";
import { selectEvmWallet } from "lib/wallets/evmWalletSelection";
import { getPrivyWagmiConnectorId } from "lib/wallets/privyWagmi";
import {
  getPrivyEmbeddedWalletAddress,
  storePrivyWalletLogin,
  type EmbeddedWalletChain,
} from "lib/wallets/privyWalletLogin";
import { PrivyWalletLoginContext } from "lib/wallets/PrivyWalletLoginContext";
import { getPendingPrivyWalletLogout, logoutPrivyIfNoEmbeddedWallets } from "lib/wallets/privyWalletLogout";
import { useSolanaWalletSession } from "lib/wallets/solanaWalletSession";
import { PRIVY_SOLANA_WALLET_LIST } from "lib/wallets/walletConfig";

type ConnectRequest =
  | { step: "wait-for-privy" | "external" | "connect-or-create"; chain: EmbeddedWalletChain }
  | { step: "reset-privy" | "wait-for-logout"; chain: EmbeddedWalletChain }
  | { step: "start-solana"; chain: "solana" }
  | { step: "resolve" | "create"; chain: EmbeddedWalletChain; userId: string }
  | { step: "embedded"; chain: EmbeddedWalletChain; userId: string; address: string }
  | { step: "solana-external"; chain: "solana"; address: string; walletId: string };

type ConnectWalletSuccess = Parameters<
  NonNullable<NonNullable<Parameters<typeof useConnectWallet>[0]>["onSuccess"]>
>[0];

export type ConnectModalContextValue = {
  openConnectModal: (() => void) | undefined;
  connectModalOpen: boolean;
};

export const ConnectModalContext = createContext<ConnectModalContextValue>({
  openConnectModal: undefined,
  connectModalOpen: false,
});

function shouldKeepAppSelectedSourceChain(settlementChainId: SettlementChainId) {
  const rawChainIdFromLocalStorage = localStorage.getItem(SELECTED_NETWORK_LOCAL_STORAGE_KEY);
  const chainIdFromLocalStorage = rawChainIdFromLocalStorage ? parseInt(rawChainIdFromLocalStorage) : undefined;
  const selectedNetworkWasAppSelected =
    localStorage.getItem(SELECTED_NETWORK_WAS_APP_SELECTED_LOCAL_STORAGE_KEY) === "true";

  return selectedNetworkWasAppSelected && isSourceChain(chainIdFromLocalStorage, settlementChainId);
}

export function ConnectModalProvider({ children }: { children: ReactNode }) {
  const [settlementChainId] = useGmxAccountSettlementChainId();
  const { networkId } = useChainId();
  const chain = isSolanaNetwork(networkId) ? "solana" : "ethereum";
  const isolated = getIsSolanaNetworkEnabled();
  const { isOpen: privyModalOpen } = useModalStatus();
  const { ready: privyReady, authenticated, user, logout } = usePrivy();
  const { wallets, ready: evmReady } = useWallets();
  const { address: evmAddress, connector, isConnected } = useAccount();
  const solana = useSolanaWalletSession();
  const { redirectChain, solanaLogin, setSolanaLogin } = useContext(PrivyWalletLoginContext);
  const [requestState, setRequestState] = useState<ConnectRequest | undefined>(() =>
    isolated && redirectChain ? { step: "connect-or-create", chain: redirectChain } : undefined
  );
  const request = requestState;
  const current = useRef(request);
  const sawPrivyModal = useRef(false);
  const lastLogin = useRef<{ userId: string; method: string }>();
  const evmNetworkSwitch = useRef<{ connectorId: string; address: string }>();

  const setRequest = useCallback((next: ConnectRequest | undefined) => {
    current.current = next;
    setRequestState(next);
  }, []);

  const finish = useCallback(() => {
    setRequest(undefined);
    sawPrivyModal.current = false;
    if (isolated) {
      storePrivyWalletLogin(undefined);
      setSolanaLogin(false);
    }
  }, [isolated, setRequest, setSolanaLogin]);

  const reportFailure = useCallback(
    (error: unknown, source: string) => {
      finish();
      metrics.pushError(error instanceof Error || typeof error === "string" ? error : String(error), source);
      if (isolated && !(typeof error === "string" && error.includes("exited"))) {
        helperToast.error(t`Could not connect wallet. Please try again.`);
      }
    },
    [finish, isolated]
  );

  const switchToSettlementChain = useCallback(() => {
    if (isSolanaNetwork(networkId) || shouldKeepAppSelectedSourceChain(settlementChainId)) return;
    void switchNetwork(settlementChainId, true).catch((error) => {
      metrics.pushError(error, "connectModal.switchNetwork");
    });
  }, [networkId, settlementChainId]);

  useEffect(() => {
    const target = evmNetworkSwitch.current;
    if (
      !target ||
      !isConnected ||
      target.connectorId !== connector?.id ||
      target.address.toLowerCase() !== evmAddress?.toLowerCase()
    )
      return;
    evmNetworkSwitch.current = undefined;
    switchToSettlementChain();
  }, [connector?.id, evmAddress, isConnected, request, switchToSettlementChain]);

  const commitEvmWallet = useCallback(
    (wallet: Extract<ConnectWalletSuccess["wallet"], { type: "ethereum" }>, userId?: string) => {
      evmNetworkSwitch.current = { connectorId: getPrivyWagmiConnectorId(wallet), address: wallet.address };
      selectEvmWallet(wallet, userId);
      finish();
    },
    [finish]
  );

  const { connectOrCreateWallet } = useConnectOrCreateWallet({
    onSuccess: () => {
      if (!isolated && current.current?.step === "connect-or-create") {
        finish();
        switchToSettlementChain();
      }
    },
    onError: (error) => {
      if (!isolated && current.current?.step === "connect-or-create") {
        reportFailure(error, "connectModal.connectOrCreateWallet");
      }
    },
  });

  const { connectWallet } = useConnectWallet({
    onSuccess: ({ wallet }) => {
      const active = current.current;
      if (!active || (active.step !== "external" && active.step !== "connect-or-create")) return;
      if (wallet.type !== active.chain) return;
      if (!isolated) {
        finish();
        switchToSettlementChain();
        return;
      }
      if (wallet.walletClientType === "privy" || wallet.connectorType === "embedded") return;
      if (wallet.type === "solana") {
        if ("privy:" in wallet.provider.standardWallet.features) return;
        setRequest({
          step: "solana-external",
          chain: "solana",
          walletId: wallet.provider.standardWallet.name,
          address: wallet.address,
        });
      } else {
        commitEvmWallet(wallet);
      }
    },
    onError: (error) => {
      const active = current.current;
      if (active?.step === "external" || active?.step === "connect-or-create") {
        metrics.pushError(error, "connectModal.connectWallet");
        if (!sawPrivyModal.current) finish();
      }
    },
  });

  const resolveAuthenticatedWallet = useCallback(
    (target: EmbeddedWalletChain, authenticatedUser: NonNullable<typeof user>) => {
      const address = getPrivyEmbeddedWalletAddress(authenticatedUser, target);
      // An email or social login that linked only an external EVM wallet still continues to the embedded one.
      // A wallet (SIWE) login never creates one: the external wallet it signed with is the user's choice.
      const loggedInWithoutWallet = lastLogin.current?.userId === authenticatedUser.id;
      if (address) setRequest({ step: "embedded", chain: target, userId: authenticatedUser.id, address });
      else if (target === "solana" || loggedInWithoutWallet) {
        setRequest({ step: "resolve", chain: target, userId: authenticatedUser.id });
      } else finish();
    },
    [finish, setRequest]
  );

  useLogin({
    onComplete: ({ user: loggedInUser, wasAlreadyAuthenticated, loginMethod }) => {
      const active = current.current;
      if (!isolated || active?.step !== "connect-or-create" || wasAlreadyAuthenticated || !loginMethod) return;
      if (loginMethod === "siwe" || loginMethod === "siws") return;
      lastLogin.current = { userId: loggedInUser.id, method: loginMethod };
      if (!privyModalOpen) resolveAuthenticatedWallet(active.chain, loggedInUser);
    },
    onError: (error) => {
      if (redirectChain && current.current?.step === "connect-or-create" && !sawPrivyModal.current) {
        reportFailure(error, "connectModal.login");
      }
    },
  });
  const { createWallet: createEvmWallet } = useCreateWallet();

  useEffect(() => {
    if (privyModalOpen) {
      if (current.current) sawPrivyModal.current = true;
      return;
    }
    const active = current.current;
    if (!sawPrivyModal.current) return;
    if (active?.step === "connect-or-create" && isolated && authenticated && user) {
      resolveAuthenticatedWallet(active.chain, user);
    } else if (active?.step === "external" || active?.step === "connect-or-create") {
      finish();
    }
  }, [authenticated, finish, isolated, privyModalOpen, resolveAuthenticatedWallet, user]);

  useEffect(() => {
    if (request !== current.current || request?.step !== "resolve" || privyModalOpen || user?.id !== request.userId) {
      return;
    }
    const createAddress =
      request.chain === "solana" ? solana.createEmbeddedWallet : async () => (await createEvmWallet()).address;
    if (request.chain === "solana" ? !solana.ready || !createAddress : !evmReady) return;

    const address = getPrivyEmbeddedWalletAddress(user, request.chain);
    if (address) {
      setRequest({ ...request, step: "embedded", address });
      return;
    }

    const creating = { ...request, step: "create" } as const;
    setRequest(creating);
    void createAddress?.().then(
      (address) => {
        if (current.current === creating) setRequest({ ...request, step: "embedded", address });
      },
      (error) => {
        if (current.current === creating) reportFailure(error, "connectModal.createEmbeddedWallet");
      }
    );
  }, [
    createEvmWallet,
    evmReady,
    privyModalOpen,
    reportFailure,
    request,
    setRequest,
    solana.createEmbeddedWallet,
    solana.ready,
    user,
  ]);

  useEffect(() => {
    if (!request || request !== current.current) return;
    if (request.step === "embedded" && user?.id !== request.userId) return;
    if (request.step === "embedded" && request.chain === "ethereum") {
      const wallet = wallets.find(
        (wallet) =>
          wallet.walletClientType === "privy" && wallet.address.toLowerCase() === request.address.toLowerCase()
      );
      if (wallet && evmReady && !privyModalOpen) commitEvmWallet(wallet, request.userId);
    } else if (request.step === "solana-external" || request.step === "embedded") {
      const candidates = solana.wallets.filter(
        ({ kind, address, walletId, signTransaction }) =>
          !!signTransaction &&
          address === request.address &&
          (request.step === "embedded" ? kind === "embedded" : kind === "external" && walletId === request.walletId)
      );
      if (privyModalOpen || !solana.ready || candidates.length !== 1) return;
      const { kind, address, walletId } = candidates[0];
      solana.rememberConnectedWallet({
        kind,
        address,
        walletId,
        userId: request.step === "embedded" ? request.userId : undefined,
      });
      finish();
    }
  }, [commitEvmWallet, evmReady, finish, privyModalOpen, request, solana, user?.id, wallets]);

  useEffect(() => {
    if (!request || privyModalOpen) return;
    const timeout = window.setTimeout(() => {
      if (current.current === request) reportFailure(new Error("Wallet connection timed out"), "connectModal.timeout");
    }, 15_000);
    return () => window.clearTimeout(timeout);
  }, [privyModalOpen, reportFailure, request]);

  const startConnect = useCallback(
    (target: EmbeddedWalletChain) => {
      const signedIn = Boolean(authenticated || user);
      const pendingLogout = isolated
        ? getPendingPrivyWalletLogout() ?? (signedIn ? logoutPrivyIfNoEmbeddedWallets(logout, user?.id) : undefined)
        : undefined;
      if (pendingLogout) {
        const reset = { step: "reset-privy", chain: target } as const;
        setRequest(reset);
        void pendingLogout.then(
          () => {
            if (current.current === reset) setRequest({ step: "wait-for-logout", chain: target });
          },
          (error) => {
            if (current.current === reset) reportFailure(error, "connectModal.logout");
          }
        );
        return;
      }

      if (signedIn) {
        const external = { step: "external", chain: target } as const;
        setRequest(external);
        try {
          if (!isolated) {
            connectWallet();
            return;
          }
          connectWallet({
            ...(target === "solana" ? { walletChainType: "solana-only", walletList: PRIVY_SOLANA_WALLET_LIST } : {}),
            description: user && (
              <PrivyEmbeddedWalletButton
                method={
                  lastLogin.current?.userId === user.id ? lastLogin.current.method : getEmbeddedWalletLoginMethod(user)
                }
                onClick={(event) => {
                  if (current.current !== external) return;
                  setRequest({ step: "resolve", chain: target, userId: user.id });
                  // Privy 3.35 has no public API to close its modal. Its dialog (Headless UI 1.7) closes on a
                  // bubbling Escape keydown; recheck this after a Privy upgrade.
                  event.currentTarget
                    .closest("#privy-dialog")
                    ?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
                }}
              />
            ),
          });
        } catch (error) {
          reportFailure(error, "connectModal.connectWallet");
        }
      } else if (isolated && target === "solana") {
        lastLogin.current = undefined;
        storePrivyWalletLogin("solana");
        setSolanaLogin(true);
        setRequest({ step: "start-solana", chain: target });
      } else {
        lastLogin.current = undefined;
        if (isolated) storePrivyWalletLogin("ethereum");
        setRequest({ step: "connect-or-create", chain: "ethereum" });
        try {
          connectOrCreateWallet();
        } catch (error) {
          reportFailure(error, "connectModal.connectOrCreateWallet");
        }
      }
    },
    [
      authenticated,
      connectOrCreateWallet,
      connectWallet,
      isolated,
      logout,
      reportFailure,
      setRequest,
      setSolanaLogin,
      user,
    ]
  );

  useEffect(() => {
    if (request !== current.current || !privyReady || !request || privyModalOpen) return;
    if (request.step === "wait-for-privy" || (request.step === "wait-for-logout" && !authenticated && !user)) {
      startConnect(request.chain);
    } else if (request.step === "start-solana" && solanaLogin) {
      if (authenticated || user) {
        startConnect("solana");
        return;
      }
      setRequest({ step: "connect-or-create", chain: "solana" });
      try {
        connectOrCreateWallet();
      } catch (error) {
        reportFailure(error, "connectModal.connectOrCreateWallet");
      }
    }
  }, [
    authenticated,
    connectOrCreateWallet,
    privyModalOpen,
    privyReady,
    reportFailure,
    request,
    setRequest,
    solanaLogin,
    startConnect,
    user,
  ]);

  const openConnectModal = useCallback(() => {
    if (current.current || privyModalOpen) return;
    if (privyReady) startConnect(chain);
    else setRequest({ step: "wait-for-privy", chain });
  }, [chain, privyModalOpen, privyReady, setRequest, startConnect]);

  const connectModalOpen = Boolean(request);
  useBlockAutoReload(connectModalOpen || privyModalOpen);

  const value = useMemo(() => ({ openConnectModal, connectModalOpen }), [connectModalOpen, openConnectModal]);

  return <ConnectModalContext.Provider value={value}>{children}</ConnectModalContext.Provider>;
}

export function useConnectModal() {
  return useContext(ConnectModalContext);
}

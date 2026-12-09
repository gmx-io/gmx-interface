import { PrivyProvider } from "@privy-io/react-auth";
import { type SetActiveWalletForWagmiType, WagmiProvider } from "@privy-io/wagmi";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { StyleSheetManager } from "styled-components";

import { colors } from "config/colors";
import { useTheme } from "context/ThemeContext/ThemeContext";
import type { startSolanaWallet } from "lib/solana/solanaWalletBootstrap";

import gmxLogo from "img/logo-icon.svg";

import { watchInjectedProviderAnnouncements } from "./announceInjectedProviders";
import {
  findSelectedEvmWallet,
  getEvmWalletSelection,
  subscribeEvmWalletSelection,
  watchEvmWalletSelection,
} from "./evmWalletSelection";
import { PRIVY_STYLIS_PLUGINS } from "./privyUiCompat";
import { getPrivyWalletLoginOnRedirect } from "./privyWalletLogin";
import { PrivyWalletLoginContext } from "./PrivyWalletLoginContext";
import { SolanaWalletSessionProvider } from "./solanaWalletSession";
import {
  getWagmiConfig,
  getWagmiInitialState,
  getSupportedChains,
  PRIVY_APP_ID,
  PRIVY_LOGIN_METHODS,
  PRIVY_SIGNATURE_REQUEST_TIMEOUTS,
  PRIVY_WALLET_LIST,
} from "./walletConfig";

const queryClient = new QueryClient();

const supportedChains = getSupportedChains();
const defaultChain = supportedChains[0];
const gmxLogoElement = <img src={gmxLogo} alt="GMX" width={100} />;

export default function WalletProvider({
  children,
  solanaWallet,
}: {
  children: React.ReactNode;
  solanaWallet?: ReturnType<typeof startSolanaWallet>;
}) {
  const { theme } = useTheme();
  const redirectChain = useRef(solanaWallet ? getPrivyWalletLoginOnRedirect() : undefined).current;
  const [solanaLogin, setSolanaLogin] = useState(redirectChain === "solana");
  const loginContext = useMemo(() => ({ redirectChain, solanaLogin, setSolanaLogin }), [redirectChain, solanaLogin]);
  const evmSelection = useSyncExternalStore(
    subscribeEvmWalletSelection,
    solanaWallet ? getEvmWalletSelection : () => undefined
  );
  const selectForWagmi = useMemo<SetActiveWalletForWagmiType>(
    () =>
      ({ wallets, user }) =>
        findSelectedEvmWallet({ selection: evmSelection, wallets, user }),
    [evmSelection]
  );

  useEffect(() => watchInjectedProviderAnnouncements(), []);
  useEffect(() => {
    if (solanaWallet) return watchEvmWalletSelection(getWagmiConfig());
  }, [solanaWallet]);

  const privyConfig = useMemo(
    () => ({
      appearance: {
        theme,
        accentColor: colors.blue[600][theme] as `#${string}`,
        logo: gmxLogoElement,
        walletChainType: solanaLogin ? ("solana-only" as const) : ("ethereum-only" as const),
        walletList: solanaLogin && solanaWallet ? solanaWallet.walletList : [...PRIVY_WALLET_LIST],
        showWalletLoginFirst: true,
      },
      loginMethods: [...PRIVY_LOGIN_METHODS],
      defaultChain,
      supportedChains: [...supportedChains],
      externalWallets: {
        signatureRequestTimeouts: PRIVY_SIGNATURE_REQUEST_TIMEOUTS,
        ...(solanaWallet ? { solana: { connectors: solanaWallet.connectors } } : {}),
      },
      embeddedWallets: {
        ethereum: {
          createOnLogin: solanaLogin ? ("off" as const) : ("users-without-wallets" as const),
        },
        solana: { createOnLogin: "off" as const },
      },
      ...(solanaWallet ? { solana: { rpcs: solanaWallet.rpcs } } : {}),
    }),
    [theme, solanaWallet, solanaLogin]
  );

  return (
    <StyleSheetManager stylisPlugins={PRIVY_STYLIS_PLUGINS}>
      <PrivyProvider appId={PRIVY_APP_ID} config={privyConfig}>
        <QueryClientProvider client={queryClient}>
          <WagmiProvider
            config={getWagmiConfig()}
            initialState={getWagmiInitialState()}
            setActiveWalletForWagmi={solanaWallet ? selectForWagmi : undefined}
          >
            <PrivyWalletLoginContext.Provider value={loginContext}>
              <SolanaWalletSessionProvider
                enabled={solanaWallet !== undefined}
                rememberedWalletId={solanaWallet?.rememberedWalletId}
              >
                {children}
              </SolanaWalletSessionProvider>
            </PrivyWalletLoginContext.Provider>
          </WagmiProvider>
        </QueryClientProvider>
      </PrivyProvider>
    </StyleSheetManager>
  );
}

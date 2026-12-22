import { useEffect, useState } from "react";
import { useConfig } from "wagmi";

import { getAnnouncedProviders } from "./announceInjectedProviders";
import { getIsMetamaskMobileUserAgent } from "./useIsMetamaskMobile";

type InjectedProvider = { request?: (args: { method: string }) => Promise<unknown>; providers?: InjectedProvider[] };

// how long Privy waits for a wallet injected after the page started
const LATE_WALLET_WAIT_MS = 3_000;
// Privy may fail to load or never try: past this, a wallet that hasn't connected is not waited for
const AUTO_CONNECT_MAX_WAIT_MS = 10_000;
// shared by the whole page, so a menu mounted later neither asks the wallet again nor starts its own wait
let injectedAccountCheck: Promise<boolean> | undefined;
let hasInjectedAccount: boolean | undefined;
let autoConnectDeadline: number | undefined;
let isAutoConnectOver = false;

async function hasApprovedAccount(provider: InjectedProvider): Promise<boolean> {
  try {
    const accounts = await provider.request?.({ method: "eth_accounts" });
    return Array.isArray(accounts) && accounts.length > 0;
  } catch {
    return false;
  }
}

// eth_accounts never prompts: it lists the accounts that already approved the site, and those Privy connects on load.
// The wallets are the ones Privy looks at: announced through EIP-6963, in window.ethereum.providers, and window.ethereum.
// One that doesn't answer is waited for until the overall cap, as Privy waits for it too
function askInjectedProviders(): Promise<boolean> {
  const ethereum: InjectedProvider | undefined = window.ethereum;
  const legacyProviders = Array.isArray(ethereum?.providers) ? ethereum.providers : [];
  const providers = new Set<InjectedProvider | undefined>([
    ...getAnnouncedProviders().map(({ provider }) => provider),
    ...legacyProviders,
    ethereum,
  ]);
  const answers = Array.from(providers)
    .filter((provider): provider is InjectedProvider => Boolean(provider?.request))
    .map(hasApprovedAccount);

  return Promise.all(answers).then((results) => results.includes(true));
}

// MetaMask's in-app browser can inject its wallet after the page started, and Privy waits for it. Other visitors
// without window.ethereum aren't held back for it
function checkInjectedAccount(): Promise<boolean> {
  if (window.ethereum || !getIsMetamaskMobileUserAgent()) {
    return askInjectedProviders();
  }

  return new Promise((resolve) => {
    let isAsked = false;
    const ask = () => {
      if (isAsked) return;
      isAsked = true;
      window.removeEventListener("ethereum#initialized", ask);
      void askInjectedProviders().then(resolve);
    };
    window.addEventListener("ethereum#initialized", ask, { once: true });
    setTimeout(ask, LATE_WALLET_WAIT_MS);
  });
}

/**
 * Whether Privy may still connect a wallet on its own. With no saved wagmi session useIsWalletInitializing reports no
 * wallet at once, while Privy connects an injected wallet that already approved the site a few seconds later.
 */
export function useIsWalletAutoConnecting(isNeeded: boolean): boolean {
  const config = useConfig();
  const [hasAccount, setHasAccount] = useState(hasInjectedAccount);
  const [isOver, setIsOver] = useState(isAutoConnectOver);

  useEffect(() => {
    if (!isNeeded || hasAccount !== undefined) return;

    let isActive = true;
    if (!injectedAccountCheck) {
      injectedAccountCheck = checkInjectedAccount().then((result) => (hasInjectedAccount = result));
    }
    void injectedAccountCheck.then((result) => isActive && setHasAccount(result));

    return () => {
      isActive = false;
    };
  }, [hasAccount, isNeeded]);

  useEffect(() => {
    if (isOver) return;

    const finish = () => {
      isAutoConnectOver = true;
      setIsOver(true);
    };
    if (config.state.status === "connected") {
      finish();
      return;
    }
    if (autoConnectDeadline === undefined) {
      autoConnectDeadline = Date.now() + AUTO_CONNECT_MAX_WAIT_MS;
    }
    const timer = setTimeout(finish, autoConnectDeadline - Date.now());
    // Privy reconnects with no connectors until it lists a wallet, and keeps listing one disconnected on purpose,
    // so the end of the first attempt with connectors counts, not its result
    const unsubscribe = config.subscribe(
      (state) => state.status,
      (status, prevStatus) => {
        if ((prevStatus === "connecting" || prevStatus === "reconnecting") && config.connectors.length > 0) finish();
      }
    );

    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [config, isOver]);

  // undefined: the wallets haven't answered yet
  return isNeeded && !isOver && hasAccount !== false;
}

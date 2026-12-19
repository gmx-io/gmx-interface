import { useEffect, useState } from "react";
import { useConfig } from "wagmi";

import { getAnnouncedProviders } from "./announceInjectedProviders";

type InjectedProvider = { request?: (args: { method: string }) => Promise<unknown> };

// right after the browser starts MetaMask takes a few seconds to answer
const INJECTED_ACCOUNTS_TIMEOUT_MS = 3_000;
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
// With two wallets installed only one of them is window.ethereum, so every announced one is asked too
function checkInjectedAccount(): Promise<boolean> {
  const providers = new Set<InjectedProvider | undefined>([
    window.ethereum,
    ...getAnnouncedProviders().map(({ provider }) => provider),
  ]);
  const answers = Array.from(providers)
    .filter((provider): provider is InjectedProvider => Boolean(provider?.request))
    .map(hasApprovedAccount);

  return new Promise((resolve) => {
    setTimeout(() => resolve(false), INJECTED_ACCOUNTS_TIMEOUT_MS);
    answers.forEach((answer) => void answer.then((hasAccount) => hasAccount && resolve(true)));
    void Promise.all(answers).then((results) => resolve(results.includes(true)));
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

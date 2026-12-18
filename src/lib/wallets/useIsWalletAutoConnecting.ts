import { usePrivy, useWallets } from "@privy-io/react-auth";
import { useEffect, useState } from "react";
import { useConfig } from "wagmi";

type InjectedProvider = { request?: (args: { method: string }) => Promise<unknown> };

const INJECTED_ACCOUNTS_TIMEOUT_MS = 1_000;
// Privy may fail to load or never try: past this, a wallet that hasn't connected is not waited for
const AUTO_CONNECT_MAX_WAIT_MS = 10_000;
// shared by the whole page, so a menu mounted later neither asks the wallet again nor starts its own wait
let injectedAccountCheck: Promise<boolean> | undefined;
let hasInjectedAccount: boolean | undefined;
let autoConnectDeadline: number | undefined;
let isAutoConnectOver = false;

// eth_accounts never prompts: it lists the accounts that already approved the site, and those Privy connects on load
function checkInjectedAccount(): Promise<boolean> {
  const provider: InjectedProvider | undefined = window.ethereum;

  if (!provider?.request) {
    return Promise.resolve(false);
  }

  const accounts = provider.request({ method: "eth_accounts" }).then(
    (result) => Array.isArray(result) && result.length > 0,
    () => false
  );
  const timeout = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), INJECTED_ACCOUNTS_TIMEOUT_MS));

  return Promise.race([accounts, timeout]);
}

/**
 * Whether Privy may still connect a wallet on its own. With no saved wagmi session useIsWalletInitializing reports no
 * wallet at once, while Privy connects an injected wallet that already approved the site a few seconds later.
 */
export function useIsWalletAutoConnecting(isNeeded: boolean): boolean {
  const config = useConfig();
  const { ready: isPrivyReady } = usePrivy();
  const { ready: isWalletsReady, wallets } = useWallets();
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
    if (autoConnectDeadline === undefined) {
      autoConnectDeadline = Date.now() + AUTO_CONNECT_MAX_WAIT_MS;
    }
    const timer = setTimeout(finish, autoConnectDeadline - Date.now());
    // Privy keeps listing a wallet disconnected on purpose, so the end of the first attempt counts, not its result
    const unsubscribe = config.subscribe(
      (state) => state.status,
      (status, prevStatus) => {
        if (prevStatus === "connecting" || prevStatus === "reconnecting") finish();
      }
    );

    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [config, isOver]);

  if (!isNeeded || hasAccount === false) {
    return false;
  }

  // undefined: the wallet hasn't answered yet, which takes a few milliseconds
  return hasAccount === undefined || (!isOver && (!isPrivyReady || !isWalletsReady || wallets.length > 0));
}

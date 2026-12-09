import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const OWNER = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";

// The session is module state; each test gets fresh copies of it and of the network selection it reads.
async function load() {
  vi.resetModules();
  const { setAbFlagEnabled } = await import("config/ab");
  setAbFlagEnabled("solanaNetwork", true);
  const network = await import("config/solanaNetwork");
  const session = await import("lib/wallets/activeSolanaSession");
  return { ...network, ...session };
}

function switchNetwork(setIsSolanaNetworkSelected: (isSelected: boolean) => void, isSolana: boolean) {
  setIsSolanaNetworkSelected(isSolana);
  document.dispatchEvent(new CustomEvent("networkChange", { detail: { chainId: 0 } }));
}

const signTransaction = vi.fn();

describe("activeSolanaSession", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(async () => {
    const { solanaActiveSession } = await import("lib/wallets/activeSolanaSession");
    solanaActiveSession.publishWallet(undefined);
    localStorage.clear();
  });

  it("renews the session on a network switch and back while a wallet is connected", async () => {
    const { setIsSolanaNetworkSelected, solanaActiveSession } = await load();
    setIsSolanaNetworkSelected(true);
    solanaActiveSession.publishWallet({ address: OWNER, signTransaction, selection: undefined });
    const first = solanaActiveSession.getSession();
    expect(first).toEqual({ owner: OWNER });

    switchNetwork(setIsSolanaNetworkSelected, false);
    expect(solanaActiveSession.getSession()).toBeUndefined();

    switchNetwork(setIsSolanaNetworkSelected, true);
    const second = solanaActiveSession.getSession();
    expect(second).toEqual({ owner: OWNER });
    expect(second).not.toBe(first);
  });

  it("ignores network changes without a wallet and reads the current network on reconnect", async () => {
    const { setIsSolanaNetworkSelected, solanaActiveSession } = await load();
    setIsSolanaNetworkSelected(true);
    solanaActiveSession.publishWallet({ address: OWNER, signTransaction, selection: undefined });
    solanaActiveSession.publishWallet(undefined);

    const listener = vi.fn();
    const unsubscribe = solanaActiveSession.subscribe(listener);
    switchNetwork(setIsSolanaNetworkSelected, false);
    switchNetwork(setIsSolanaNetworkSelected, true);
    expect(listener).not.toHaveBeenCalled();

    setIsSolanaNetworkSelected(false);
    solanaActiveSession.publishWallet({ address: OWNER, signTransaction, selection: undefined });
    expect(solanaActiveSession.getSession()).toBeUndefined();

    switchNetwork(setIsSolanaNetworkSelected, true);
    expect(solanaActiveSession.getSession()).toEqual({ owner: OWNER });
    unsubscribe();
  });
});

import type { ConnectedWallet, User } from "@privy-io/react-auth";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SOLANA_WALLET_LOCAL_STORAGE_KEY } from "config/localStorage";
import { findSelectedEvmWallet, getEvmWalletSelection, saveEvmWalletSelection } from "lib/wallets/evmWalletSelection";
import { getPrivyWagmiConnectorId } from "lib/wallets/privyWagmi";
import {
  type SolanaConnectedWallet,
  SolanaWalletSessionProvider,
  useSolanaWalletSession,
} from "lib/wallets/solanaWalletSession";

const mocks = vi.hoisted(() => ({
  wallets: [] as SolanaConnectedWallet[],
  syncMounted: false,
  authenticated: true,
  logout: vi.fn<() => Promise<void>>(),
}));

vi.mock("@privy-io/react-auth", () => ({
  usePrivy: () => ({
    authenticated: mocks.authenticated,
    user: mocks.authenticated ? { id: "privy-user" } : null,
    logout: mocks.logout,
  }),
}));
vi.mock("@privy-io/react-auth/solana", () => ({ useCreateWallet: () => ({ createWallet: vi.fn() }) }));

vi.mock("lib/solana/SolanaWalletSessionSync", () => ({
  default: function SolanaWalletSessionSyncMock({
    onChange,
  }: {
    onChange: (update: { ready: boolean; wallets: SolanaConnectedWallet[] }) => void;
  }) {
    useEffect(() => {
      onChange({ ready: true, wallets: mocks.wallets });
      mocks.syncMounted = true;
    }, [onChange]);
    return null;
  },
}));

function createWallet(address: string, walletId: string): SolanaConnectedWallet {
  return { address, walletId, kind: walletId === "Privy" ? "embedded" : "external", signTransaction: undefined };
}

async function setup() {
  let session!: ReturnType<typeof useSolanaWalletSession>;

  function TestComponent() {
    session = useSolanaWalletSession();
    return null;
  }

  // The sync component loads with React.lazy; let it resolve inside act.
  await act(async () => {
    render(
      <SolanaWalletSessionProvider enabled>
        <TestComponent />
      </SolanaWalletSessionProvider>
    );
    await import("lib/solana/SolanaWalletSessionState");
  });

  return () => session;
}

describe("SolanaWalletSessionProvider", () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.syncMounted = false;
    mocks.authenticated = true;
    mocks.logout.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
  });

  it("ignores Solana accounts that were not connected through the Solana flow", async () => {
    mocks.wallets = [createWallet("MetaMaskSolana111", "MetaMask"), createWallet("Embedded111", "Privy")];
    const getSession = await setup();

    await waitFor(() => expect(mocks.syncMounted).toBe(true));

    expect(getSession().address).toBeUndefined();
  });

  it("restores the connected wallet and forgets it after a disconnect", async () => {
    const phantom = createWallet("Phantom111", "Phantom");
    mocks.wallets = [createWallet("MetaMaskSolana111", "MetaMask"), phantom];
    localStorage.setItem(SOLANA_WALLET_LOCAL_STORAGE_KEY, JSON.stringify({ walletId: "Phantom" }));
    const getSession = await setup();

    await waitFor(() => expect(getSession().address).toBe("Phantom111"));

    await act(async () => {
      await getSession().disconnect?.();
    });

    expect(getSession().address).toBeUndefined();
    const stored = localStorage.getItem(SOLANA_WALLET_LOCAL_STORAGE_KEY);
    expect(JSON.parse(stored ?? "{}")).toEqual({});
  });

  it("ends Privy immediately after Solana disconnects unless EVM still uses an embedded wallet TRD-210", async () => {
    const embedded = createWallet("Embedded111", "Privy");
    const evm = { connectorId: "io.privy.wallet", address: "0x0000000000000000000000000000000000000001" };
    mocks.wallets = [embedded];
    mocks.logout.mockImplementation(async () => {
      expect(JSON.parse(localStorage.getItem(SOLANA_WALLET_LOCAL_STORAGE_KEY) ?? "{}")).toEqual({});
      mocks.authenticated = false;
    });
    for (const { selection, keepsPrivy } of [
      { selection: evm, keepsPrivy: true },
      { selection: { ...evm, userId: "privy-user" }, keepsPrivy: true },
      { selection: { ...evm, userId: "other-user" }, keepsPrivy: false },
      { selection: { ...evm, connectorId: "io.metamask" }, keepsPrivy: false },
      { selection: false as const, keepsPrivy: false },
    ]) {
      mocks.authenticated = true;
      saveEvmWalletSelection(selection);
      localStorage.setItem(
        SOLANA_WALLET_LOCAL_STORAGE_KEY,
        JSON.stringify({ selection: { ...embedded, userId: "privy-user" } })
      );
      const getSession = await setup();
      await waitFor(() => expect(getSession().address).toBe(embedded.address));
      await act(async () => getSession().disconnect?.());

      expect(getSession().address).toBeUndefined();
      expect(getEvmWalletSelection()).toBe(selection);
      expect(mocks.authenticated).toBe(keepsPrivy);
      cleanup();
    }
  });

  it("restores the selected wallet independently across all nine EVM and Solana combinations TRD-210", async () => {
    const kinds = ["disconnected", "external", "embedded"] as const;
    const user = { id: "privy-user" } as User;
    const evmWallets = {
      external: {
        address: "0x0000000000000000000000000000000000000001",
        meta: { id: "app.phantom" },
        walletClientType: "phantom",
      } as ConnectedWallet,
      embedded: {
        address: "0x0000000000000000000000000000000000000002",
        meta: { id: "io.privy.wallet" },
        walletClientType: "privy",
      } as ConnectedWallet,
      disconnected: undefined,
    };
    const solanaWallets = {
      external: createWallet("Phantom111", "Phantom"),
      embedded: createWallet("Embedded111", "Privy"),
      disconnected: undefined,
    };
    mocks.wallets = [solanaWallets.external, solanaWallets.embedded];

    for (const evm of kinds) {
      for (const solana of kinds) {
        const evmWallet = evmWallets[evm];
        const solanaWallet = solanaWallets[solana];
        const selection = evmWallet
          ? {
              connectorId: getPrivyWagmiConnectorId(evmWallet),
              address: evmWallet.address,
              userId: evm === "embedded" ? user.id : undefined,
            }
          : (false as const);
        const candidates = { wallets: [evmWallets.external, evmWallets.embedded], user };
        if (solanaWallet) {
          localStorage.setItem(
            SOLANA_WALLET_LOCAL_STORAGE_KEY,
            JSON.stringify({ selection: { ...solanaWallet, userId: solana === "embedded" ? user.id : undefined } })
          );
        }

        const getSession = await setup();
        await waitFor(() => expect(getSession().ready).toBe(true));
        expect(getSession().address, `${evm} / ${solana}`).toBe(solanaWallet?.address);
        expect(findSelectedEvmWallet({ ...candidates, selection })).toBe(evmWallet);
        expect(findSelectedEvmWallet({ ...candidates, selection: false })).toBeUndefined();
        expect(getSession().address).toBe(solanaWallet?.address);

        await act(async () => getSession().disconnect?.());
        expect(getSession().address).toBeUndefined();
        expect(findSelectedEvmWallet({ ...candidates, selection })).toBe(evmWallet);
        cleanup();
        localStorage.removeItem(SOLANA_WALLET_LOCAL_STORAGE_KEY);
      }
    }
  });
});

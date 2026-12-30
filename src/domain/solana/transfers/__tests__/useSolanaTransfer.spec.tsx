import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SOLANA_NETWORK_ID } from "config/chains";
import { NATIVE_TOKEN_ADDRESS } from "sdk/configs/tokens";

import type { SolanaTransferRecord, SolanaTransferToken } from "../types";

const mocks = vi.hoisted(() => ({
  prepareSolanaTransfer: vi.fn(),
  sendSolanaTransfer: vi.fn(),
  trackSolanaTransfer: vi.fn(),
  signTransaction: vi.fn(),
  walletAddress: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU",
}));

vi.mock("config/ab", () => ({ getIsSolanaNetworkEnabled: () => true }));
vi.mock("config/solanaNetwork", () => ({ getIsSolanaNetworkSelected: () => true }));
vi.mock("lib/chains", () => ({ useChainId: () => ({ networkId: SOLANA_NETWORK_ID }) }));
vi.mock("lib/wallets/solanaWalletSession", () => ({
  useSolanaWalletSession: () => ({
    address: mocks.walletAddress,
    signTransaction: mocks.signTransaction,
  }),
}));
vi.mock("lib/solana/transfer", () => ({
  prepareSolanaTransfer: mocks.prepareSolanaTransfer,
  sendSolanaTransfer: mocks.sendSolanaTransfer,
}));
vi.mock("../solanaTransferTracker", () => ({
  trackSolanaTransfer: mocks.trackSolanaTransfer,
}));

const owner = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const recipient = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const signatureA = "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW";
const signatureB =
  "4hXTCkRzt9WyecNzV1XPgCDfGAZzQKNxLXgynz5QDuWWPSAZBZSHptvWRL3BjCvzUXRdKvHL2b7yGrRQcWyaqsaBCncVG7BFggS8wuuQpbPAwvDP6UsbU1wzbZegCqHoaMf";

const solToken: SolanaTransferToken = {
  address: NATIVE_TOKEN_ADDRESS,
  symbol: "SOL",
  decimals: 9,
  isNative: true,
};

function submittedRecord(signature: string): SolanaTransferRecord {
  return {
    owner,
    status: "submitted",
    signature,
    recipient,
    tokenAddress: solToken.address,
    tokenSymbol: solToken.symbol,
    tokenDecimals: solToken.decimals,
    amount: 1_000_000_000n,
    lastValidBlockHeight: 100n,
    submittedAt: 1,
    isDelayed: false,
  };
}

async function loadTransferModules() {
  vi.resetModules();
  const [{ solanaActiveSession }, storeModule, transferModule] = await Promise.all([
    import("lib/wallets/activeSolanaSession"),
    import("../solanaTransferStore"),
    import("../useSolanaTransfer"),
  ]);
  solanaActiveSession.publishWallet({
    address: mocks.walletAddress,
    signTransaction: mocks.signTransaction,
  });
  return { ...storeModule, ...transferModule };
}

describe("useSolanaTransfer TRD-213", () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.prepareSolanaTransfer.mockReset();
    mocks.sendSolanaTransfer.mockReset();
    mocks.trackSolanaTransfer.mockReset();
    mocks.signTransaction.mockReset();
    mocks.prepareSolanaTransfer.mockResolvedValue({
      owner,
      recipient,
      token: solToken,
      amount: 1_000_000_000n,
      networkFee: 5_000n,
      rentLamports: 0n,
      createsTokenAccount: false,
      lastValidBlockHeight: 100n,
      blockhashSlot: 1n,
      bytes: new Uint8Array([1]),
    });
  });

  afterEach(() => {
    cleanup();
  });

  it.each(["resolve", "ambiguous-error"] as const)(
    "persists once in onBeforeBroadcast so a late %s for A never overwrites B",
    async (outcome) => {
      const { SolanaTransferStore, useSolanaTransferSender } = await loadTransferModules();

      let finishSend: () => void = () => undefined;
      mocks.sendSolanaTransfer.mockImplementation(
        ({ onBeforeBroadcast }: { onBeforeBroadcast: (sig: string) => void }) => {
          onBeforeBroadcast(signatureA);
          return new Promise<{ signature: string }>((resolve, reject) => {
            finishSend = () => {
              if (outcome === "resolve") {
                resolve({ signature: signatureA });
              } else {
                const error = Object.assign(new Error("RPC timeout"), { signature: signatureA });
                reject(error);
              }
            };
          });
        }
      );

      let sender!: ReturnType<typeof useSolanaTransferSender>;
      function Harness() {
        sender = useSolanaTransferSender();
        return null;
      }
      render(<Harness />);

      let sendPromise!: Promise<SolanaTransferRecord>;
      await act(async () => {
        sendPromise = sender.send({ recipient, token: solToken, amount: 1_000_000_000n });
        await Promise.resolve();
      });

      // A second tab sees A persisted, confirms A, and submits B for the same wallet.
      const tab2 = new SolanaTransferStore();
      expect(tab2.getPending(owner)?.signature).toBe(signatureA);
      expect(tab2.resolveSubmitted(owner, signatureA, { status: "confirmed" })?.status).toBe("confirmed");
      tab2.submitted(owner, submittedRecord(signatureB));

      // Tab 1 finally receives the late RPC response for A.
      await act(async () => {
        finishSend();
        if (outcome === "resolve") {
          await sendPromise;
        } else {
          await expect(sendPromise).rejects.toThrow("RPC timeout");
        }
      });

      // Reloading must still recover B, never A.
      expect(new SolanaTransferStore().getPending(owner)?.signature).toBe(signatureB);
      expect(mocks.trackSolanaTransfer).toHaveBeenCalledWith(expect.objectContaining({ signature: signatureA }));
    }
  );

  it("keeps both pending records and tracks both transfers when two tabs start sends concurrently", async () => {
    const tab1Module = await loadTransferModules();
    const tab2Module = await loadTransferModules();
    const { SolanaTransferStore } = tab2Module;

    type PendingSend = {
      broadcast: (signature: string) => void;
      resolve: (signature: string) => void;
    };
    const sends: PendingSend[] = [];
    mocks.sendSolanaTransfer.mockImplementation(
      ({ onBeforeBroadcast }: { onBeforeBroadcast: (sig: string) => void }) =>
        new Promise<{ signature: string }>((resolve) => {
          sends.push({
            broadcast: onBeforeBroadcast,
            resolve: (signature) => resolve({ signature }),
          });
        })
    );

    let sender1!: ReturnType<typeof tab1Module.useSolanaTransferSender>;
    let sender2!: ReturnType<typeof tab2Module.useSolanaTransferSender>;
    function Tab1Harness() {
      sender1 = tab1Module.useSolanaTransferSender();
      return null;
    }
    function Tab2Harness() {
      sender2 = tab2Module.useSolanaTransferSender();
      return null;
    }
    render(
      <>
        <Tab1Harness />
        <Tab2Harness />
      </>
    );

    // Both tabs pass the initial pending check before either reaches broadcast.
    let sendPromise1!: Promise<SolanaTransferRecord>;
    let sendPromise2!: Promise<SolanaTransferRecord>;
    await act(async () => {
      sendPromise1 = sender1.send({ recipient, token: solToken, amount: 1_000_000_000n });
      sendPromise2 = sender2.send({ recipient, token: solToken, amount: 2_000_000_000n });
      await Promise.resolve();
    });
    expect(sends).toHaveLength(2);

    // Tab 1 broadcasts A, then Tab 2 broadcasts B; B must not overwrite A in storage.
    await act(async () => {
      sends[0].broadcast(signatureA);
      sends[1].broadcast(signatureB);
      sends[0].resolve(signatureA);
      sends[1].resolve(signatureB);
      await Promise.all([sendPromise1, sendPromise2]);
    });

    const reloaded = new SolanaTransferStore();
    expect(localStorage.length).toBe(2);
    expect(reloaded.getPendingList(owner).map((record) => record.signature)).toEqual(
      expect.arrayContaining([signatureA, signatureB])
    );
    expect(reloaded.getPendingList(owner)).toHaveLength(2);
    expect(mocks.trackSolanaTransfer).toHaveBeenCalledWith(expect.objectContaining({ signature: signatureA }));
    expect(mocks.trackSolanaTransfer).toHaveBeenCalledWith(expect.objectContaining({ signature: signatureB }));

    // Settling B removes only B's key and leaves A tracked; settling A clears the remaining key.
    expect(reloaded.resolveSubmitted(owner, signatureB, { status: "confirmed" })?.signature).toBe(signatureB);
    expect(localStorage.length).toBe(1);
    expect(new SolanaTransferStore().getPendingList(owner).map((record) => record.signature)).toEqual([signatureA]);

    expect(reloaded.resolveSubmitted(owner, signatureA, { status: "confirmed" })?.signature).toBe(signatureA);
    expect(localStorage.length).toBe(0);
    expect(new SolanaTransferStore().getPending(owner)).toBeUndefined();
  });

  it("keeps useSolanaTransferStatus read-only without starting tracking", async () => {
    vi.resetModules();
    const { solanaTransferStore } = await import("../solanaTransferStore");
    const { useSolanaTransferStatus } = await import("../useSolanaTransfer");

    solanaTransferStore.submitted(owner, submittedRecord(signatureA));
    let status: SolanaTransferRecord | undefined;
    function Harness() {
      status = useSolanaTransferStatus(owner);
      return null;
    }
    render(<Harness />);

    expect(status?.signature).toBe(signatureA);
    expect(mocks.trackSolanaTransfer).not.toHaveBeenCalled();
  });

  it("stops reporting transfer A as pending once A confirms and B is submitted TRD-210", async () => {
    const { solanaTransferStore, useSolanaTransferSender } = await loadTransferModules();

    let isPendingA!: () => boolean;
    mocks.sendSolanaTransfer.mockImplementationOnce(
      ({ onBeforeBroadcast, isPending }: { onBeforeBroadcast: (sig: string) => void; isPending: () => boolean }) => {
        onBeforeBroadcast(signatureA);
        isPendingA = isPending;
        return Promise.resolve({ signature: signatureA });
      }
    );

    let sender!: ReturnType<typeof useSolanaTransferSender>;
    function Harness() {
      sender = useSolanaTransferSender();
      return null;
    }
    render(<Harness />);

    await act(async () => {
      await sender.send({ recipient, token: solToken, amount: 1_000_000_000n });
    });

    expect(isPendingA()).toBe(true);

    solanaTransferStore.resolveSubmitted(owner, signatureA, { status: "confirmed" });
    solanaTransferStore.submitted(owner, submittedRecord(signatureB));

    expect(isPendingA()).toBe(false);
  });
});

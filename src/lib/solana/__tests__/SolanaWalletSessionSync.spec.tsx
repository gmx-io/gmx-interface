import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import type { SolanaWalletList } from "lib/wallets/solanaWalletSession";

import SolanaWalletSessionSync from "../SolanaWalletSessionSync";

const signOnly = "solana:signTransaction";
const signAndSend = "solana:signAndSendTransaction";
const mainnet = "solana:mainnet";
function connected(
  name: string,
  method: string,
  versions: readonly (0 | "legacy")[],
  accountMethod: string,
  chain: string
) {
  return {
    address: "selected",
    standardWallet: {
      name,
      features: {
        [method]: {
          [method === signOnly ? "signTransaction" : "signAndSendTransaction"]: vi.fn(),
          supportedTransactionVersions: versions,
        },
      },
      accounts: [
        { address: "other", features: [signOnly], chains: [mainnet] },
        { address: "selected", features: [accountMethod], chains: [chain] },
      ],
    },
  };
}
const state = vi.hoisted(() => ({ wallets: [] as unknown[], standardWallets: [], sign: vi.fn() }));
vi.mock("@privy-io/react-auth/solana", () => ({
  useWallets: () => ({ wallets: state.wallets, ready: true }),
  useStandardWallets: () => ({ wallets: state.standardWallets, ready: true }),
  useSignTransaction: () => ({ signTransaction: (...args: unknown[]) => state.sign(...args) }),
}));
afterEach(() => {
  cleanup();
  state.wallets = [];
  state.sign.mockReset();
});
it("does not republish the session when Privy recreates its signing callback FESOL-56", () => {
  const onChange = vi.fn();
  const view = render(<SolanaWalletSessionSync externalWalletId={undefined} onChange={onChange} />);
  expect(onChange).toHaveBeenCalledTimes(1);
  view.rerender(<SolanaWalletSessionSync externalWalletId={undefined} onChange={onChange} />);
  expect(onChange).toHaveBeenCalledTimes(1);
});

it.each([
  ["send only", signAndSend, [0], signAndSend, mainnet, false],
  ["legacy only", signOnly, ["legacy"], signOnly, mainnet, false],
  ["account lacks sign-only", signOnly, [0], signAndSend, mainnet, false],
  ["account is devnet only", signOnly, [0], signOnly, "solana:devnet", false],
  ["external v0", signOnly, [0], signOnly, mainnet, true],
  ["Privy", signOnly, ["legacy", 0], signOnly, mainnet, true],
] as const)(
  "preserves the account and exposes only mainnet v0 sign-only: %s",
  async (name, method, versions, accountMethod, chain, supported) => {
    const wallet = connected(name, method, versions, accountMethod, chain);
    state.wallets = [wallet];
    const onChange = vi.fn<(update: SolanaWalletList) => void>();
    render(<SolanaWalletSessionSync externalWalletId={name} onChange={onChange} />);
    const result = onChange.mock.lastCall![0].wallets[0];
    expect(result.address).toBe("selected");
    if (!supported) {
      expect(result.signTransaction).toBeUndefined();
      expect(result.signAllTransactions).toBeUndefined();
      return;
    }

    const transaction = Uint8Array.of(1);
    const signedTransaction = Uint8Array.of(2);
    state.sign.mockResolvedValue({ signedTransaction });
    expect(await result.signTransaction!(transaction)).toEqual(signedTransaction);
    expect(state.sign).toHaveBeenCalledWith({ transaction, wallet, chain: mainnet });

    const secondTransaction = Uint8Array.of(3);
    const secondSigned = Uint8Array.of(4);
    const featureSign = wallet.standardWallet.features[signOnly]!.signTransaction as ReturnType<typeof vi.fn>;
    featureSign.mockResolvedValue([{ signedTransaction }, { signedTransaction: secondSigned }]);
    expect(await result.signAllTransactions!([transaction, secondTransaction])).toEqual([
      signedTransaction,
      secondSigned,
    ]);
    expect(featureSign).toHaveBeenCalledTimes(1);
    expect(featureSign).toHaveBeenCalledWith(
      { account: wallet.standardWallet.accounts[1], transaction, chain: mainnet },
      { account: wallet.standardWallet.accounts[1], transaction: secondTransaction, chain: mainnet }
    );

    wallet.standardWallet.accounts = [];
    await expect(result.signTransaction!(transaction)).rejects.toThrow("Switch to a wallet");
    await expect(result.signAllTransactions!([transaction, secondTransaction])).rejects.toThrow("Switch to a wallet");
    expect(state.sign).toHaveBeenCalledTimes(1);
    expect(featureSign).toHaveBeenCalledTimes(1);
  }
);

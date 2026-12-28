import {
  createClient,
  custom,
  parseSignature,
  serializeCompactSignature,
  serializeErc6492Signature,
  signatureToCompactSignature,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { expect, it, vi } from "vitest";

import { ARBITRUM, SOURCE_BASE_MAINNET } from "config/chains";
import { createBridgeInTxn } from "domain/synthetics/markets/createBridgeInTxn";
import { createSourceChainDepositTxn } from "domain/synthetics/markets/createSourceChainDepositTxn";
import { createSourceChainGlvDepositTxn } from "domain/synthetics/markets/createSourceChainGlvDepositTxn";
import { createSourceChainGlvWithdrawalTxn } from "domain/synthetics/markets/createSourceChainGlvWithdrawalTxn";
import { createSourceChainWithdrawalTxn } from "domain/synthetics/markets/createSourceChainWithdrawalTxn";
import type { WalletSigner } from "lib/wallets";
import { detectWalletType, verifyWalletTypeBySignature } from "lib/wallets/walletType";

import { assertCrossChainDepositWallet } from "../assertCrossChainDepositWallet";

const EIP_7702_CODE = "0xef010063c0c19a282a1b52b07dd5a65b58948a07dae32b";
const SMART_WALLET_CODE = "0x363d3d373d3d363d7f360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";

const chain = vi.hoisted(() => ({ code: undefined as string | undefined, nonce: 0, latestNonce: 0, isDown: false }));

const walletSigns = vi.hoisted(() => vi.fn());

vi.mock("@wagmi/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@wagmi/core")>()),
  getConnectorClient: async (_config: unknown, { account }: { account: Address }) =>
    createClient({ account, transport: custom({ request: ({ params: [message] }) => walletSigns(message) }) }),
}));

vi.mock("lib/wallets/walletConfig", () => {
  const read = async <T>(value: T) => {
    if (chain.isDown) {
      throw new Error("RPC is unavailable");
    }
    return value;
  };

  return {
    getWagmiConfig: () => undefined,
    getPublicClientWithRpc: () => ({
      getBlockNumber: () => read(40_000_000n),
      getCode: () => read(chain.code),
      getTransactionCount: ({ blockNumber }: { blockNumber?: bigint }) =>
        read(blockNumber === undefined ? chain.latestNonce : chain.nonce),
    }),
  };
});

const createAccount = () => privateKeyToAccount(generatePrivateKey());

function canDeposit(signerAddress: string, account: string) {
  try {
    assertCrossChainDepositWallet({ address: signerAddress } as WalletSigner, account);
    return true;
  } catch {
    return false;
  }
}

it.each([
  { wallet: "regular wallet", code: undefined, nonce: 3, expected: true },
  { wallet: "regular wallet with EIP-7702 code", code: EIP_7702_CODE, nonce: 0, expected: true },
  { wallet: "smart wallet", code: SMART_WALLET_CODE, nonce: 1, expected: false },
  { wallet: "wallet without code and transactions", code: undefined, nonce: 0, expected: false },
  // a deployed contract has nonce 1, so code and nonce of different blocks look like a regular wallet
  { wallet: "smart wallet deployed between two reads", code: undefined, nonce: 0, latestNonce: 1, expected: false },
  { wallet: "wallet on a network that does not respond", code: undefined, nonce: 3, isDown: true, expected: false },
])("allows a cross-chain deposit from a $wallet: $expected", async ({ expected, ...state }) => {
  Object.assign(chain, { latestNonce: state.nonce, isDown: false }, state);
  const { address } = createAccount();

  await detectWalletType(address, SOURCE_BASE_MAINNET);

  expect(canDeposit(address, address)).toBe(expected);
  expect(canDeposit(createAccount().address, address)).toBe(false);
});

it.each([
  { signature: "its own signature", sign: (own: Hex) => own, expected: true },
  {
    signature: "its own compact signature",
    sign: (own: Hex) => serializeCompactSignature(signatureToCompactSignature(parseSignature(own))),
    expected: true,
  },
  {
    signature: "a smart wallet signature",
    sign: (_own: Hex, other: Hex) =>
      serializeErc6492Signature({ address: zeroAddress, data: zeroHash, signature: other }),
    expected: false,
  },
])("allows a cross-chain deposit after $signature: $expected", async ({ sign, expected }) => {
  Object.assign(chain, { code: undefined, nonce: 0, latestNonce: 0, isDown: false });
  const wallet = createAccount();
  const otherAccount = createAccount();

  walletSigns.mockImplementation(async (raw: Hex) =>
    sign(await wallet.signMessage({ message: { raw } }), await otherAccount.signMessage({ message: { raw } }))
  );

  await verifyWalletTypeBySignature(wallet.address);
  await detectWalletType(wallet.address, SOURCE_BASE_MAINNET);

  expect(canDeposit(wallet.address, wallet.address)).toBe(expected);
});

it.each([
  { signature: "a signature of another key", sign: (other: Hex) => other },
  {
    signature: "a compact signature of another key",
    sign: (other: Hex) => serializeCompactSignature(signatureToCompactSignature(parseSignature(other))),
  },
])("keeps deposits blocked until a valid retry after $signature", async ({ sign }) => {
  const wallet = createAccount();
  const other = createAccount();
  walletSigns.mockImplementationOnce(async (raw: Hex) => sign(await other.signMessage({ message: { raw } })));

  await expect(verifyWalletTypeBySignature(wallet.address)).rejects.toThrow();
  expect(canDeposit(wallet.address, wallet.address)).toBe(false);

  walletSigns.mockImplementationOnce((raw: Hex) => wallet.signMessage({ message: { raw } }));
  await verifyWalletTypeBySignature(wallet.address);
  expect(canDeposit(wallet.address, wallet.address)).toBe(true);
});

it.each([
  { action: "move GM", send: createBridgeInTxn },
  { action: "buy GM", send: createSourceChainDepositTxn },
  { action: "buy GLV", send: createSourceChainGlvDepositTxn },
  { action: "sell GM", send: createSourceChainWithdrawalTxn },
  { action: "sell GLV", send: createSourceChainGlvWithdrawalTxn },
])("does not $action from another network for an unverified wallet", async ({ send }) => {
  const { address } = createAccount();

  const transaction = (send as (params: object) => Promise<unknown>)({
    chainId: ARBITRUM,
    srcChainId: SOURCE_BASE_MAINNET,
    signer: { address },
    account: address,
    params: { minMarketTokens: 1n, minGlvTokens: 1n, addresses: { receiver: address } },
  });

  await expect(transaction).rejects.toThrow("needs a verified regular wallet");
});

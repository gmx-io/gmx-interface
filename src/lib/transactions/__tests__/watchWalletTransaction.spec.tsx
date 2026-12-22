import { i18n } from "@lingui/core";
import { act, cleanup, render, screen } from "@testing-library/react";
import { BrowserProvider, toQuantity } from "ethers";
import { toast, ToastContainer } from "react-toastify";
import { pad, TransactionReceiptNotFoundError, zeroHash, type Hash } from "viem";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import { helperToast, NOTICE_TOAST_CONTAINER_ID } from "lib/helperToast";
import { UncheckedJsonRpcSigner } from "lib/rpc/UncheckedJsonRpcSigner";

const EOA = "0x0000000000000000000000000000000000000001";
const MULTISIG = "0x0000000000000000000000000000000000000002";
const NEXT_HASH = pad("0x1");

const node = { receipt: "missing", nonce: 7, sentHash: zeroHash };
const client = {
  chain: { id: ARBITRUM },
  getCode: async ({ address }: { address: string }) => (address === MULTISIG ? "0x6080" : `0xef0100${EOA.slice(2)}`),
  getTransactionCount: async ({ address }: { address: string }) => (address === EOA ? node.nonce : 1),
  getTransactionReceipt: async ({ hash }: { hash: Hash }) => {
    if (node.receipt === "mined" || hash === NEXT_HASH) return { status: "success" };
    throw node.receipt === "missing" ? new TransactionReceiptNotFoundError({ hash }) : new Error("Failed to fetch");
  },
};

vi.mock("@wagmi/core", async (importOriginal) => ({ ...(await importOriginal<object>()), watchAccount: vi.fn() }));
vi.mock("lib/wallets/walletConfig", () => ({
  getWagmiConfig: vi.fn(),
  getPublicClientWithRpc: (chainId: number) => (chainId === ARBITRUM ? client : undefined),
}));

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const isReported = () => {
  const message = screen.queryByText("Transaction not found. Check your wallet.");
  return message !== null && !message.closest("[class*=exit]");
};

beforeEach(() => {
  vi.useFakeTimers();
  i18n.loadAndActivate({ locale: "en", messages: {} });
  Object.assign(node, { receipt: "missing", nonce: 7, sentHash: zeroHash });
  render(<ToastContainer containerId={NOTICE_TOAST_CONTAINER_ID} limit={1} />);
  render(<ToastContainer limit={1} />);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it.each([
  { name: "missing, then confirms late", at61s: true, later: { receipt: "mined" }, at63s: false },
  { name: "missing, then sped up", at61s: true, later: { nonce: 8 }, at63s: false },
  { name: "sped up early", early: { nonce: 8 }, at61s: false, at63s: false },
  { name: "missing, the next one confirms", early: { nonce: 8, sentHash: NEXT_HASH }, at61s: true, at63s: true },
  { name: "sped up, the next one confirms", early: { nonce: 9, sentHash: NEXT_HASH }, at61s: false, at63s: false },
  { name: "confirmed", early: { receipt: "mined" }, at61s: false, at63s: false },
  { name: "rpc outage", early: { receipt: "error" }, at61s: false, later: { receipt: "missing" }, at63s: true },
  { name: "queued in a multisig", account: MULTISIG, at61s: false, at63s: false },
])("TRD-396: reports only a missing transaction: $name", async ({ account = EOA, early, at61s, later, at63s }) => {
  act(() => helperToast.success("Order request sent", { autoClose: false, toastId: "order-status" }));
  const request = async ({ method }: { method: string }) =>
    method === "eth_chainId" ? toQuantity(ARBITRUM) : node.sentHash;
  const signer = new UncheckedJsonRpcSigner(new BrowserProvider({ request }, ARBITRUM), account);
  const send = () => signer.sendTransaction({ chainId: ARBITRUM, to: EOA, data: "0x" });
  send();

  await wait(20_000);
  Object.assign(node, early);
  if (node.sentHash === NEXT_HASH) send();
  await wait(39_900);
  expect(isReported()).toBe(false);
  await wait(1_100);
  expect(isReported()).toBe(at61s);

  Object.assign(node, later);
  await wait(2_000);
  expect(isReported()).toBe(at63s);
  expect(toast.isActive("order-status")).toBe(true);
});

import { i18n } from "@lingui/core";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { BrowserProvider, toQuantity } from "ethers";
import { toast, ToastContainer } from "react-toastify";
import { getAddress, stringToHex, TransactionNotFoundError, type Hash } from "viem";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import { helperToast, NOTICE_TOAST_CONTAINER_ID, WALLET_TRANSACTION_TOAST_CONTAINER_ID } from "lib/helperToast";
import { UncheckedJsonRpcSigner } from "lib/rpc/UncheckedJsonRpcSigner";
import { sendExpressTransaction, type ExpressTxnData } from "lib/transactions/sendExpressTransaction";

const EOA = "0x00000000000000000000000000000000000000aa";
const MULTISIG = "0x0000000000000000000000000000000000000002";
const ROUTER = "0x00000000000000000000000000000000000000ee";
const NOT_FOUND = "Transaction not found. Check your wallet.";
const PREVIOUS = "Previous transaction not found. Check your wallet.";
const PENDING =
  "Your wallet hasn't confirmed the transaction yet. Check its status in your wallet before trying again, so it isn't sent twice.";
const PREVIOUS_PENDING = PENDING.replace("the transaction", "the previous transaction");

const ORDER = { from: EOA, to: ROUTER, input: "0x0d", value: 1n };
const EDITED = { from: EOA, to: MULTISIG, input: "0x0e", value: 2n };
const CANCEL = { from: EOA, to: EOA, input: "0x", value: 0n };
const UNRELATED = [
  { ...ORDER, from: MULTISIG },
  { ...ORDER, to: MULTISIG },
  { ...ORDER, input: "0x0e" },
  { ...ORDER, value: 2n },
  { ...CANCEL, to: ROUTER },
  { ...CANCEL, input: "0x0d" },
  { ...CANCEL, value: 1n },
];

const network = {
  mined: [] as (typeof ORDER & { hash: Hash; blockNumber: bigint })[],
  pending: undefined as (typeof ORDER & { hash: Hash; blockNumber: null }) | undefined,
  isDown: false,
  hasHistory: true,
};
let testId = 0;

const getHash = (name: string) => stringToHex(`${testId} ${name}`, { size: 32 });
const getLatestBlock = () => BigInt(Math.floor(Date.now() / 250));
const assertAvailable = (isAvailable: boolean) => {
  if (!isAvailable) throw new Error("Failed to fetch");
};
const client = {
  chain: { id: ARBITRUM },
  getCode: async ({ address }: { address: string }) => (address === MULTISIG ? "0x6080" : `0xef0100${EOA.slice(2)}`),
  getBlockNumber: async () => {
    assertAvailable(!network.isDown);
    return getLatestBlock();
  },
  getTransactionCount: async ({ blockNumber }: { blockNumber: bigint }) => {
    assertAvailable(network.hasHistory);
    return network.mined.filter((mined) => mined.blockNumber <= blockNumber).length;
  },
  getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({
    transactions: network.mined.filter((mined) => mined.blockNumber === blockNumber),
  }),
  getTransaction: async ({ hash }: { hash: Hash }) => {
    assertAvailable(!network.isDown);
    const transaction = [...network.mined, network.pending].find((known) => known?.hash === hash);
    if (!transaction) throw new TransactionNotFoundError({ hash });
    return transaction;
  },
};

vi.mock("@wagmi/core", async (importOriginal) => ({ ...(await importOriginal<object>()), watchAccount: vi.fn() }));
vi.mock("lib/wallets/walletConfig", () => ({
  getWagmiConfig: vi.fn(),
  getPublicClientWithRpc: (chainId: number) => (chainId === ARBITRUM ? client : undefined),
}));
vi.mock("sdk/utils/express", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  sendToGmxRelay: async () => ({ taskId: "express" }),
}));

const send =
  (name: string, account = EOA) =>
  () => {
    const hash = getHash(name);
    const request = async ({ method }: { method: string }) => (method === "eth_chainId" ? toQuantity(ARBITRUM) : hash);
    const signer = new UncheckedJsonRpcSigner(new BrowserProvider({ request }, ARBITRUM), account);
    signer.sendTransaction({ chainId: ARBITRUM, to: getAddress(ORDER.to), data: ORDER.input, value: ORDER.value });
  };
const mine =
  (name: string, call = ORDER) =>
  () => {
    network.mined.push({ ...call, hash: getHash(name), blockNumber: getLatestBlock() + 1n });
  };
const sendExpress = () => {
  sendExpressTransaction({ chainId: ARBITRUM, txnData: {} as ExpressTxnData });
};
const mineUnrelated = () => UNRELATED.forEach((call, i) => mine(`unrelated ${i}`, call)());
const setPending =
  (name: string, call = ORDER) =>
  () => {
    network.pending = { ...call, hash: getHash(name), blockNumber: null };
  };
const setNetwork = (state: Partial<typeof network>) => () => Object.assign(network, state);
const renderToasts = () => {
  cleanup();
  render(<ToastContainer containerId={NOTICE_TOAST_CONTAINER_ID} limit={1} />);
  render(<ToastContainer containerId={WALLET_TRANSACTION_TOAST_CONTAINER_ID} />);
  render(<ToastContainer limit={1} />);
};
const getToast = () => document.querySelector(`#${WALLET_TRANSACTION_TOAST_CONTAINER_ID} .Toastify__toast`)!;
const close = () => fireEvent.click(getToast().querySelector("button")!);
const finishClosing = () => fireEvent.animationEnd(getToast());
const showToasts = () => {
  helperToast.infoOrUpdate("Gas payment token switched to WETH", "gas-payment-token-switched");
  helperToast.success("Order executed");
  helperToast.error("Order failed");
  helperToast.info("Conversion switched to Auto");
  expect(toast.isActive("order-status")).toBe(false);
  expect(toast.isActive("gas-payment-token-switched", NOTICE_TOAST_CONTAINER_ID)).toBe(false);
};
const getMessages = () =>
  [...document.querySelectorAll(`#${WALLET_TRANSACTION_TOAST_CONTAINER_ID} .Toastify__toast:not([class*=exit])`)].map(
    ({ textContent }) => textContent
  );

beforeEach(() => {
  vi.useFakeTimers();
  i18n.loadAndActivate({ locale: "en", messages: {} });
  testId++;
  setNetwork({ mined: [], pending: undefined, isDown: false, hasHistory: true })();
  renderToasts();
  act(() => helperToast.success("Order request sent", { autoClose: false, toastId: "order-status" }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it.each<[name: string, timeline: Record<number, (() => void) | string[]>]>([
  [
    "lost, other transactions of the account confirm",
    {
      0: mine("same call"),
      1: send("lost"),
      20: mineUnrelated,
      60: [],
      62: [NOT_FOUND],
      63: showToasts,
      70: [NOT_FOUND],
      71: renderToasts,
      74: [NOT_FOUND],
    },
  ],
  [
    "lost, sent again and confirmed",
    { 0: send("lost"), 20: send("retry"), 25: mine("retry"), 61: [PREVIOUS], 90: [PREVIOUS] },
  ],
  ["lost, sent again through Express", { 0: send("lost"), 20: sendExpress, 61: [PREVIOUS] }],
  [
    "missing, the next one is lost, then the first confirms",
    {
      0: send("late"),
      61: [NOT_FOUND],
      62: send("lost"),
      65: [PREVIOUS],
      123: [PREVIOUS, NOT_FOUND],
      124: mine("late"),
      127: [NOT_FOUND],
    },
  ],
  [
    "sped up, the next one is lost",
    { 0: send("sped up"), 10: send("lost"), 20: mine("replacement"), 61: [], 71: [NOT_FOUND] },
  ],
  [
    "missing, then cancelled in the wallet",
    { 0: send("cancelled"), 61: [NOT_FOUND], 62: mine("replacement", CANCEL), 65: [] },
  ],
  [
    "edited in the wallet, then sped up, confirmed late",
    {
      0: send("edited"),
      3: setPending("edited", EDITED),
      10: setPending("replacement", EDITED),
      61: [PENDING],
      66: mine("replacement", EDITED),
      69: [],
    },
  ],
  [
    "pending on the node, then dropped, sent again and confirmed",
    {
      0: send("slow"),
      1: setPending("slow"),
      61: [PENDING],
      62: setNetwork({ pending: undefined }),
      65: [PENDING],
      66: send("retry"),
      67: mine("retry"),
      70: [PREVIOUS_PENDING],
    },
  ],
  [
    "lost twice with the same hash, the rpc is down for a while",
    {
      0: setNetwork({ isDown: true }),
      1: send("lost"),
      5: send("lost"),
      10: setNetwork({ isDown: false }),
      20: setNetwork({ isDown: true }),
      63: [],
      64: setNetwork({ isDown: false, hasHistory: false }),
      67: [NOT_FOUND],
      68: close,
      69: finishClosing,
      74: [],
      75: send("lost"),
      136: [NOT_FOUND],
    },
  ],
  ["queued in a multisig", { 0: send("queued", MULTISIG), 61: [] }],
])("TRD-396: reports only a missing wallet transaction: %s", async (_, timeline) => {
  let now = 0;

  for (const [second, step] of Object.entries(timeline)) {
    await act(() => vi.advanceTimersByTimeAsync((Number(second) - now) * 1000));
    now = Number(second);

    if (typeof step === "function") {
      act(step);
    } else {
      expect(getMessages(), `at ${second}s`).toEqual(step);
    }
  }
});

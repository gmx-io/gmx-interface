import { i18n } from "@lingui/core";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ToastContainer, toast } from "react-toastify";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { AVALANCHE } from "config/chains";
import { accountOrderListKey, hashedPositionKey } from "config/dataStore";
import { helperToast } from "lib/helperToast";
import { OrderType, type OrderInfo } from "sdk/utils/orders/types";

const state = vi.hoisted(() => ({
  orders: {} as Record<string, OrderInfo>,
  chainOrderKeys: [] as string[],
  chainPositionKeys: [] as string[],
  isRpcDown: false,
  pendingOrderChanges: {} as Record<string, unknown>,
  reads: 0,
  send: vi.fn(),
}));

vi.mock("context/SyntheticsStateContext/utils", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSelector: (selector: { name: string }) =>
    ({
      selectChainId: AVALANCHE,
      selectAccount: ACCOUNT,
      selectOrdersInfoData: state.orders,
      selectOrdersInfoError: undefined,
      selectPendingOrderChanges: state.pendingOrderChanges,
    })[selector.name],
}));
vi.mock("context/SyntheticsEvents/SyntheticsEventsProvider", () => ({
  useSyntheticsEvents: () => ({ orderStatuses: {} }),
}));
vi.mock("components/Errors/ErrorToastWithSupport", () => ({ ErrorToastWithSupport: () => null }));
vi.mock("lib/wallets/useWallet", () => ({ default: () => ({ account: ACCOUNT }) }));
vi.mock("../useSendCancelOrdersTxn", () => ({ useSendCancelOrdersTxn: () => state.send }));
vi.mock("lib/wallets/walletConfig", () => ({
  getPublicClientWithRpc: () => ({
    multicall: async ({ contracts }: { contracts: { args: readonly unknown[] }[] }) => {
      state.reads++;
      if (state.isRpcDown) throw new Error("HTTP request failed");

      return contracts.map(({ args: [setKey] }) =>
        setKey === accountOrderListKey(ACCOUNT) ? state.chainOrderKeys : state.chainPositionKeys
      );
    },
  }),
}));

import { addDelayedEntryCancels, getDelayedEntryCancels } from "../delayedEntryCancels";
import { useDelayedEntryCancelFollowUp } from "../useDelayedEntryCancelFollowUp";

const ACCOUNT = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const MARKET = "0x913C1F46b48b3eD35E7dc3Cf754d4ae8499F31CF";
const USDC = "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E";
const SHORT_POSITION = hashedPositionKey(ACCOUNT, MARKET, USDC, false);

function order(key: string, orderType: OrderType): OrderInfo {
  return {
    key,
    account: ACCOUNT,
    marketAddress: MARKET,
    isLong: false,
    orderType,
    isTwap: false,
    initialCollateralTokenAddress: USDC,
    targetCollateralToken: { address: USDC, isNative: false },
  } as unknown as OrderInfo;
}

const entry = order("entry", OrderType.LimitIncrease);
const tp = order("tp", OrderType.LimitDecrease);
const sl = order("sl", OrderType.StopLossDecrease);

function Watcher() {
  useDelayedEntryCancelFollowUp();
  return null;
}

const storeEntryCancel = (entryOrderKey: string, triggerOrderKeys: string[]) =>
  addDelayedEntryCancels(AVALANCHE, [
    {
      account: ACCOUNT,
      marketAddress: MARKET,
      collateralAddress: USDC,
      isLong: false,
      entryOrderKey,
      triggerOrderKeys,
    },
  ]);

// the app is reloaded between the entry cancel request and its completion: only the stored request is left
function renderAfterReload() {
  storeEntryCancel("entry", ["tp", "sl"]);
  const tree = () => (
    <>
      <ToastContainer />
      <Watcher />
    </>
  );
  const view = render(tree());

  // the orders list is read again
  return {
    refresh: () => {
      state.orders = { ...state.orders };
      view.rerender(tree());
    },
  };
}

const getRecords = () => getDelayedEntryCancels(AVALANCHE, ACCOUNT);
const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
// jsdom runs no CSS animations: a dismissed toast would stay mounted and its onClose would never run. After the exit
// animation the toast still collapses for 300 ms
const settle = async () => {
  await wait(50);
  document.querySelectorAll(".Toastify__toast").forEach((element) => fireEvent.animationEnd(element));
  await wait(400);
};

beforeEach(() => {
  i18n.load("en", {});
  i18n.activate("en");
  localStorage.clear();
  state.orders = { tp, sl };
  state.chainOrderKeys = ["tp", "sl"];
  state.chainPositionKeys = [];
  state.isRpcDown = false;
  state.pendingOrderChanges = {};
  state.reads = 0;
  state.send.mockReset().mockResolvedValue({ sentEntries: [{}], wait: async () => ({ status: "success" }) });
});

afterEach(() => {
  act(() => toast.dismiss());
  cleanup();
});

it.each<{
  name: string;
  orders?: Record<string, OrderInfo>;
  chain?: string[];
  positions?: string[];
  isRpcDown?: boolean;
  kept: boolean;
}>([
  { name: "entry executed into a position", positions: [SHORT_POSITION], kept: false },
  { name: "TP/SL already gone", orders: {}, chain: [], kept: false },
  { name: "entry cancel still pending", orders: { entry, tp, sl }, chain: ["entry", "tp", "sl"], kept: true },
  { name: "list behind the chain", chain: ["entry", "tp", "sl"], kept: true },
  { name: "market left out of the list", orders: {}, kept: true },
  { name: "chain read failed", isRpcDown: true, kept: true },
])("offers nothing and keeps the request only while it can't be decided, $name TRD-362", async (row) => {
  state.orders = row.orders ?? state.orders;
  state.chainOrderKeys = row.chain ?? state.chainOrderKeys;
  state.chainPositionKeys = row.positions ?? [];
  state.isRpcDown = row.isRpcDown ?? false;

  renderAfterReload();
  await settle();

  expect(screen.queryByText("Cancel TP/SL")).toBeNull();
  expect(getRecords()).toHaveLength(row.kept ? 1 : 0);
});

it("offers the TP/SL of a completed short entry cancel again after another toast and sends them TRD-362", async () => {
  const { refresh } = renderAfterReload();
  await screen.findByText("Cancel TP/SL");

  act(() => helperToast.success("Order executed"));
  await settle();
  expect(screen.queryByText("Cancel TP/SL")).toBeNull();
  act(() => toast.dismiss());
  await settle();
  refresh();

  fireEvent.click(await screen.findByText("Cancel TP/SL"));

  await waitFor(() => expect(state.send).toHaveBeenCalledWith({ orders: [tp, sl], collateralSymbol: undefined }));
  // removed once the TP/SL are gone, not on send
  expect(getRecords()).toHaveLength(1);
});

it.each<{
  name: string;
  positions?: string[];
  waited?: string;
  isRpcDown?: boolean;
  sent: boolean;
  offeredAgain: boolean;
}>([
  { name: "a position opened while it was shown", positions: [SHORT_POSITION], sent: false, offeredAgain: false },
  { name: "the cancel failed on chain", waited: "failed", sent: true, offeredAgain: true },
  { name: "the wallet rejected it", waited: "rejected", sent: true, offeredAgain: true },
  { name: "the chain read failed", isRpcDown: true, sent: false, offeredAgain: true },
])("re-checks the TP/SL when Cancel TP/SL is clicked, $name TRD-362", async (row) => {
  if (row.waited === "rejected") state.send.mockRejectedValue(new Error("User rejected the request."));
  else state.send.mockResolvedValue({ sentEntries: [{}], wait: async () => ({ status: row.waited ?? "success" }) });
  const { refresh } = renderAfterReload();
  const button = await screen.findByText("Cancel TP/SL");
  state.chainPositionKeys = row.positions ?? [];
  state.isRpcDown = row.isRpcDown ?? false;

  fireEvent.click(button);
  await settle();
  state.isRpcDown = false;
  refresh();
  await settle();

  expect(state.send).toHaveBeenCalledTimes(row.sent ? 1 : 0);
  expect(Boolean(screen.queryByText("Cancel TP/SL"))).toBe(row.offeredAgain);
  expect(getRecords()).toHaveLength(row.positions ? 0 : 1);
});

it("keeps a closed offer closed, and offers a later entry cancel in the same slot TRD-362", async () => {
  const { refresh } = renderAfterReload();
  await screen.findByText("Cancel TP/SL");

  fireEvent.click(document.querySelector(".close-toast-button")!);
  await settle();
  refresh();
  await settle();
  expect(screen.queryByText("Cancel TP/SL")).toBeNull();

  const [tp2, sl2] = [order("tp2", OrderType.LimitDecrease), order("sl2", OrderType.StopLossDecrease)];
  state.orders = { tp, sl, tp2, sl2 };
  state.chainOrderKeys = ["tp", "sl", "tp2", "sl2"];
  storeEntryCancel("entry2", ["tp2", "sl2"]);
  refresh();
  fireEvent.click(await screen.findByText("Cancel TP/SL"));

  await waitFor(() => expect(state.send).toHaveBeenCalledWith({ orders: [tp2, sl2], collateralSymbol: undefined }));
});

it("offers and sends only the TP/SL without a pending change TRD-362", async () => {
  state.pendingOrderChanges = { tp: {} };
  renderAfterReload();

  fireEvent.click(await screen.findByText("Cancel TP/SL"));

  await waitFor(() => expect(state.send).toHaveBeenCalledWith({ orders: [sl], collateralSymbol: undefined }));
});

it("reads an undecided request from the chain once, not on every orders list update TRD-362", async () => {
  state.chainOrderKeys = ["entry", "tp", "sl"];
  const { refresh } = renderAfterReload();
  await settle();

  for (let i = 0; i < 3; i++) refresh();
  await settle();

  expect(state.reads).toBe(1);
  expect(getRecords()).toHaveLength(1);
});

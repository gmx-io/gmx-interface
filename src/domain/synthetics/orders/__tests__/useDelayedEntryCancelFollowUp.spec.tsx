import { i18n } from "@lingui/core";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ToastContainer, toast } from "react-toastify";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ARBITRUM } from "config/chains";
import { accountOrderListKey, hashedPositionKey } from "config/dataStore";
import { OrderType, type OrderInfo } from "sdk/utils/orders/types";

const state = vi.hoisted(() => ({
  orders: {} as Record<string, OrderInfo>,
  chainOrderKeys: [] as string[],
  chainPositionKeys: [] as string[],
  send: vi.fn(),
}));

vi.mock("context/SyntheticsStateContext/utils", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSelector: (selector: { name: string }) =>
    ({
      selectChainId: ARBITRUM,
      selectAccount: ACCOUNT,
      selectOrdersInfoData: state.orders,
      selectOrdersInfoError: undefined,
      selectPendingOrderChanges: {},
    })[selector.name],
}));
vi.mock("context/SyntheticsEvents/SyntheticsEventsProvider", () => ({
  useSyntheticsEvents: () => ({ orderStatuses: {} }),
}));
vi.mock("lib/wallets/useWallet", () => ({ default: () => ({ account: ACCOUNT }) }));
vi.mock("../useSendCancelOrdersTxn", () => ({ useSendCancelOrdersTxn: () => state.send }));
vi.mock("lib/wallets/walletConfig", () => ({
  getPublicClientWithRpc: () => ({
    multicall: async ({ contracts }: { contracts: { args: readonly unknown[] }[] }) =>
      contracts.map(({ args: [setKey] }) =>
        setKey === accountOrderListKey(ACCOUNT) ? state.chainOrderKeys : state.chainPositionKeys
      ),
  }),
}));

import { addDelayedEntryCancels, getDelayedEntryCancels } from "../delayedEntryCancels";
import { useDelayedEntryCancelFollowUp } from "../useDelayedEntryCancelFollowUp";

const ACCOUNT = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const MARKET = "0x70d95587d40A2caf56bd97485aB3Eec10Bee6336";
const USDC = "0xaf88d065e77c8cC2239327C5EDb3A432268e5831";

function order(key: string, orderType: OrderType): OrderInfo {
  return {
    key,
    account: ACCOUNT,
    marketAddress: MARKET,
    isLong: true,
    orderType,
    isTwap: false,
    initialCollateralTokenAddress: USDC,
    targetCollateralToken: { address: USDC, isNative: false },
  } as unknown as OrderInfo;
}

function Watcher() {
  useDelayedEntryCancelFollowUp();
  return null;
}

beforeEach(() => {
  i18n.load("en", {});
  i18n.activate("en");
  localStorage.clear();
  state.send.mockReset().mockResolvedValue({ sentEntries: [{}], wait: vi.fn() });
});

afterEach(() => {
  act(() => toast.dismiss());
  cleanup();
});

// the app is reloaded between the entry cancel request and its completion: only the stored request is left
it.each([
  { name: "entry cancelled", chainOrderKeys: ["tp", "sl"], hasPosition: false, sent: ["tp", "sl"], kept: false },
  { name: "entry executed", chainOrderKeys: ["tp", "sl"], hasPosition: true, sent: undefined, kept: false },
  {
    name: "list behind the chain",
    chainOrderKeys: ["entry", "tp", "sl"],
    hasPosition: false,
    sent: undefined,
    kept: true,
  },
])("offers the TP/SL of a completed delayed entry cancel for cancel, $name TRD-362", async (row) => {
  const tp = order("tp", OrderType.LimitDecrease);
  const sl = order("sl", OrderType.StopLossDecrease);
  state.orders = { tp, sl };
  state.chainOrderKeys = row.chainOrderKeys;
  state.chainPositionKeys = row.hasPosition ? [hashedPositionKey(ACCOUNT, MARKET, USDC, true)] : [];
  addDelayedEntryCancels(ARBITRUM, [
    {
      account: ACCOUNT,
      marketAddress: MARKET,
      collateralAddress: USDC,
      isLong: true,
      entryOrderKey: "entry",
      triggerOrderKeys: ["tp", "sl"],
    },
  ]);

  render(
    <>
      <ToastContainer />
      <Watcher />
    </>
  );

  if (row.sent) {
    fireEvent.click(await screen.findByText("Cancel TP/SL"));
    await waitFor(() => expect(state.send).toHaveBeenCalledWith({ orders: [tp, sl], collateralSymbol: undefined }));
  } else {
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText("Cancel TP/SL")).toBeNull();
  }

  await waitFor(() => expect(getDelayedEntryCancels(ARBITRUM, ACCOUNT).length).toBe(row.kept ? 1 : 0));
});

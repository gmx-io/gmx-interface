import { i18n } from "@lingui/core";
import type { Signer } from "ethers";
import { decodeFunctionData, type Hex } from "viem";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { ARBITRUM_SEPOLIA } from "config/chains";
import { getContract } from "config/contracts";
import { markOrderChangeRequestConfirmed } from "domain/synthetics/orderChanges/orderChangeRequestToasts";
import { callContract, showCallContractToast } from "lib/contracts";
import { helperToast } from "lib/helperToast";
import { abis } from "sdk/abis";
import { ORDER_CHANGE_DELAY_KEY, pendingOrderChangeKey } from "sdk/configs/dataStore";
import { PendingOrderChangeKind } from "sdk/utils/orderChanges/types";
import { OrderType } from "sdk/utils/orders/types";

import { cancelOrdersTxn } from "../cancelOrdersTxn";
import type { OrderParams } from "../types";

const storage = vi.hoisted(() => ({ values: {} as Record<string, bigint> }));

vi.mock("ethers", async (importOriginal) => {
  const ethers = await importOriginal<typeof import("ethers")>();

  class Contract {
    constructor(public target: string) {}
    getUint = async (key: string) => storage.values[key] ?? 0n;
  }

  return { ...ethers, Contract, ethers: { ...ethers.ethers, Contract } };
});
vi.mock("lib/contracts", () => ({
  callContract: vi.fn(async () => ({ hash: "0xhash" })),
  showCallContractToast: vi.fn(),
}));
vi.mock("lib/helperToast", () => ({ helperToast: { error: vi.fn() } }));

const LIMIT_KEY = "0x0000000000000000000000000000000000000000000000000000000000000001";
const MARKET_KEY = "0x0000000000000000000000000000000000000000000000000000000000000002";
const PENDING_KEY = "0x0000000000000000000000000000000000000000000000000000000000000003";

const order = (key: string, orderType: OrderType) => ({ key, orderType, isTwap: false }) as unknown as OrderParams;

function cancel(orders: OrderParams[]) {
  return cancelOrdersTxn(ARBITRUM_SEPOLIA, {} as Signer, { orders, setPendingTxns: () => undefined });
}

// [router, cancelled order keys] per transaction
function getSentTxns() {
  return vi
    .mocked(callContract)
    .mock.calls.map(([, router, , [multicall]]) => [
      (router as unknown as { target: string }).target,
      (multicall as Hex[]).map((data) => decodeFunctionData({ abi: abis.ExchangeRouter, data }).args[0]),
    ]);
}

const EXCHANGE_ROUTER = getContract(ARBITRUM_SEPOLIA, "ExchangeRouter");
const ORDER_CHANGE_ROUTER = getContract(ARBITRUM_SEPOLIA, "OrderChangeRouter");

describe("cancelOrdersTxn from a toast", () => {
  // the toast texts pluralize
  beforeAll(() => {
    i18n.load("en", {});
    i18n.activate("en");
  });

  afterEach(() => {
    vi.clearAllMocks();
    storage.values = {};
  });

  it("requests the delayed cancels through OrderChangeRouter and skips orders with a pending change", async () => {
    storage.values = {
      [ORDER_CHANGE_DELAY_KEY]: 300n,
      [pendingOrderChangeKey(PENDING_KEY, "kind")]: BigInt(PendingOrderChangeKind.Cancel),
    };

    await cancel([
      order(LIMIT_KEY, OrderType.LimitDecrease),
      order(MARKET_KEY, OrderType.MarketIncrease),
      order(PENDING_KEY, OrderType.StopLossDecrease),
    ]);

    expect(getSentTxns()).toEqual([
      [EXCHANGE_ROUTER, [MARKET_KEY]],
      [ORDER_CHANGE_ROUTER, [LIMIT_KEY]],
    ]);
    // the second transaction's toasts keep the first one's
    expect(vi.mocked(callContract).mock.calls.map(([, , , , opts]) => opts?.keepOtherToasts)).toEqual([false, true]);
    // the request's own toasts are hidden: its event toast with the effective time must not be replaced
    expect(
      vi.mocked(callContract).mock.calls.map(([, , , , opts]) => [opts?.hideSentMsg, opts?.hideSuccessMsg])
    ).toEqual([
      [false, false],
      [true, true],
    ]);
    expect(showCallContractToast).toHaveBeenCalledTimes(1);
    expect(showCallContractToast).toHaveBeenCalledWith(
      expect.objectContaining({
        sentMsg: "Requesting cancel...",
        hash: "0xhash",
        toastId: `order-change-request-${LIMIT_KEY}`,
        keepOtherToasts: true,
      })
    );
  });

  it("shows no requesting toast when the request event arrived before the transaction hash", async () => {
    storage.values = { [ORDER_CHANGE_DELAY_KEY]: 300n };
    vi.mocked(callContract).mockImplementationOnce(async () => {
      markOrderChangeRequestConfirmed("0xconfirmed");
      return { hash: "0xconfirmed" };
    });

    await cancel([order(LIMIT_KEY, OrderType.LimitDecrease)]);

    expect(getSentTxns()).toEqual([[ORDER_CHANGE_ROUTER, [LIMIT_KEY]]]);
    expect(showCallContractToast).not.toHaveBeenCalled();
  });

  it("sends nothing and says why when every order already has a pending change", async () => {
    storage.values = {
      [ORDER_CHANGE_DELAY_KEY]: 300n,
      [pendingOrderChangeKey(PENDING_KEY, "kind")]: BigInt(PendingOrderChangeKind.Cancel),
    };

    expect(await cancel([order(PENDING_KEY, OrderType.LimitDecrease)])).toBeUndefined();
    expect(callContract).not.toHaveBeenCalled();
    expect(helperToast.error).toHaveBeenCalledWith("A change is already pending for this order", {
      keepOtherToasts: true,
    });
  });

  it("cancels everything through ExchangeRouter while the delay is 0", async () => {
    await cancel([order(LIMIT_KEY, OrderType.LimitDecrease), order(MARKET_KEY, OrderType.MarketIncrease)]);

    expect(getSentTxns()).toEqual([[EXCHANGE_ROUTER, [LIMIT_KEY, MARKET_KEY]]]);
  });
});

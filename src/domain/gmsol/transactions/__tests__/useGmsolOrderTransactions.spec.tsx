import { i18n } from "@lingui/core";
import { getBase58Decoder } from "@solana/kit";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { type ComponentProps, useContext } from "react";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setAbFlagEnabled } from "config/ab";
import { ARBITRUM, SOLANA_NETWORK_ID } from "config/chains";
import { GMSOL_MARKETS } from "config/gmsol/markets";
import { GMSOL_NATIVE_TOKEN } from "config/gmsol/tokens";
import { setIsSolanaNetworkSelected } from "config/solanaNetwork";
import { GmxSdkProvider, useGmxSdk } from "context/GmxSdkContext/GmxSdkContext";
import { fetchGmsolOrders, fetchGmsolPositions } from "domain/gmsol/api/fetchGmsolAccountAtSlot";
import { GmsolOrderTxnSenderProvider } from "domain/gmsol/orderActions/GmsolOrderTxnSenderProvider";
import { classifyOrderFailure } from "domain/gmsol/orderTracking/classifyOrderFailure";
import { buildGmsolTokensData } from "domain/gmsol/tokens/buildGmsolTokensData";
import { SolanaOrderTxnSenderContext } from "domain/solana/solanaOrderTxnSender";
import { getIsOrderBatchSent, OrderBatchEntryList, OrderTxnOrigin } from "domain/synthetics/orders/orderBatch";
import type { OrderTxnResult, OrderTxnSender } from "domain/synthetics/orders/orderTxnSender";
import { buildTradeboxOrderBatch } from "domain/synthetics/orders/tradeboxOrderBatch";
import { createMockMarketInfo } from "domain/testUtils/mockMarketInfo";
import { solanaSubmissionGate } from "lib/solana/submissionGate";
import { solanaActiveSession } from "lib/wallets/activeSolanaSession";
import { OrderType } from "sdk/utils/orders/types";
import { getPositionKey } from "sdk/utils/positions";

import { useTradeboxNativePayWrapped } from "components/TradeBox/hooks/useTradeboxNativePayWrapped";

import { GmsolTransactionError } from "../errors";
import {
  getPendingGmsolSubmission,
  setPendingGmsolSubmission,
  type PendingGmsolSubmission,
} from "../pendingSubmission";
import type { GmsolSendResult, sendGmsolOrderTransactions } from "../sendOrderTransactions";
import type { GmsolOrderAction } from "../types";
import { getAccountLeaseProbe, type AccountLeaseProbe } from "./accountLeaseProbe";

const { wrappedAddress: WRAPPED_SOL_MINT } = GMSOL_NATIVE_TOKEN;

const mocks = vi.hoisted(() => ({ prepare: vi.fn(), send: vi.fn(), sign: vi.fn(), toast: vi.fn(), status: vi.fn() }));
vi.mock("lib/solana/rpc", () => ({
  getSolanaRpc: () => ({
    getSignatureStatuses: () => ({ send: async () => ({ context: { slot: 3n }, value: [mocks.status()] }) }),
    getEpochInfo: () => ({ send: async () => ({ blockHeight: 2n, absoluteSlot: 3n }) }),
  }),
}));
vi.mock("lib/wallets/solanaWalletSession", () => ({
  useSolanaWalletSession: () => ({ address: "owner", signTransaction: mocks.sign }),
}));
vi.mock("react-toastify", () => ({
  toast: Object.assign(mocks.toast, { dismiss: mocks.toast, error: mocks.toast, update: mocks.toast }),
}));
vi.mock("domain/gmsol/transactions/sendOrderTransactions", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  prepareGmsolOrderTransactions: (...args: unknown[]) => mocks.prepare(...args),
  sendGmsolOrderTransactions: (...args: unknown[]) => mocks.send(...args),
}));
vi.mock("domain/gmsol/api/fetchGmsolAccountAtSlot", () => ({
  fetchGmsolOrders: vi.fn().mockResolvedValue({ data: [], slot: 3 }),
  fetchGmsolPositions: vi.fn().mockResolvedValue({ data: [], slot: 3 }),
}));
vi.mock("domain/gmsol/useSolanaTradingEnabled", () => ({
  useSolanaTradingEnabled: () => ({ isSolanaTradingEnabled: true, isLoading: false }),
}));
vi.mock("lib/useHasOutdatedUi", () => ({ useHasOutdatedUi: () => false }));

const action: GmsolOrderAction = { type: "create", orders: [], atomic: false, existingPositionSizeUsd: undefined };
const sent: GmsolSendResult = { signatures: ["sent"], slot: 3n, refreshErrors: [], trackingRequests: [] };
let state!: AccountLeaseProbe;
let orderTxnSender: OrderTxnSender | undefined;
function Probe() {
  state = getAccountLeaseProbe(useGmxSdk(SOLANA_NETWORK_ID)!);
  orderTxnSender = useContext(SolanaOrderTxnSenderContext);
  return null;
}

const swrConfig = { revalidateOnMount: false };
const idleGlobals = {
  marketsInfo: { isLoading: false },
  positionsInfo: { isLoading: false },
  ordersInfo: { isLoading: false },
  tokensDataResult: { tokensData: undefined },
  closedMarkets: undefined,
  feeDiscountFactor: undefined,
  feeDiscountError: undefined,
};
const idleBalances = { initializedTokenMints: undefined, data: undefined, error: undefined, isLoading: false };

function SenderProbe({ children, ...props }: Partial<ComponentProps<typeof GmsolOrderTxnSenderProvider>>) {
  return (
    <SWRConfig value={swrConfig}>
      <GmsolOrderTxnSenderProvider
        globals={idleGlobals}
        selectedMarketAddress={undefined}
        tradeboxIsMarket={true}
        balances={idleBalances}
        {...props}
      >
        <Probe />
        {children}
      </GmsolOrderTxnSenderProvider>
    </SWRConfig>
  );
}

// Observe the address the lease lends the sender after the prompt, without copying the sender's guard.
function sendAfterSigning() {
  let finishSigning!: () => void;
  mocks.sign.mockReturnValue(new Promise((resolve) => (finishSigning = () => resolve(new Uint8Array()))));
  mocks.prepare.mockResolvedValue({});
  mocks.send.mockImplementation(
    async (p: { getWalletAddress: () => string | undefined; signTransaction: (bytes: Uint8Array) => unknown }) => {
      await p.signTransaction(new Uint8Array());
      return p.getWalletAddress();
    }
  );
  return () => act(async () => finishSigning());
}

beforeEach(() => {
  i18n.load("en", {});
  i18n.activate("en");
  setAbFlagEnabled("solanaNetwork", true);
  setIsSolanaNetworkSelected(true);
  solanaActiveSession.publishWallet({ address: "owner", signTransaction: mocks.sign });
});
afterEach(() => {
  cleanup();
  setPendingGmsolSubmission("owner", undefined);
  solanaActiveSession.publishWallet(undefined);
  vi.clearAllMocks();
});

it("keeps a signed TradeBox order sending after the TradeBox remounts mid-sign FESOL-56", async () => {
  const market = GMSOL_MARKETS.find(
    (item) => item.longTokenAddress === WRAPPED_SOL_MINT && item.shortTokenAddress === WRAPPED_SOL_MINT
  )!;
  const price = { minPrice: 200n * 10n ** 30n, maxPrice: 200n * 10n ** 30n };
  const tokensData = buildGmsolTokensData({
    [market.indexTokenAddress]: price,
    [GMSOL_NATIVE_TOKEN.address]: price,
    [WRAPPED_SOL_MINT]: price,
  });
  const marketInfo = createMockMarketInfo(tokensData[market.indexTokenAddress], {
    ...market,
    tradeMath: "gmsol",
    longToken: tokensData[WRAPPED_SOL_MINT],
    shortToken: tokensData[WRAPPED_SOL_MINT],
  });
  const orderBatch = buildTradeboxOrderBatch({
    primary: {
      chainId: ARBITRUM,
      receiver: "owner",
      marketAddress: market.marketTokenAddress,
      indexTokenAddress: market.indexTokenAddress,
      payTokenAddress: GMSOL_NATIVE_TOKEN.address,
      payTokenAmount: 100_000_000n,
      collateralTokenAddress: WRAPPED_SOL_MINT,
      collateralDeltaAmount: 100_000_000n,
      orderType: OrderType.MarketIncrease,
      isLong: true,
      sizeDeltaUsd: 40n * 10n ** 30n,
      sizeDeltaInTokens: 200_000_000n,
      acceptablePrice: price.maxPrice,
      triggerPrice: undefined,
      swapPath: [],
      externalSwapQuote: undefined,
      executionFeeAmount: 0n,
      executionGasLimit: 0n,
      referralCode: undefined,
      uiFeeReceiver: undefined,
      allowedSlippage: 30,
      autoCancel: false,
      validFromTime: 0n,
    },
    sidecars: { createOrderParams: [], updateOrderParams: [], cancelOrderParams: [] },
    evmTxnParams: undefined,
    positionKey: getPositionKey("owner", market.marketTokenAddress, WRAPPED_SOL_MINT, true),
  });
  const onEvent = vi.fn();
  const setPay = vi.fn();
  let send!: Promise<OrderTxnResult>;
  function TradeboxProbe() {
    const sender = useContext(SolanaOrderTxnSenderContext)!;
    useTradeboxNativePayWrapped({
      register: sender.registerNativePayWrapped,
      isIncrease: true,
      fromToken: GMSOL_NATIVE_TOKEN,
      collateralTokenAddress: WRAPPED_SOL_MINT,
      setFromTokenAddress: setPay,
    });
    return (
      <button
        onClick={() => {
          send = sender.sendOrderTxn({
            orderBatch,
            isGmxAccount: false,
            expressParams: undefined,
            simulationParams: undefined,
            tokenPermits: undefined,
            walletCallsBatch: undefined,
            callback: { network: "solana", callback: onEvent },
          });
        }}
      >
        Submit TradeBox
      </button>
    );
  }
  const globals = {
    ...idleGlobals,
    marketsInfo: { marketsInfoData: { [market.marketTokenAddress]: marketInfo }, isLoading: false },
    positionsInfo: { positionsInfoData: {}, isLoading: false },
    ordersInfo: { ordersInfoData: {}, isLoading: false },
    tokensDataResult: { tokensData },
    feeDiscountFactor: 0n,
  };
  const balances = { ...idleBalances, data: { [GMSOL_NATIVE_TOKEN.address]: 10_000_000_000n } };
  const mount = () =>
    render(
      <GmxSdkProvider>
        <SenderProbe globals={globals} selectedMarketAddress={market.marketTokenAddress} balances={balances}>
          <TradeboxProbe />
        </SenderProbe>
      </GmxSdkProvider>
    );
  const signing = Promise.withResolvers<Uint8Array>();
  let observedOwner: string | undefined;
  mocks.sign.mockReturnValue(signing.promise);
  mocks.prepare.mockResolvedValue({});
  mocks.send.mockImplementation(async (p: Parameters<typeof sendGmsolOrderTransactions>[0]) => {
    await p.signTransaction(new Uint8Array());
    observedOwner = p.getWalletAddress();
    if (!observedOwner) throw new Error("Wallet changed");
    const transaction = { index: 0, count: 1 };
    const signature = sent.signatures[0];
    p.onProgress?.({ type: "sent", signature, transaction });
    p.onProgress?.({ type: "confirmed", signature, transaction, slot: sent.slot, trackingRequest: undefined });
    return sent;
  });
  const view = mount();
  act(() => view.getByRole("button", { name: "Submit TradeBox" }).click());
  await waitFor(() => expect(mocks.sign).toHaveBeenCalledTimes(1));
  view.unmount();
  mount();
  expect(state.holder).toBe("send");
  await act(async () => signing.resolve(new Uint8Array()));
  const result = await send;
  expect(observedOwner).toBe("owner");
  expect(onEvent.mock.calls.map(([event]) => [event.event, event.data.origin])).toEqual([
    ["Submitted", "tradebox"],
    ["Sent", "tradebox"],
    ["Confirmed", "tradebox"],
  ]);
  expect(result.sentEntries).toEqual([{ list: OrderBatchEntryList.Create, index: 0 }]);
  expect(getIsOrderBatchSent({ orderBatch, result })).toBe(true);
  await expect(result.wait()).resolves.toMatchObject({ transactionHash: sent.signatures[0], status: "success" });
  expect(setPay).not.toHaveBeenCalled();
  expect(state.holder).toBeUndefined();
});

it("refuses a second submission before the wallet and before any toast FESOL-56", async () => {
  const finishSigning = sendAfterSigning();
  render(
    <GmxSdkProvider>
      <SenderProbe />
    </GmxSdkProvider>
  );
  const submission = state.acquire({ owner: "owner", holder: "send" })!;
  const result = submission.submit(action);
  await waitFor(() => expect(mocks.sign).toHaveBeenCalledTimes(1));
  expect(state.acquire({ owner: "owner", holder: "send" })).toBeUndefined();
  expect(state.acquire({ owner: "owner", holder: "check" })).toBeUndefined();
  // Without the lock this absent order would raise the skipped-orders toast and replace the active send's toast.
  const second = await orderTxnSender!.sendOrderTxn({
    orderBatch: {
      origin: OrderTxnOrigin.Cancel,
      target: { orderKey: "missing-order", positionKey: undefined },
      createOrderParams: [],
      updateOrderParams: [],
      cancelOrderParams: [{ orderKey: "missing-order" }],
      evmTxnParams: undefined,
    },
    isGmxAccount: false,
    expressParams: undefined,
    simulationParams: undefined,
    tokenPermits: undefined,
    walletCallsBatch: undefined,
    callback: orderTxnSender!.makeOrderTxnCallback({ actionName: "Cancel Order" }),
  });
  expect(second.sentEntries).toEqual([]);
  await expect(second.wait()).resolves.toMatchObject({ status: "failed" });
  expect(mocks.toast).not.toHaveBeenCalled();
  await finishSigning();
  await expect(result).resolves.toBe("owner");
  expect(mocks.prepare).toHaveBeenCalledTimes(1);
  expect(mocks.sign).toHaveBeenCalledTimes(1);
  act(() => submission.release());
});

it("shares the wallet prompt gate with Pools and keeps a successor locked after a stale release TRD-116", () => {
  render(
    <GmxSdkProvider>
      <SenderProbe />
    </GmxSdkProvider>
  );
  let releasePool!: () => void;
  act(() => {
    releasePool = solanaSubmissionGate.acquire(solanaActiveSession.getSession()!)!;
  });
  expect(state.acquire({ owner: "owner", holder: "send" })).toBeUndefined();
  expect(mocks.prepare).not.toHaveBeenCalled();
  expect(mocks.sign).not.toHaveBeenCalled();
  act(() => releasePool());
  let order!: NonNullable<ReturnType<typeof state.acquire>>;
  act(() => {
    order = state.acquire({ owner: "owner", holder: "send" })!;
  });
  expect(order).toBeDefined();
  expect(solanaSubmissionGate.acquire(solanaActiveSession.getSession()!)).toBeUndefined();
  act(() => releasePool());
  expect(state.holder).toBe("send");
  act(() => order.release());
  expect(state.holder).toBeUndefined();
});

it.each(["wallet", "network", "connector"] as const)(
  "drops a signed order after the wallet or the network switches away and back FESOL-56: %s",
  async (change) => {
    const finishSigning = sendAfterSigning();
    render(
      <GmxSdkProvider>
        <Probe />
      </GmxSdkProvider>
    );
    const submission = state.acquire({ owner: "owner", holder: "send" })!;
    const result = submission.submit(action);
    await waitFor(() => expect(mocks.sign).toHaveBeenCalledTimes(1));
    act(() => {
      if (change === "wallet") {
        solanaActiveSession.publishWallet({ address: "other", signTransaction: undefined });
        solanaActiveSession.publishWallet({ address: "owner", signTransaction: mocks.sign });
      }
      if (change === "connector") {
        solanaActiveSession.publishWallet({ address: "owner", walletId: "other", signTransaction: mocks.sign });
        solanaActiveSession.publishWallet({ address: "owner", signTransaction: mocks.sign });
      }
      for (const isSelected of change === "network" ? [false, true] : []) {
        setIsSolanaNetworkSelected(isSelected);
        document.dispatchEvent(new CustomEvent("networkChange", { detail: { chainId: 42161 } }));
      }
    });
    expect(state.holder).toBeUndefined();
    const replacement = state.acquire({ owner: "owner", holder: "check" })!;
    await finishSigning();
    await expect(result).resolves.toBeUndefined();
    act(() => submission.release());
    expect(state.holder).toBe("check");
    expect(state.acquire({ owner: "owner", holder: "send" })).toBeUndefined();
    act(() => replacement.release());
  }
);

describe("reconciling a stored record", () => {
  const [setup, orders] = [1, 2].map((byte) => getBase58Decoder().decode(new Uint8Array(64).fill(byte)));
  const prepared = { confirmedSignatures: [setup], wrappedLamports: "5" };
  const preparing: Partial<PendingGmsolSubmission> = { operation: "prepare", orderAddresses: [], ownWrapLamports: "7" };
  const confirmed = { err: null, confirmationStatus: "confirmed", slot: 3n };
  const failed = { ...confirmed, err: { InstructionError: [0, { Custom: 1 }] } };
  const rows: [Partial<PendingGmsolSubmission>, unknown, unknown[]][] = [
    [{}, null, ["failed", "expired", [], 0n]],
    [prepared, null, ["failed", "prepared", [setup], 5n]],
    [prepared, failed, ["failed", "prepared", [setup, orders], 5n]],
    [{ ...prepared, confirmedSignatures: ["setup"] }, null, ["unknown", undefined, [orders], 0n]],
    [{ ...prepared, wrappedLamports: "5.0" }, null, ["unknown", undefined, [orders], 0n]],
    [{ confirmedSignatures: [setup] }, null, ["unknown", undefined, [orders], 0n]],
    [preparing, confirmed, ["failed", "prepared", [orders], 7n]],
    [{ ...prepared, ...preparing }, confirmed, ["failed", "prepared", [setup, orders], 12n]],
    [{ ...prepared, ...preparing }, failed, ["failed", "prepared", [setup, orders], 5n]],
    [{ ...prepared, ...preparing }, null, ["failed", "prepared", [setup], 5n]],
    [{ operation: "prepare", orderAddresses: [] }, confirmed, ["failed", "prepared", [orders], 0n]],
    [{ ...preparing, ownWrapLamports: "7.0" }, confirmed, ["unknown", undefined, [orders], 0n]],
    [{ ...preparing, ownWrapLamports: 7 as never }, confirmed, ["unknown", undefined, [orders], 0n]],
    [{ ownWrapLamports: "7.0" }, confirmed, ["unknown", undefined, [orders], 0n]],
    [{ origin: "close" }, null, ["failed", "expired", [], 0n]],
    [{ origin: "swap" as never }, null, ["failed", "expired", [], 0n]],
  ];
  it.each(rows)(
    "reconciles each stored record shape into the setup, expiry or unresolved state TRD-72: row %#",
    async (fields, status, expected) => {
      render(
        <GmxSdkProvider>
          <Probe />
        </GmxSdkProvider>
      );
      const record = { signature: orders, orderAddresses: ["order"], lastValidBlockHeight: "1", ...fields };
      setPendingGmsolSubmission("owner", { operation: "create", origin: undefined, ...record });
      mocks.status.mockReturnValue(status);
      const submission = state.acquire({ owner: "owner", holder: "check" })!;
      const error = await submission.checkPending().catch((caught: unknown) => caught);
      act(() => submission.release());
      const { submission: outcome, failure, signatures } = classifyOrderFailure(error);
      const wrappedLamports =
        failure === "prepared" && error instanceof GmsolTransactionError ? error.wrappedLamports : 0n;
      expect([outcome, failure, signatures, wrappedLamports], JSON.stringify(fields)).toEqual(expected);
    }
  );

  it.each([
    ["create", confirmed, { signatures: [orders] }],
    ["prepare", confirmed, { confirmedSignatures: [orders] }],
    ["create", failed, { errorContext: "minting" }],
  ] as const)("keeps another tab's checkpoint after checking %s: row %#", async (operation, status, expected) => {
    render(
      <GmxSdkProvider>
        <Probe />
      </GmxSdkProvider>
    );
    setPendingGmsolSubmission("owner", { signature: orders, operation, orderAddresses: [], origin: undefined });
    mocks.status.mockReturnValue(status);
    const submission = state.acquire({ owner: "owner", holder: "check" })!;
    const check = submission.checkPending();
    const replacement = {
      signature: setup,
      operation: "cancel",
      orderAddresses: [],
      origin: "cancel",
    } satisfies PendingGmsolSubmission;
    setPendingGmsolSubmission("owner", replacement);
    const outcome = await check.catch((error: unknown) => error);
    act(() => submission.release());

    expect(outcome).toMatchObject(expected);
    expect(getPendingGmsolSubmission("owner")).toEqual(replacement);
  });
});

describe("settling an earlier order", () => {
  const signature = getBase58Decoder().decode(new Uint8Array(64).fill(2));
  const confirmed = { err: null, confirmationStatus: "confirmed", slot: 3n };
  const failed = { ...confirmed, err: { InstructionError: [0, { Custom: 1 }] } };
  const refreshFailure = new Error("API indexing delayed");
  const settled = (trackingRequests: GmsolSendResult["trackingRequests"], refreshErrors: unknown[] = []) => ({
    signatures: [signature],
    slot: 3n,
    refreshErrors,
    trackingRequests,
  });
  const rows: [Partial<PendingGmsolSubmission>, unknown, Error | undefined, GmsolSendResult | string][] = [
    [
      { operation: "create", orderAddresses: ["order"] },
      confirmed,
      undefined,
      settled([{ signature, slot: 3n, owner: "owner", orderAddresses: ["order"] }]),
    ],
    [{ operation: "update", orderAddresses: [] }, confirmed, undefined, settled([])],
    [{ operation: "cancel", orderAddresses: [] }, confirmed, refreshFailure, settled([], [refreshFailure])],
    [
      { operation: "create", orderAddresses: ["order"] },
      failed,
      undefined,
      "The previous transaction failed. Review the order before submitting again.",
    ],
  ];
  it.each(rows)(
    "settles a confirmed or failed earlier order, clears its record and reports the outcome TRD-72: row %#",
    async (fields, status, refreshError, expected) => {
      render(
        <GmxSdkProvider>
          <Probe />
        </GmxSdkProvider>
      );
      setPendingGmsolSubmission("owner", {
        signature,
        orderAddresses: [],
        operation: "create",
        origin: undefined,
        ...fields,
      });
      mocks.status.mockReturnValue(status);
      if (refreshError) vi.mocked(fetchGmsolOrders).mockRejectedValueOnce(refreshError);
      const submission = state.acquire({ owner: "owner", holder: "check" })!;
      const outcome = await submission.checkPending().catch((error: unknown) => error);
      act(() => submission.release());
      const label = `${fields.operation} ${status === failed ? "failed" : "confirmed"}`;
      if (typeof expected === "string") {
        expect(outcome, label).toBeInstanceOf(Error);
        expect(outcome, label).toMatchObject({ message: expected });
        expect(classifyOrderFailure(outcome), label).toMatchObject({
          submission: "failed",
          failure: undefined,
          signatures: [signature],
          insufficientSol: false,
        });
      } else {
        expect(outcome, label).toEqual(expected);
      }
      for (const fetchAccount of [fetchGmsolPositions, fetchGmsolOrders]) {
        const refreshes = vi.mocked(fetchAccount).mock.calls.map(([, owner, slot]) => [owner, slot]);
        expect(refreshes, label).toEqual(typeof expected === "string" ? [] : [["owner", 3]]);
      }
      expect(getPendingGmsolSubmission("owner"), label).toBeUndefined();
    }
  );
});

it("reports an earlier confirmation only to the same origin and target, with legacy keyless records TRD-72", async () => {
  const controls = () => (
    <GmxSdkProvider>
      <SenderProbe />
    </GmxSdkProvider>
  );
  const view = render(controls());
  const signature = getBase58Decoder().decode(new Uint8Array(64).fill(2));
  const origins = Object.values(OrderTxnOrigin);
  const confirmed = { err: null, confirmationStatus: "confirmed", slot: 3n };
  const processed = { ...confirmed, confirmationStatus: "processed" };
  for (const [index, origin] of origins.entries()) {
    const key = origin === "update" || origin === "cancel" ? "orderKey" : "positionKey";
    const otherKey = key === "orderKey" ? "positionKey" : "orderKey";
    const target =
      key === "orderKey"
        ? { positionKey: undefined, orderKey: "current" }
        : { positionKey: "current", orderKey: undefined };
    const records: [Partial<PendingGmsolSubmission>, boolean][] = [
      [{ origin }, true],
      [{ origin: origins[(index + 1) % origins.length] }, false],
      [{ origin: origins[(index + 1) % origins.length], [key]: "current" }, false],
      [{ origin: "swap" as never }, false],
      [{}, true],
      [{ [key]: "current" }, true],
      [{ origin, [key]: "current" }, true],
      [{ origin, [key]: "other" }, false],
      [{ origin, [otherKey]: "current" }, false],
      [{ [key]: "other" }, false],
    ];
    for (const [fields, matches] of records)
      for (const status of [confirmed, processed]) {
        setPendingGmsolSubmission("owner", {
          origin: undefined,
          signature,
          orderAddresses: [],
          operation: "update",
          lastValidBlockHeight: "1",
          ...fields,
        });
        mocks.status.mockReturnValue(status);
        view.rerender(controls());
        vi.mocked(fetchGmsolOrders).mockClear();
        vi.mocked(fetchGmsolPositions).mockClear();
        let isConfirmed: boolean | undefined;
        await act(async () => {
          isConfirmed = await orderTxnSender!.pendingSubmission!.check({ origin, target });
        });
        expect(isConfirmed, `${origin} checks ${JSON.stringify(fields)}, ${status.confirmationStatus}`).toBe(
          matches && status === confirmed
        );
        for (const fetchAccount of [fetchGmsolOrders, fetchGmsolPositions]) {
          expect(vi.mocked(fetchAccount).mock.calls.map(([, owner, slot]) => [owner, slot])).toEqual(
            status === confirmed ? [["owner", 3]] : []
          );
        }
      }
  }
  expect(mocks.sign).not.toHaveBeenCalled();
  expect(mocks.send).not.toHaveBeenCalled();
});

import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { getBase58Decoder } from "@solana/kit";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { useContext, useLayoutEffect, useMemo, useState, type ComponentProps, type PropsWithChildren } from "react";
import { SWRConfig, unstable_serialize } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setAbFlagEnabled } from "config/ab";
import * as apiConfig from "config/api";
import { ARBITRUM, SOLANA_NETWORK_ID } from "config/chains";
import { GMSOL_MARKETS } from "config/gmsol/markets";
import { GMSOL_NATIVE_TOKEN } from "config/gmsol/tokens";
import { GMSOL_PENDING_SUBMISSIONS_LOCAL_STORAGE_KEY } from "config/localStorage";
import { setIsSolanaNetworkSelected } from "config/solanaNetwork";
import { GmxSdkProvider } from "context/GmxSdkContext/GmxSdkContext";
import { GmsolMarketsUnavailableError } from "domain/gmsol/markets/gmsolMarketsUnavailable";
import { composeGmsolOrdersInfo, getGmsolOrdersInfoResult } from "domain/gmsol/orders/composeGmsolOrdersInfo";
import { gmsolOrderNotifications } from "domain/gmsol/orderTracking/GmsolOrderNotificationStore";
import { buildGmsolTokensData } from "domain/gmsol/tokens/buildGmsolTokensData";
import { GmsolTransactionError } from "domain/gmsol/transactions/errors";
import { gmsolOrderSubmitter, type GmsolOrderSubmission } from "domain/gmsol/transactions/GmsolOrderSubmitter";
import {
  getPendingGmsolSubmission,
  setPendingGmsolSubmission,
  type PendingGmsolSubmission,
} from "domain/gmsol/transactions/pendingSubmission";
import { SolanaOrderTxnSenderContext } from "domain/solana/solanaOrderTxnSender";
import {
  OrderBatchEntryList,
  OrderTxnOrigin,
  type OrderBatch,
  type OrderTxnTarget,
} from "domain/synthetics/orders/orderBatch";
import { getOrderTxnButtonOverride, type OrderTxnSender } from "domain/synthetics/orders/orderTxnSender";
import {
  buildCancelOrdersBatch,
  buildClosePositionOrderBatch,
  buildEditCollateralOrderBatch,
} from "domain/synthetics/orders/positionOrderBatches";
import type { SidecarOrderEntry } from "domain/synthetics/sidecarOrders/types";
import { getDefaultEntry } from "domain/synthetics/sidecarOrders/utils";
import { createMockMarketInfo } from "domain/testUtils/mockMarketInfo";
import { renderHookProbe } from "domain/testUtils/renderHookProbe";
import { FULL_POSITION_CLOSE_SIZE_DELTA_USD } from "domain/tpsl/utils";
import { helperToast } from "lib/helperToast";
import { solanaActiveSession } from "lib/solana/activeSession";
import { Storage } from "lib/storage/Storage";
import { TxnEventName } from "lib/transactions/types";
import { SolanaWalletSessionContext } from "lib/wallets/solanaWalletSession";
import { OrderType } from "sdk/utils/orders/types";
import { getPositionKey } from "sdk/utils/positions";

import { useTradeboxNativePayWrapped } from "components/TradeBox/hooks/useTradeboxNativePayWrapped";

import { GmsolOrderTxnSenderProvider } from "../GmsolOrderTxnSenderProvider";
import {
  common,
  decrease,
  loadOrders,
  makeApiOrder,
  makePosition,
  makeTriggers,
  makeUpdate,
  marketInfo,
  marketsInfoData,
  owner,
  sidecar,
  sol,
  tokensData,
  tradeboxForm,
  usd,
  usdc,
  wsol,
} from "./orderBatchScenario";

const boundary = vi.hoisted(() => ({
  status: vi.fn(),
  statusSignatures: vi.fn(),
  refresh: vi.fn(),
  dismiss: vi.fn(),
  sign: vi.fn(),
  broadcast: vi.fn(),
  toast: vi.fn(),
  error: vi.fn(),
}));
vi.mock("react-toastify", () => ({
  toast: Object.assign(boundary.toast, {
    dismiss: boundary.dismiss,
    update: vi.fn(),
    error: vi.fn(),
    isActive: () => false,
  }),
}));
vi.mock("lib/solana/rpc", () => ({
  getSolanaRpc: () => ({
    getSignatureStatuses: (signatures: string[]) => {
      boundary.statusSignatures(signatures);
      return { send: boundary.status };
    },
    getEpochInfo: () => ({ send: async () => ({ blockHeight: 11n, absoluteSlot: 72n }) }),
    sendTransaction: boundary.broadcast,
  }),
}));
vi.mock("lib/useHasOutdatedUi", () => ({ useHasOutdatedUi: () => false }));
vi.mock("domain/gmsol/useGmsolAccountData", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  refreshGmsolAccountDataAfterTransaction: (...args: unknown[]) => boundary.refresh(...args),
}));
vi.mock("lib/metrics/reportHandledRejection", () => ({
  reportHandledRejection: (source: string) => (error: unknown) => boundary.error(source, error),
}));

const signature = getBase58Decoder().decode(new Uint8Array(64).fill(2));
const confirmed = { value: [{ err: null, confirmationStatus: "confirmed", slot: 73n }] };
const noKey: OrderTxnTarget = { positionKey: undefined, orderKey: undefined };
const position: OrderTxnTarget = { positionKey: "position-A", orderKey: undefined };
const order: OrderTxnTarget = { positionKey: undefined, orderKey: "order-A" };
const orderBatch: OrderBatch = {
  origin: OrderTxnOrigin.Cancel,
  target: order,
  createOrderParams: [],
  updateOrderParams: [],
  cancelOrderParams: [{ orderKey: "order-A" }],
  evmTxnParams: undefined,
};
const request = {
  orderBatch,
  isGmxAccount: false,
  expressParams: undefined,
  simulationParams: undefined,
  tokenPermits: undefined,
  walletCallsBatch: undefined,
  callback: undefined,
};
const globals = {
  marketsInfo: { isLoading: true },
  positionsInfo: { isLoading: true },
  ordersInfo: { isLoading: true },
  tokensDataResult: { tokensData: undefined },
  closedMarkets: undefined,
  feeDiscountFactor: undefined,
  feeDiscountError: undefined,
};

// Reloads may bring a literal origin written by a different version, including one this version does not know.
type StoredRecord = Omit<PendingGmsolSubmission, "origin"> & { origin?: string };
function store(fields: Partial<StoredRecord>) {
  const records = new Storage<Record<string, StoredRecord>>(GMSOL_PENDING_SUBMISSIONS_LOCAL_STORAGE_KEY);
  records.set(`${SOLANA_NETWORK_ID}:${owner}`, { signature, orderAddresses: [], operation: "create", ...fields });
}

type ProviderState = Pick<
  ComponentProps<typeof GmsolOrderTxnSenderProvider>,
  "globals" | "balances" | "selectedMarketAddress"
>;
const loadingBalances: ProviderState["balances"] = {
  data: undefined,
  initializedTokenMints: undefined,
  error: undefined,
  isLoading: true,
};

function TradeboxPay({ setPay }: { setPay: (address: string) => void }) {
  const sender = useContext(SolanaOrderTxnSenderContext)!;
  const [payAddress, setPayAddress] = useState(sol.address);
  useTradeboxNativePayWrapped({
    register: sender.registerNativePayWrapped,
    isIncrease: true,
    fromToken: tokensData[payAddress],
    collateralTokenAddress: wsol.address,
    setFromTokenAddress: (address) => {
      setPayAddress(address);
      setPay(address);
    },
  });
  return <output aria-label="TradeBox Pay">{payAddress}</output>;
}

function AfterSenderLayout({ settle }: { settle: () => void }) {
  useLayoutEffect(() => {
    settle();
  }, [settle]);
  return null;
}

function mount({
  connected = true,
  isRestoring = false,
  withSigner = false,
  rentLoaded = false,
  rentError,
  userAccount,
  preparedWallet,
  tradeboxIsMarket = false,
  recoverPendingOnConnect = false,
  walletOwner = owner,
  setPay,
  onSenderLayout,
  state,
}: {
  connected?: boolean;
  isRestoring?: boolean;
  withSigner?: boolean;
  rentLoaded?: boolean;
  rentError?: Error;
  userAccount?: "loading" | Error;
  preparedWallet?: { hasUser: boolean; tokenMints: string[] };
  tradeboxIsMarket?: boolean;
  recoverPendingOnConnect?: boolean;
  walletOwner?: string;
  setPay?: (address: string) => void;
  onSenderLayout?: () => void;
  state?: ProviderState;
} = {}) {
  const wallet = {
    address: connected ? walletOwner : undefined,
    isRestoring,
    disconnect: undefined,
    signTransaction: withSigner ? boundary.sign : undefined,
    rememberConnectedWallet: () => undefined,
  };
  solanaActiveSession.publishWallet(wallet);
  const fallback = {
    [unstable_serialize(["solanaTrading", ARBITRUM])]: withSigner,
    [unstable_serialize(["gmsolUserAccount", walletOwner])]: userAccount ? undefined : preparedWallet?.hasUser ?? false,
    [unstable_serialize(["gmsolRentExemptMinimums"])]: rentLoaded
      ? { wallet: 890_880n, tokenAccount: 2_039_280n, user: 4_510_080n, position: 5_623_680n, order: 18_100_000n }
      : undefined,
  };
  const swrConfig = {
    provider: () =>
      new Map<string, { error: Error }>([
        ...(rentError ? [[unstable_serialize(["gmsolRentExemptMinimums"]), { error: rentError }] as const] : []),
        ...(userAccount instanceof Error
          ? [[unstable_serialize(["gmsolUserAccount", walletOwner]), { error: userAccount }] as const]
          : []),
      ]),
    fallback,
    revalidateOnMount: false,
  };
  const walletBalances = { ...loadingBalances, initializedTokenMints: preparedWallet?.tokenMints ?? [] };
  let updateRestoring: ((value: boolean) => void) | undefined;
  const Wrapper = ({ children }: PropsWithChildren) => {
    const [restoring, setRestoring] = useState(isRestoring);
    const walletSession = useMemo(() => ({ ...wallet, isRestoring: restoring }), [restoring]);
    updateRestoring = setRestoring;
    return (
      <I18nProvider i18n={i18n}>
        <SWRConfig value={swrConfig}>
          <GmxSdkProvider>
            <SolanaWalletSessionContext.Provider value={walletSession}>
              <GmsolOrderTxnSenderProvider
                globals={globals}
                balances={walletBalances}
                selectedMarketAddress={undefined}
                tradeboxIsMarket={tradeboxIsMarket}
                recoverPendingOnConnect={recoverPendingOnConnect}
                {...state}
              >
                {setPay && <TradeboxPay setPay={setPay} />}
                {children}
              </GmsolOrderTxnSenderProvider>
              {onSenderLayout && <AfterSenderLayout settle={onSenderLayout} />}
            </SolanaWalletSessionContext.Provider>
          </GmxSdkProvider>
        </SWRConfig>
      </I18nProvider>
    );
  };
  const probe = renderHookProbe(() => useContext(SolanaOrderTxnSenderContext)!, undefined, Wrapper);
  return {
    ...probe,
    finishRestoring: () => updateRestoring?.(false),
  };
}

beforeEach(() => {
  i18n.load("en", {});
  i18n.activate("en");
  setAbFlagEnabled("solanaNetwork", true);
  setIsSolanaNetworkSelected(true);
  boundary.status.mockResolvedValue(confirmed);
  boundary.sign.mockRejectedValue(new Error("A status check must not request a signature"));
  boundary.broadcast.mockImplementation(() => {
    throw new Error("A status check must not broadcast");
  });
});
afterEach(() => {
  cleanup();
  setPendingGmsolSubmission(owner, undefined);
  solanaActiveSession.publishWallet(undefined);
  setIsSolanaNetworkSelected(false);
  setAbFlagEnabled("solanaNetwork", false);
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

describe("Solana order sender contract", () => {
  it("checks an already confirmed transaction when the wallet finishes restoring", async () => {
    store({ origin: "tradebox", trackExecution: true });
    const recovered = mount({ isRestoring: true, recoverPendingOnConnect: true });
    expect(boundary.status).not.toHaveBeenCalled();
    const session = solanaActiveSession.getSession();

    const response = Promise.withResolvers<typeof confirmed>();
    boundary.status.mockReturnValueOnce(response.promise);
    act(recovered.finishRestoring);
    expect(solanaActiveSession.getSession()).toBe(session);
    await waitFor(() => expect(recovered.result.current.pendingSubmission?.isChecking).toBe(true));
    expect(boundary.toast).not.toHaveBeenCalled();
    await act(async () => response.resolve(confirmed));
    await waitFor(() => expect(recovered.result.current.pendingSubmission).toBeUndefined());
    const toastId = boundary.toast.mock.calls.at(-1)?.[1]?.toastId;
    expect(gmsolOrderNotifications.getNotification(toastId)).toMatchObject({
      submission: "submitted",
      signatures: [signature],
      trackExecution: true,
    });
    expect(boundary.status).toHaveBeenCalledOnce();
    expect(getPendingGmsolSubmission(owner)).toBeUndefined();
    expect(boundary.sign).not.toHaveBeenCalled();
    expect(boundary.broadcast).not.toHaveBeenCalled();
  });

  it("deduplicates the signature actually checked when the checkpoint is replaced", async () => {
    const replacement = getBase58Decoder().decode(new Uint8Array(64).fill(3));
    store({ origin: "tradebox" });
    const acquire = gmsolOrderSubmitter.acquire.bind(gmsolOrderSubmitter);
    vi.spyOn(gmsolOrderSubmitter, "acquire").mockImplementationOnce((opts) => {
      const lease = acquire(opts);
      store({ signature: replacement, origin: "tradebox" });
      return lease;
    });
    boundary.status.mockResolvedValue({ value: [{ ...confirmed.value[0], confirmationStatus: "processed" }] });
    const first = mount({ recoverPendingOnConnect: true });
    await waitFor(() => expect(boundary.statusSignatures).toHaveBeenCalledWith([replacement]));
    await waitFor(() => expect(first.result.current.pendingSubmission?.isChecking).toBe(false));
    const session = solanaActiveSession.getSession();
    first.unmount();
    const second = mount({ recoverPendingOnConnect: true });
    await waitFor(() => expect(second.result.current.pendingSubmission?.isChecking).toBe(false));
    expect(solanaActiveSession.getSession()).toBe(session);
    expect(boundary.statusSignatures.mock.calls).toEqual([[[replacement]]]);
    expect(getPendingGmsolSubmission(owner)?.signature).toBe(replacement);
    expect(boundary.sign).not.toHaveBeenCalled();
    expect(boundary.broadcast).not.toHaveBeenCalled();
  });

  it.each([true, false])("uses the second status after finalized expiry, confirmed=%s", async (isConfirmed) => {
    store({ origin: "tradebox", lastValidBlockHeight: "10" });
    boundary.status
      .mockResolvedValueOnce({ value: [null] })
      .mockResolvedValueOnce({ context: { slot: 73n }, value: [isConfirmed ? confirmed.value[0] : null] });

    const { result } = mount({ recoverPendingOnConnect: true });
    await waitFor(() => expect(result.current.pendingSubmission).toBeUndefined());
    expect(boundary.status).toHaveBeenCalledTimes(2);
    const toastId = boundary.toast.mock.calls.at(-1)?.[1]?.toastId;
    expect(gmsolOrderNotifications.getNotification(toastId)).toMatchObject({
      submission: isConfirmed ? "submitted" : "failed",
      signatures: [signature],
      failure: isConfirmed ? undefined : "expired",
    });
    expect(boundary.dismiss).not.toHaveBeenCalled();
    expect(boundary.sign).not.toHaveBeenCalled();
    expect(boundary.broadcast).not.toHaveBeenCalled();
  });

  it("refreshes a recovered wrap without changing the current TradeBox Pay token or dismissing other toasts", async () => {
    store({ origin: "tradebox", operation: "prepare", ownWrapLamports: "250" });
    const refresh = Promise.withResolvers<void>();
    boundary.refresh.mockReturnValueOnce(refresh.promise);
    const setPay = vi.fn();
    const { result } = mount({ recoverPendingOnConnect: true, setPay, withSigner: true });
    await waitFor(() => expect(boundary.refresh).toHaveBeenCalledWith(expect.objectContaining({ owner, slot: 73 })));
    expect(result.current.pendingSubmission?.isChecking).toBe(true);
    expect(getPendingGmsolSubmission(owner)?.signature).toBe(signature);
    await act(async () => refresh.resolve());
    await waitFor(() => expect(result.current.pendingSubmission).toBeUndefined());
    const toastId = boundary.toast.mock.calls.at(-1)?.[1]?.toastId;
    expect(gmsolOrderNotifications.getNotification(toastId)).toMatchObject({
      failure: "prepared",
      signatures: [signature],
    });
    expect(screen.getByLabelText("TradeBox Pay").textContent).toBe(sol.address);
    expect(setPay).not.toHaveBeenCalled();
    expect(boundary.dismiss).not.toHaveBeenCalled();
    expect(boundary.sign).not.toHaveBeenCalled();
    expect(boundary.broadcast).not.toHaveBeenCalled();
  });

  it.each(["processed", "rpc error"] as const)("keeps manual recovery after an automatic %s result", async (result) => {
    store({ origin: "tradebox" });
    if (result === "processed") {
      boundary.status.mockResolvedValueOnce({ value: [{ ...confirmed.value[0], confirmationStatus: "processed" }] });
    } else {
      boundary.status.mockRejectedValueOnce(new Error("RPC unavailable"));
    }
    const first = mount({ recoverPendingOnConnect: true });
    const session = solanaActiveSession.getSession();
    await waitFor(() => expect(first.result.current.pendingSubmission?.isChecking).toBe(false));
    first.unmount();
    const view = mount({ recoverPendingOnConnect: true });
    expect(solanaActiveSession.getSession()).toBe(session);
    expect(view.result.current.pendingSubmission?.isChecking).toBe(false);
    expect(boundary.status).toHaveBeenCalledOnce();
    expect(getPendingGmsolSubmission(owner)?.signature).toBe(signature);

    await act(async () => {
      expect(
        await view.result.current.pendingSubmission?.check({ origin: OrderTxnOrigin.Tradebox, target: noKey })
      ).toBe(true);
    });
    expect(boundary.status).toHaveBeenCalledTimes(2);
    expect(getPendingGmsolSubmission(owner)).toBeUndefined();
    expect(boundary.sign).not.toHaveBeenCalled();
    expect(boundary.broadcast).not.toHaveBeenCalled();
  });

  it.each([undefined, false, true])(
    "uses the saved execution policy for automatic recovery: %s",
    async (trackExecution) => {
      store({ origin: "tradebox", trackExecution });
      const view = mount({ recoverPendingOnConnect: true, tradeboxIsMarket: true });
      await waitFor(() => expect(view.result.current.pendingSubmission).toBeUndefined());
      const toastId = boundary.toast.mock.calls.at(-1)?.[1]?.toastId;
      expect(gmsolOrderNotifications.getNotification(toastId)).toMatchObject({
        submission: "submitted",
        trackExecution: trackExecution === true,
      });
    }
  );

  it("leaves the previous wallet's record intact when its automatic check completes after switching", async () => {
    const response = Promise.withResolvers<typeof confirmed>();
    boundary.status.mockReturnValueOnce(response.promise);
    store({ origin: "tradebox" });
    const original = mount({ recoverPendingOnConnect: true });
    await waitFor(() => expect(boundary.status).toHaveBeenCalledOnce());
    original.unmount();
    const next = mount({ walletOwner: wsol.address, recoverPendingOnConnect: true });

    await act(async () => {
      response.resolve(confirmed);
      await response.promise;
    });
    expect(getPendingGmsolSubmission(owner)?.signature).toBe(signature);
    expect(next.result.current.pendingSubmission).toBeUndefined();
    expect(boundary.status).toHaveBeenCalledOnce();
    expect(boundary.sign).not.toHaveBeenCalled();
    expect(boundary.broadcast).not.toHaveBeenCalled();
  });

  it("leaves Connect to the disconnected form but blocks a restoring wallet, without ever requesting a signature", async () => {
    for (const [isRestoring, expected] of [
      [false, undefined],
      [true, "Connecting wallet..."],
    ] as const) {
      const { result, unmount } = mount({ connected: false, isRestoring, withSigner: true });
      expect(result.current.isWalletReady).toBe(false);
      expect(result.current.isWalletOwner(owner)).toBe(false);
      expect(result.current.blockingError.buttonErrorMessage).toBe(expected);
      expect(result.current.getIsOrderBatchSendable(orderBatch)).toBe(false);
      expect((await result.current.sendOrderTxn(request)).sentEntries).toEqual([]);
      unmount();
    }
    expect(boundary.sign).not.toHaveBeenCalled();
    expect(boundary.broadcast).not.toHaveBeenCalled();
  });

  it("requires the exact live Solana signing wallet for an owned position, not a watched or previous session", () => {
    const { result, unmount } = mount({ withSigner: true });
    const sender = result.current;
    expect(sender.isWalletOwner(owner)).toBe(true);
    expect(sender.isWalletOwner(owner.toLowerCase())).toBe(false);
    expect(sender.isWalletOwner(undefined)).toBe(false);
    solanaActiveSession.publishWallet({ address: owner, signTransaction: vi.fn() });
    expect(sender.isWalletOwner(owner)).toBe(false);
    solanaActiveSession.publishWallet({ address: "another owner", signTransaction: boundary.sign });
    expect(sender.isWalletOwner(owner)).toBe(false);
    solanaActiveSession.publishWallet({ address: owner, signTransaction: boundary.sign });
    expect(sender.isWalletOwner(owner)).toBe(false);
    unmount();
    const next = mount({ withSigner: true });
    const current = next.result.current;
    expect(current.isWalletOwner(owner)).toBe(true);
    next.unmount();
    expect(current.isWalletOwner(owner)).toBe(false);
    expect(boundary.sign).not.toHaveBeenCalled();
    expect(boundary.broadcast).not.toHaveBeenCalled();
  });

  it("reports eligibility and settled-data failures before an invalid order, but a coverage gap only for its market", () => {
    const invalid = { orderBatch: undefined, isGmxAccount: false, requiresSettledTradeData: true };
    const pending = mount({ withSigner: true });
    expect(pending.result.current.getOrderBatchError(invalid)).toEqual({
      phase: "prerequisite",
      buttonErrorMessage: "Loading...",
    });
    expect(pending.result.current.getOrderBatchError({ ...invalid, isGmxAccount: true })).toEqual({
      phase: "prerequisite",
      buttonErrorMessage: "Select wallet balance to trade on Solana",
    });
    expect(pending.result.current.getOrderBatchError({ ...invalid, requiresSettledTradeData: false })).toEqual({
      buttonErrorMessage: "Unable to prepare order",
    });
    pending.unmount();

    const affected = GMSOL_MARKETS[0].marketTokenAddress;
    for (const [market, blocked] of [
      [affected, true],
      [undefined, false],
      [GMSOL_MARKETS[1].marketTokenAddress, false],
    ] as const) {
      const { result, unmount } = mount({
        state: {
          globals: {
            ...globals,
            marketsInfo: { isLoading: false, error: new GmsolMarketsUnavailableError("coverage", [affected]) },
            positionsInfo: { isLoading: false },
            ordersInfo: { isLoading: false },
            feeDiscountFactor: 0n,
          },
          balances: { initializedTokenMints: [], data: {}, isLoading: false, error: undefined },
          selectedMarketAddress: market,
        },
      });
      expect(result.current.getOrderBatchError(invalid)).toEqual(
        blocked
          ? { phase: "prerequisite", buttonErrorMessage: "Unable to load trading data" }
          : { buttonErrorMessage: "Unable to prepare order" }
      );
      unmount();
    }
  });

  it("uses the current trigger market's orders snapshot, including errors returned alongside cached data", () => {
    const market = GMSOL_MARKETS[0].marketTokenAddress;
    const otherMarket = GMSOL_MARKETS[1].marketTokenAddress;
    const cached = { ordersInfoData: {}, isLoading: false };
    const state: ProviderState = {
      globals: { ...globals, ordersInfo: cached },
      balances: {
        initializedTokenMints: [],
        data: undefined,
        error: new Error("Unrelated balance read"),
        isLoading: true,
      },
      selectedMarketAddress: otherMarket,
    };
    const view = mount({ state });
    const retained = view.result.current;
    const rows: [ProviderState["globals"]["ordersInfo"], boolean, string | undefined][] = [
      [cached, false, undefined],
      [{ ...cached, error: new Error("Orders request failed") }, false, "Unable to load trading data"],
      [{ ...cached, error: new GmsolMarketsUnavailableError("request") }, false, "Unable to load trading data"],
      [{ ...cached, error: new GmsolMarketsUnavailableError("stale") }, false, "Unable to load trading data"],
      [
        { ...cached, error: new GmsolMarketsUnavailableError("coverage", [market]) },
        false,
        "Unable to load trading data",
      ],
      [{ ...cached, error: new GmsolMarketsUnavailableError("coverage", [otherMarket]) }, false, undefined],
      [{ isLoading: false }, false, "Loading..."],
      [{ ...cached, isLoading: true }, false, "Loading..."],
      [{ ...cached, isSyncing: true }, false, "Loading..."],
      [cached, true, "Loading..."],
      [cached, false, undefined],
    ];
    for (const [ordersInfo, isSyncing, expected] of rows) {
      state.globals = {
        ...state.globals,
        ordersInfo,
        positionsInfo: { positionsInfoData: {}, isLoading: false, isSyncing },
      };
      view.rerender();
      expect(view.result.current.getTriggerOrdersError(market)).toBe(expected);
      expect(retained.getTriggerOrdersError(market)).toBe(expected);
    }
  });

  it.each(["before", "between", "unrelated", "first updated", "second updated", "unmounted"])(
    "rechecks an update-only trigger batch's own market on every lease step (%s)",
    async (when) => {
      const p = makePosition();
      const tpKey = "8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR";
      const slKey = "CktRuQ2mttgRGkXJtyksdKHjUdc2C4TgDzyB98oEzy8";
      const orders = loadOrders(
        makeApiOrder(tpKey),
        makeApiOrder(slKey, {
          orderType: OrderType.StopLossDecrease,
          acceptablePrice: 0n,
          triggerPrice: (75n * usd) / 10n ** BigInt(p.indexToken.decimals),
        })
      );
      const tp = orders[tpKey];
      const sl = orders[slKey];
      if (tp.isTwap || tp.isSwap || sl.isTwap || sl.isSwap) throw new Error("Expected position TP/SL");
      const { orderBatch: triggers } = makeTriggers(p, [
        { amounts: decrease(p, p.sizeInUsd, OrderType.LimitDecrease), existingFullCloseOrder: tp },
        { amounts: decrease(p, p.sizeInUsd, OrderType.StopLossDecrease), existingFullCloseOrder: sl },
      ]);
      expect(triggers.createOrderParams).toHaveLength(0);
      expect(triggers.updateOrderParams).toHaveLength(2);
      // TP still sends first. The runner must revalidate the SL's entry index, not its execution index.
      if (when === "second updated") triggers.updateOrderParams.reverse();
      const errorToast = vi.spyOn(helperToast, "error");
      const otherMarket = GMSOL_MARKETS.find((item) => item.marketTokenAddress !== p.marketAddress)!.marketTokenAddress;
      const state: ProviderState = {
        globals: {
          ...globals,
          marketsInfo: { marketsInfoData, isLoading: false },
          tokensDataResult: { tokensData },
          positionsInfo: { positionsInfoData: { [p.key]: p }, isLoading: false },
          ordersInfo: { ordersInfoData: orders, isLoading: false },
        },
        balances: { initializedTokenMints: [], data: undefined, error: undefined, isLoading: true },
        selectedMarketAddress: otherMarket,
      };
      const view = mount({ state, withSigner: true });
      const retained = view.result.current;
      const gap = (marketAddress: string) => {
        state.globals = {
          ...state.globals,
          ordersInfo: {
            ...state.globals.ordersInfo,
            error: new GmsolMarketsUnavailableError("coverage", [marketAddress]),
          },
        };
        view.rerender();
      };
      const completed = { signatures: [], slot: 1n, refreshErrors: [], trackingRequests: [] };
      const first = Promise.withResolvers<typeof completed>();
      const submit = vi
        .fn<GmsolOrderSubmission["submit"]>()
        .mockResolvedValue(completed)
        .mockReturnValueOnce(first.promise);
      const acquire = gmsolOrderSubmitter.acquire.bind(gmsolOrderSubmitter);
      const lease = vi.spyOn(gmsolOrderSubmitter, "acquire").mockImplementation((params) => {
        const acquired = acquire(params);
        return acquired && { ...acquired, submit };
      });
      gap(when === "before" ? p.marketAddress : otherMarket);
      let sending!: ReturnType<OrderTxnSender["sendOrderTxn"]>;
      act(() => {
        sending = retained.sendOrderTxn({
          ...request,
          orderBatch: triggers,
          callback: { network: "solana", callback: vi.fn() },
        });
      });
      expect(submit).toHaveBeenCalledTimes(when === "before" ? 0 : 1);
      if (when === "between") {
        gap(p.marketAddress);
        store({ origin: "triggers", ...triggers.target });
      }
      if (when === "first updated" || when === "second updated") {
        const key = when === "first updated" ? tpKey : slKey;
        const changed = loadOrders(
          makeApiOrder(key, {
            orderType: orders[key].orderType,
            triggerPrice: ((when === "first updated" ? 125n : 77n) * usd) / 10n ** BigInt(p.indexToken.decimals),
          })
        );
        state.globals = {
          ...state.globals,
          ordersInfo: { ordersInfoData: { ...orders, ...changed }, isLoading: false },
        };
        view.rerender();
      }
      if (when === "unmounted") view.unmount();
      await act(async () => {
        first.resolve(completed);
        await sending;
      });
      const count = when === "before" ? 0 : when === "unrelated" || when === "first updated" ? 2 : 1;
      if (when === "second updated") {
        expect(errorToast).toHaveBeenCalledWith("The order changed. Review it again before submitting.");
      }
      expect((await sending).sentEntries).toEqual(
        Array.from({ length: count }, (_, index) => ({
          list: OrderBatchEntryList.Update,
          index: when === "second updated" ? 1 - index : index,
        }))
      );
      expect(lease).toHaveBeenCalledTimes(count ? 1 : 0);
      expect(submit).toHaveBeenCalledTimes(count);
      if (when === "between") {
        // The invalid snapshot stops this send; a newly appeared record belongs to the next explicit Check.
        expect(boundary.status).not.toHaveBeenCalled();
        expect(getPendingGmsolSubmission(owner)?.signature).toBe(signature);
        await act(async () => {
          expect(await view.result.current.pendingSubmission!.check(triggers)).toBe(true);
        });
        expect(getPendingGmsolSubmission(owner)).toBeUndefined();
        expect(submit).toHaveBeenCalledTimes(1);
      }
      expect(boundary.sign).not.toHaveBeenCalled();
      expect(boundary.broadcast).not.toHaveBeenCalled();
    }
  );

  it("uses only the account snapshots needed by each action and resumes when the failing source recovers", async () => {
    const p = makePosition();
    const key = "8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR";
    const orders = loadOrders(makeApiOrder(key));
    const form = { ...common, position: p, account: owner, executionFee: undefined, userReferralCode: undefined };
    const trigger = makeTriggers(p, [
      { amounts: decrease(p, p.sizeInUsd, OrderType.LimitDecrease), sizeDeltaUsd: FULL_POSITION_CLOSE_SIZE_DELTA_USD },
    ]).orderBatch;
    const close = buildClosePositionOrderBatch({
      ...form,
      decreaseAmounts: decrease(p, p.sizeInUsd),
      receiveToken: wsol,
      receiveUsd: undefined,
      swapPath: [],
      isMarket: true,
      isTwap: false,
      duration: { hours: 0, minutes: 0 },
      numberOfParts: 0,
      marginDepositCancelParams: [],
    })!;
    const collateral = buildEditCollateralOrderBatch({
      ...form,
      isDeposit: false,
      selectedCollateralToken: wsol,
      markPrice: p.markPrice,
      receiveUsd: undefined,
      depositSwapAmounts: undefined,
      collateralDeltaAmount: 100_000_000n,
    })!;
    const priceEdit = makeUpdate(orders[key], { triggerPrice: 125n * usd, acceptablePrice: 124n * usd });
    const sizeEdit = makeUpdate(orders[key], { sizeDeltaUsd: p.sizeInUsd / 2n });
    const cancel = buildCancelOrdersBatch({ orders: [orders[key]], isEvm: false });
    const state: ProviderState = {
      globals: { ...globals, marketsInfo: { marketsInfoData, isLoading: false }, tokensDataResult: { tokensData } },
      balances: {
        initializedTokenMints: [],
        data: undefined,
        error: new Error("Unrelated balance read"),
        isLoading: true,
      },
      selectedMarketAddress: undefined,
    };
    const view = mount({ state, withSigner: true });
    const send = view.result.current.sendOrderTxn;
    const completed = { signatures: [], slot: 1n, refreshErrors: [], trackingRequests: [] };
    const submit = vi.fn<GmsolOrderSubmission["submit"]>().mockResolvedValue(completed);
    const acquire = gmsolOrderSubmitter.acquire.bind(gmsolOrderSubmitter);
    vi.spyOn(gmsolOrderSubmitter, "acquire").mockImplementation((params) => {
      const lease = acquire(params);
      return lease && { ...lease, submit };
    });
    for (const failed of ["positions", "orders", "none"]) {
      state.globals = {
        ...state.globals,
        positionsInfo: {
          positionsInfoData: { [p.key]: failed === "none" ? { ...p, sizeInUsd: 240n * usd } : p },
          isLoading: false,
          error: failed === "positions" ? new Error("Positions") : undefined,
        },
        ordersInfo: {
          ordersInfoData: orders,
          freshOrdersInfoData: failed === "orders" ? undefined : orders,
          isLoading: false,
          error: failed === "orders" ? new Error("Orders") : undefined,
        },
      };
      view.rerender();
      for (const [batch, requiresPositions, requiresOrders] of [
        [trigger, true, true],
        [close, true, false],
        [collateral, true, false],
        [sizeEdit, true, true],
        [priceEdit, false, true],
        [cancel, false, true],
      ] as const) {
        const blocked = (failed === "positions" && requiresPositions) || (failed === "orders" && requiresOrders);
        const eligibility = view.result.current.getOrderBatchError({
          orderBatch: batch,
          isGmxAccount: false,
          requiresSettledTradeData: false,
        });
        expect(eligibility, `${batch.origin} / ${failed}`).toEqual(
          blocked ? { phase: "prerequisite", buttonErrorMessage: "Unable to load trading data" } : {}
        );
        submit.mockClear();
        await act(async () => {
          const result = await send({
            ...request,
            orderBatch: batch,
            callback: { network: "solana", callback: vi.fn() },
          });
          expect(result.sentEntries, `${batch.origin} / ${failed}`).toHaveLength(blocked ? 0 : 1);
        });
        expect(submit).toHaveBeenCalledTimes(blocked ? 0 : 1);
        if (failed === "none" && batch === trigger) {
          expect(submit.mock.calls[0][0]).toMatchObject({
            type: "create",
            orders: [{ sizeDeltaUsd: FULL_POSITION_CLOSE_SIZE_DELTA_USD }],
          });
        }
      }
    }
  });

  it.each(["before", "between", "account failure"])(
    "cancels fresh swaps around a position whose market enrichment expires (%s)",
    async (when) => {
      const keys = [
        "8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR",
        "CktRuQ2mttgRGkXJtyksdKHjUdc2C4TgDzyB98oEzy8",
        "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi",
      ];
      // Even if all three share a market, both empty-path swaps can be enriched with token prices alone.
      const api = keys.map((key, index) =>
        makeApiOrder(key, { orderType: index === 1 ? OrderType.LimitDecrease : OrderType.LimitSwap })
      );
      const healthy = composeGmsolOrdersInfo(api, { marketsInfoData, tokensData, previousData: undefined });
      const batch = buildCancelOrdersBatch({ orders: keys.map((key) => healthy.data[key]), isEvm: false });
      const marketFailure = new GmsolMarketsUnavailableError("stale");
      const getGlobals = (expired: boolean): ProviderState["globals"] => ({
        ...globals,
        marketsInfo: {
          isLoading: false,
          marketsInfoData: expired ? undefined : marketsInfoData,
          error: expired ? marketFailure : undefined,
        },
        tokensDataResult: { tokensData },
        ordersInfo: getGmsolOrdersInfoResult({
          composed: expired
            ? composeGmsolOrdersInfo(api, { marketsInfoData: {}, tokensData, previousData: healthy.data })
            : healthy,
          cached: healthy.data,
          isSyncing: false,
          requestError: expired && when === "account failure" ? new Error("Account refresh failed") : undefined,
          marketsUnavailable: expired ? marketFailure : undefined,
        }),
      });
      const state: ProviderState = {
        globals: getGlobals(when === "before"),
        balances: loadingBalances,
        selectedMarketAddress: undefined,
      };
      const view = mount({ state, withSigner: true });
      const completed = { signatures: [], slot: 1n, refreshErrors: [], trackingRequests: [] };
      const first = Promise.withResolvers<typeof completed>();
      const submit = vi
        .fn<GmsolOrderSubmission["submit"]>()
        .mockResolvedValue(completed)
        .mockReturnValueOnce(first.promise);
      const acquire = gmsolOrderSubmitter.acquire.bind(gmsolOrderSubmitter);
      vi.spyOn(gmsolOrderSubmitter, "acquire").mockImplementation((params) => {
        const lease = acquire(params);
        return lease && { ...lease, submit };
      });
      const notice = vi.spyOn(helperToast, "error");
      if (when === "before") {
        const single = buildCancelOrdersBatch({ orders: [healthy.data[keys[0]]], isEvm: false });
        expect(
          view.result.current.getOrderBatchError({
            orderBatch: single,
            isGmxAccount: false,
            requiresSettledTradeData: false,
          })
        ).toEqual({});
      }
      let sending!: ReturnType<OrderTxnSender["sendOrderTxn"]>;
      act(() => {
        sending = view.result.current.sendOrderTxn({
          ...request,
          orderBatch: batch,
          callback: { network: "solana", callback: vi.fn() },
        });
      });
      expect(submit).toHaveBeenCalledOnce();
      if (when !== "before") {
        state.globals = getGlobals(true);
        view.rerender();
      }
      await act(async () => {
        first.resolve(completed);
        await sending;
      });
      const sent = when === "account failure" ? [0] : [0, 2];
      expect((await sending).sentEntries).toEqual(sent.map((index) => ({ list: OrderBatchEntryList.Cancel, index })));
      expect(submit.mock.calls.map(([action]) => action.type === "cancel" && action.order.address)).toEqual(
        sent.map((index) => keys[index])
      );
      if (when === "account failure") {
        expect(notice).toHaveBeenCalledWith("Unable to load trading data");
      } else {
        const content = notice.mock.lastCall?.[0];
        if (typeof content === "function") throw new Error("Expected a cancellation notice");
        const { getByText } = render(<>{content}</>);
        expect(getByText("2 Orders canceled")).toBeTruthy();
        expect(getByText(/Not sent: .*Unable to load trading data/)).toBeTruthy();
      }
    }
  );

  it("explains the signing requirement and refuses a new order before acquiring a submission", async () => {
    const acquire = vi.spyOn(gmsolOrderSubmitter, "acquire");
    const sender = mount().result.current;
    expect(sender.blockingError.buttonErrorMessage).toBe(
      "Switch to a wallet that can sign Solana v0 transactions without sending them"
    );
    expect(sender.getIsOrderBatchSendable(orderBatch)).toBe(false);
    expect((await sender.sendOrderTxn(request)).sentEntries).toEqual([]);
    expect(acquire).not.toHaveBeenCalled();
  });

  it("closes only the confirmed record's origin and keys, keeping legacy origins and missing keys checkable with just the owner", async () => {
    store({});
    const sender = mount().result.current;
    expect(solanaActiveSession.getSigner()).toBeUndefined();
    expect(sender.isWalletOwner(owner)).toBe(false);
    expect(sender.getIsOrderBatchSendable(orderBatch)).toBe(true);
    const check = sender.pendingSubmission!.check;
    const origins = [
      [OrderTxnOrigin.Tradebox, "tradebox", position],
      [OrderTxnOrigin.Close, "close", position],
      [OrderTxnOrigin.EditCollateral, "editCollateral", position],
      [OrderTxnOrigin.Triggers, "triggers", position],
      [OrderTxnOrigin.Update, "update", order],
      [OrderTxnOrigin.Cancel, "cancel", order],
    ] as const;
    expect(Object.values(OrderTxnOrigin).sort()).toEqual(origins.map(([, literal]) => literal).sort());
    await act(async () => {
      for (const [origin, literal, target] of origins) {
        expect(origin).toBe(literal);
        for (const [record, caller, expected] of [
          [{ origin: literal, ...target }, target, true],
          [{ origin: literal, ...target }, noKey, false],
          [{ origin: literal, ...target }, { positionKey: "position-B", orderKey: "order-B" }, false],
          [{ origin: literal }, target, true],
        ] as const) {
          store(record);
          expect(await check({ origin, target: caller })).toBe(expected);
          expect(getPendingGmsolSubmission(owner)).toBeUndefined();
        }
      }
      for (const [record, expected] of [
        [{}, true],
        [{ origin: "unknown" }, false],
        [{ origin: "close" }, false],
        [{ ...position, orderKey: "order-A", origin: "tradebox" }, false],
      ] as const) {
        store(record);
        expect(await check({ origin: OrderTxnOrigin.Tradebox, target: position })).toBe(expected);
      }
      store({ origin: "tradebox", ...position });
      boundary.status.mockResolvedValueOnce({ value: [{ err: null, confirmationStatus: "processed", slot: 73n }] });
      expect(await check({ origin: OrderTxnOrigin.Tradebox, target: position })).toBe(false);
      expect(getPendingGmsolSubmission(owner)?.signature).toBe(signature);
    });
    expect(boundary.broadcast).not.toHaveBeenCalled();
  });

  it.each([
    [true, OrderTxnOrigin.Tradebox, undefined, true],
    [false, OrderTxnOrigin.Tradebox, undefined, false],
    [true, OrderTxnOrigin.Close, undefined, false],
    [true, OrderTxnOrigin.Tradebox, false, false],
    [false, OrderTxnOrigin.Cancel, true, true],
  ] as const)(
    "preserves legacy execution tracking: market=%s, caller=%s, stored=%s => %s",
    async (tradeboxIsMarket, origin, trackExecution, expected) => {
      store({ trackExecution });
      const sender = mount({ tradeboxIsMarket }).result.current;
      await act(async () => {
        for (const route of ["check", "send"]) {
          store({ trackExecution });
          boundary.toast.mockClear();
          if (route === "check") {
            expect(await sender.pendingSubmission!.check({ origin, target: noKey })).toBe(true);
          } else {
            expect(
              (await sender.sendOrderTxn({ ...request, orderBatch: { ...orderBatch, origin } })).sentEntries
            ).toEqual([]);
          }
          // The real notification, including the default callback on a row send. No address to poll in this record.
          const toastId = boundary.toast.mock.calls.at(-1)?.[1]?.toastId;
          expect(typeof toastId).toBe("number");
          expect(gmsolOrderNotifications.getNotification(toastId)?.trackExecution).toBe(expected);
        }
      });
      expect(boundary.sign).not.toHaveBeenCalled();
      expect(boundary.broadcast).not.toHaveBeenCalled();
    }
  );

  it("lets a matching status button close once without a signer, trading data, or configured API SDK", async () => {
    const apiSupport = vi.spyOn(apiConfig, "isUiApiSupported").mockReturnValue(false);
    store({ origin: "close", ...position });
    const sender = mount().result.current;
    const close = vi.fn();
    const button = getOrderTxnButtonOverride({
      sender,
      origin: OrderTxnOrigin.Close,
      target: position,
      isSubmitting: false,
      onChecked: close,
      isCurrentTarget: () => true,
    });
    expect(button?.disabled).toBe(false);
    await act(async () => {
      await button!.onClick!();
      await button!.onClick!();
    });
    expect(close).toHaveBeenCalledOnce();
    expect(apiSupport).toHaveBeenCalledWith(SOLANA_NETWORK_ID);
    expect(boundary.status).toHaveBeenCalledOnce();
    expect(boundary.sign).not.toHaveBeenCalled();
  });

  it("does not submit or prompt when the record disappears after the status button rendered", async () => {
    store({ origin: "cancel", ...order });
    const sender = mount({ withSigner: true }).result.current;
    const send = vi.spyOn(sender, "sendOrderTxn");
    const close = vi.fn();
    const button = getOrderTxnButtonOverride({
      sender,
      origin: OrderTxnOrigin.Cancel,
      target: order,
      isSubmitting: false,
      onChecked: close,
      isCurrentTarget: () => true,
    });
    expect(button?.text).toBe("Check transaction status");
    setPendingGmsolSubmission(owner, undefined);
    await act(async () => {
      await button!.onClick!();
    });
    expect(close).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    // List controls can call a previously rendered sender directly; it still cannot turn a check into a new order.
    const result = await sender.sendOrderTxn(request);
    expect(result.sentEntries).toEqual([]);
    await expect(result.wait()).resolves.toMatchObject({ transactionHash: undefined, status: "failed" });
    expect(boundary.status).not.toHaveBeenCalled();
    expect(boundary.sign).not.toHaveBeenCalled();
    expect(boundary.broadcast).not.toHaveBeenCalled();
  });

  it.each(["same session", "new wallet", "away and back", "disconnected", "no TradeBox", "no provider"])(
    "delivers a confirmed native wrap after the provider remounts and the order is rejected: %s",
    async (mode) => {
      const position = makePosition();
      const increase = tradeboxForm(position, false, sol).batch([
        sidecar(decrease(position, 45n * usd, OrderType.StopLossDecrease)),
      ])!;
      const state: ProviderState = {
        globals: {
          ...globals,
          marketsInfo: { marketsInfoData, isLoading: false },
          positionsInfo: { positionsInfoData: { [position.key]: position }, isLoading: false },
          ordersInfo: { ordersInfoData: {}, isLoading: false },
          tokensDataResult: { tokensData },
          feeDiscountFactor: 0n,
        },
        selectedMarketAddress: position.marketAddress,
        balances: {
          initializedTokenMints: [],
          data: { [sol.address]: 10_000_000_000n },
          isLoading: false,
          error: undefined,
        },
      };
      const oldPay = vi.fn();
      const nextPay = vi.fn();
      const original = mount({ state, withSigner: true, rentLoaded: true, setPay: oldPay });
      const session = solanaActiveSession.getSession();
      const rejection = Object.assign(new Error("User rejected order"), { code: 4001 });
      const rejectOrder = Promise.withResolvers<void>();
      // Script the partner transport's confirmed wrap and rejected order, not the runner or the form callback.
      const submit = vi.fn<GmsolOrderSubmission["submit"]>(async (action, options) => {
        if (action.type !== "create" || !action.atomic || !action.orders[0]?.payWithNativeSol) {
          throw new Error("Expected an atomic native increase");
        }
        const preparation = { index: 0, count: 2 };
        options?.onProgress?.({ type: "sent", signature, transaction: preparation });
        options?.onProgress?.({
          type: "confirmed",
          signature,
          slot: 73n,
          trackingRequest: undefined,
          transaction: preparation,
        });
        options?.onProgress?.({ type: "sending", transaction: { index: 1, count: 2 } });
        await rejectOrder.promise;
        throw new GmsolTransactionError({
          parentError: rejection,
          errorContext: "sending",
          submittedSignatures: [signature],
          confirmedSignatures: [signature],
          preparedSignatures: [signature],
          pendingSignature: undefined,
          failedSignature: undefined,
          trackingRequests: [],
          wrappedLamports: action.orders[0].collateralDeltaAmount,
        });
      });
      const acquire = gmsolOrderSubmitter.acquire.bind(gmsolOrderSubmitter);
      vi.spyOn(gmsolOrderSubmitter, "acquire").mockImplementation((params) => {
        const lease = acquire(params);
        return lease && { ...lease, submit };
      });
      let sending!: ReturnType<OrderTxnSender["sendOrderTxn"]>;
      act(() => {
        const sender = original.result.current;
        sending = sender.sendOrderTxn({ ...request, orderBatch: increase, callback: sender.makeOrderTxnCallback({}) });
      });
      try {
        expect(submit).toHaveBeenCalledOnce();
        const toastId = boundary.toast.mock.calls.at(-1)?.[1]?.toastId;
        expect(typeof toastId).toBe("number");
        expect(gmsolOrderNotifications.getNotification(toastId)?.failure).toBeUndefined();
        expect(oldPay).not.toHaveBeenCalled();
        expect(screen.getByLabelText("TradeBox Pay").textContent).toBe(sol.address);
        original.unmount();
        if (mode === "away and back") solanaActiveSession.publishWallet(undefined);
        const walletOwner = mode === "new wallet" ? "another-wallet" : owner;
        const replacement =
          mode === "no provider"
            ? undefined
            : mount({
                walletOwner,
                connected: mode !== "disconnected",
                setPay: mode === "no TradeBox" ? undefined : nextPay,
              });
        const sameSession = mode === "same session" || mode === "no TradeBox" || mode === "no provider";
        expect(solanaActiveSession.getSession() === session).toBe(sameSession);
        await act(async () => {
          rejectOrder.resolve();
          await sending;
        });
        const result = await sending;
        expect(result.sentEntries).toEqual([]);
        await expect(result.wait()).resolves.toMatchObject({ transactionHash: signature, status: "failed" });
        expect(boundary.error).toHaveBeenCalledWith(
          "solana.order",
          expect.objectContaining({ parentError: rejection, confirmedSignatures: [signature] })
        );
        expect(nextPay).toHaveBeenCalledTimes(mode === "same session" ? 1 : 0);
        if (mode === "same session") expect(nextPay).toHaveBeenCalledWith(wsol.address);
        expect(screen.queryByLabelText("TradeBox Pay")?.textContent).toBe(
          mode === "no TradeBox" || mode === "no provider"
            ? undefined
            : mode === "same session"
              ? wsol.address
              : sol.address
        );
        if (sameSession) {
          expect(gmsolOrderNotifications.getNotification(toastId)?.failure).toBe(
            mode === "same session" ? "paySetToWsol" : "prepared"
          );
        }
        expect(oldPay).not.toHaveBeenCalled();
        expect(replacement?.result.current.pendingSubmission).toBeUndefined();
        expect(getPendingGmsolSubmission(owner)).toBeUndefined();
        expect(boundary.sign).not.toHaveBeenCalled();
        expect(boundary.broadcast).not.toHaveBeenCalled();
      } finally {
        await act(async () => {
          rejectOrder.resolve();
          await sending;
        });
      }
    }
  );

  it.each(["same session", "away and back", "already consumed"])(
    "settles the retained preparation during replacement layout, before passive registration: %s",
    async (mode) => {
      store({ operation: "prepare", origin: "tradebox", ownWrapLamports: "7" });
      const oldPay = vi.fn();
      const nextPay = vi.fn();
      const original = mount({ setPay: oldPay });
      const session = solanaActiveSession.getSession();
      const notify = original.result.current.makeOrderTxnCallback({});
      if (notify.network !== "solana") throw new Error("Expected the mounted Solana callback");
      const terminal = vi.fn<typeof notify.callback>();
      await act(async () => {
        await original.result.current.sendOrderTxn({
          ...request,
          callback: {
            network: "solana",
            callback(event) {
              // Keep the real runner's one terminal event for delivery in the precise commit under test.
              if (event.event === TxnEventName.Error) terminal(event);
              else notify.callback(event);
            },
          },
        });
      });
      expect(terminal).toHaveBeenCalledTimes(1);
      expect(terminal.mock.calls[0][0]).toMatchObject({
        event: TxnEventName.Error,
        data: { session, origin: "tradebox", error: { confirmedSignatures: [signature], wrappedLamports: 7n } },
      });
      expect(getPendingGmsolSubmission(owner)).toBeUndefined();
      const deliver = () => notify.callback(terminal.mock.calls[0][0]);
      original.unmount();
      if (mode === "away and back") solanaActiveSession.publishWallet(undefined);
      if (mode === "already consumed") act(deliver);

      // This sibling's layout effect runs after the provider's layout effect, before the new TradeBox's passive effects.
      const settleInLayout = vi.fn(() => {
        deliver();
        return nextPay.mock.calls.length;
      });
      mount({ setPay: nextPay, onSenderLayout: settleInLayout });
      expect(solanaActiveSession.getSession() === session).toBe(mode !== "away and back");
      const expected = mode === "same session" ? 1 : 0;
      expect(settleInLayout).toHaveBeenCalledTimes(1);
      expect(settleInLayout.mock.results[0].value).toBe(expected);
      act(deliver);
      expect(nextPay).toHaveBeenCalledTimes(expected);
      expect(screen.getByLabelText("TradeBox Pay").textContent).toBe(expected ? wsol.address : sol.address);
      expect(oldPay).not.toHaveBeenCalled();
      expect(boundary.error.mock.calls.filter(([source]) => source === "solana.order")).toHaveLength(1);
      expect(boundary.sign).not.toHaveBeenCalled();
      expect(boundary.broadcast).not.toHaveBeenCalled();
    }
  );

  it.each([
    ["prepare", "tradebox"],
    ["prepare", "editCollateral"],
    ["prepare", "close"],
    ["prepare", undefined],
    ["prepare", "unknown"],
    ["create", "tradebox"],
  ] as const)(
    "a retained %s status check routes its persisted origin %s on the same session, never to the modal that checked",
    async (operation, origin) => {
      const wrapSignature = getBase58Decoder().decode(new Uint8Array(64).fill(3));
      const preparation =
        operation === "create"
          ? { confirmedSignatures: [wrapSignature], wrappedLamports: "7" }
          : { ownWrapLamports: "7" };
      store({ operation, origin, ...preparation });
      const originalPay = vi.fn();
      const currentPay = vi.fn();
      const editedCollateral = vi.fn(() => true);
      const staleHandler = vi.fn(() => true);
      const original = mount({ setPay: originalPay });
      const entered = Promise.withResolvers<void>();
      const response = Promise.withResolvers<void>();
      boundary.status.mockImplementationOnce(async () => {
        entered.resolve();
        await response.promise;
        return operation === "create"
          ? { value: [{ ...confirmed.value[0], err: { InstructionError: [0, "InvalidArgument"] } }] }
          : confirmed;
      });
      let checking!: Promise<boolean>;
      act(() => {
        checking = original.result.current.pendingSubmission!.check({ origin: OrderTxnOrigin.Close, target: noKey });
      });
      try {
        await Promise.race([entered.promise, checking]);
        expect(boundary.status).toHaveBeenCalledOnce();
        // Overlap mounts: a later cleanup, including an old registration of the same function, must not remove the replacement.
        const registerOld = original.result.current.registerNativePayWrapped;
        const oldRegistration = registerOld({
          origin: OrderTxnOrigin.EditCollateral,
          onNativePayWrapped: editedCollateral,
        });
        const replacement = mount({ setPay: currentPay });
        const registerNew = replacement.result.current.registerNativePayWrapped;
        const registration = { origin: OrderTxnOrigin.EditCollateral, onNativePayWrapped: editedCollateral };
        const removeSuperseded = registerNew(registration);
        registerNew(registration);
        removeSuperseded();
        oldRegistration();
        original.unmount();
        registerOld({ origin: OrderTxnOrigin.Tradebox, onNativePayWrapped: staleHandler });
        await act(async () => {
          response.resolve();
          expect(await checking).toBe(false);
        });
        expect(originalPay).not.toHaveBeenCalled();
        expect(staleHandler).not.toHaveBeenCalled();
        expect(currentPay).toHaveBeenCalledTimes(origin === "tradebox" ? 1 : 0);
        if (origin === "tradebox") expect(currentPay).toHaveBeenCalledWith(wsol.address);
        expect(screen.getByLabelText("TradeBox Pay").textContent).toBe(
          origin === "tradebox" ? wsol.address : sol.address
        );
        expect(editedCollateral).toHaveBeenCalledTimes(origin === "editCollateral" ? 1 : 0);
        expect(getPendingGmsolSubmission(owner)).toBeUndefined();
        expect(boundary.sign).not.toHaveBeenCalled();
        expect(boundary.broadcast).not.toHaveBeenCalled();
      } finally {
        await act(async () => {
          response.resolve();
          await checking;
        });
      }
    }
  );

  it("a close-modal check switches Pay only for a TradeBox preparation that wrapped SOL and still has its handler", async () => {
    store({});
    const sender = mount().result.current;
    const check = sender.pendingSubmission!.check;
    let pay = "SOL";
    let switches = 0;
    const wrongHandler = vi.fn(() => true);
    sender.registerNativePayWrapped({ origin: OrderTxnOrigin.Close, onNativePayWrapped: wrongHandler });
    const removeOld = sender.registerNativePayWrapped({
      origin: OrderTxnOrigin.Tradebox,
      onNativePayWrapped: wrongHandler,
    });
    const removePay = sender.registerNativePayWrapped({
      origin: OrderTxnOrigin.Tradebox,
      onNativePayWrapped: () => {
        pay = "WSOL";
        switches++;
        return true;
      },
    });
    removeOld();
    await act(async () => {
      for (const [origin, amount, expected] of [
        ["tradebox", "0", 0],
        [undefined, "7", 0],
        ["unknown", "7", 0],
        ["tradebox", "7", 1],
      ] as const) {
        store({ origin, operation: "prepare", ownWrapLamports: amount });
        expect(await check({ origin: OrderTxnOrigin.Close, target: position })).toBe(false);
        expect(switches).toBe(expected);
        expect(getPendingGmsolSubmission(owner)).toBeUndefined();
      }
      expect(pay).toBe("WSOL");
      // Row controls enter through sendOrderTxn and need no form callback, signer, trade data or trading flag to check.
      pay = "SOL";
      store({ origin: "tradebox", operation: "prepare", ownWrapLamports: "7" });
      expect((await sender.sendOrderTxn(request)).sentEntries).toEqual([]);
      expect(pay).toBe("WSOL");
      expect(switches).toBe(2);
      removePay();
      pay = "SOL";
      store({ origin: "tradebox", operation: "prepare", ownWrapLamports: "7" });
      expect(await check({ origin: OrderTxnOrigin.Close, target: position })).toBe(false);
      expect(pay).toBe("SOL");
    });
    expect(wrongHandler).not.toHaveBeenCalled();
    expect(boundary.broadcast).not.toHaveBeenCalled();
  });

  it("does not deliver a preparation after the wallet switches away and back during its status read", async () => {
    store({ origin: "tradebox", operation: "prepare", ownWrapLamports: "7" });
    const sender = mount().result.current;
    const wrapped = vi.fn(() => true);
    sender.registerNativePayWrapped({ origin: OrderTxnOrigin.Tradebox, onNativePayWrapped: wrapped });
    const entered = Promise.withResolvers<void>();
    const response = Promise.withResolvers<typeof confirmed>();
    boundary.status.mockImplementationOnce(() => {
      entered.resolve();
      return response.promise;
    });
    await act(async () => {
      const checked = sender.pendingSubmission!.check({ origin: OrderTxnOrigin.Close, target: position });
      await entered.promise;
      solanaActiveSession.publishWallet(undefined);
      solanaActiveSession.publishWallet({ address: owner, signTransaction: undefined });
      response.resolve(confirmed);
      expect(await checked).toBe(false);
    });
    expect(wrapped).not.toHaveBeenCalled();
    expect(getPendingGmsolSubmission(owner)?.signature).toBe(signature);
  });

  it("refuses EVM callback, account, wallet-batch and permit inputs even with a pending Solana record", async () => {
    store({ origin: "cancel" });
    const sender = mount({ withSigner: true }).result.current;
    const evm = vi.fn();
    const permit = {
      owner: "owner",
      spender: "spender",
      token: "token",
      value: 1n,
      deadline: 2_000_000_000n,
      v: 27,
      r: "0x00",
      s: "0x00",
      onchainParams: { name: "Token", version: "1", nonce: 0n },
    };
    const invalid: [Partial<Parameters<OrderTxnSender["sendOrderTxn"]>[0]>, string][] = [
      [{ callback: { network: "evm", callback: evm } }, "Order callback belongs to another network"],
      [{ isGmxAccount: true }, "Select wallet balance to trade on Solana"],
      [
        { walletCallsBatch: { calls: [], flow: "trade", atomicStatus: undefined } },
        "Wallet call batches are not supported on Solana",
      ],
      [{ tokenPermits: [permit] }, "Token permits are not supported on Solana"],
    ];
    for (const [options, message] of invalid) {
      await expect(sender.sendOrderTxn({ ...request, ...options })).rejects.toThrow(message);
    }
    expect(getPendingGmsolSubmission(owner)?.signature).toBe(signature);
    expect(evm).not.toHaveBeenCalled();
    expect(boundary.status).not.toHaveBeenCalled();
    expect(boundary.sign).not.toHaveBeenCalled();
    await act(async () => {
      const result = await sender.sendOrderTxn({ ...request, tokenPermits: [] });
      expect(result.sentEntries).toEqual([]);
      expect(getPendingGmsolSubmission(owner)).toBeUndefined();
    });
  });

  it("reserves native SOL from rent and only the TP/SL rows that reach the order", () => {
    const cleared = getDefaultEntry<SidecarOrderEntry>("tp", { txnType: "create" });
    const active = { ...cleared, price: { ...cleared.price, value: 120n * 10n ** 30n } };
    const params = { action: "increase" as const, marketInfo: undefined, hasPosition: true, sidecarEntries: [cleared] };
    expect(mount().result.current.getNativeFeeReserve(params)).toEqual({ amount: undefined, isUnavailable: false });
    const sender = mount({ withSigner: true, rentLoaded: true }).result.current;
    // With an existing position: one transaction and four token accounts; with a TP, two transactions and six accounts.
    expect(sender.getNativeFeeReserve(params)?.amount).toBe(27_523_000n);
    expect(sender.getNativeFeeReserve({ ...params, sidecarEntries: [cleared, active] })?.amount).toBe(50_076_560n);
  });

  it("uses initialized wallet accounts in the same Max quote used by TradeBox and collateral deposits", () => {
    const marketInfo = Object.values(marketsInfoData)[0];
    const params = { action: "increase" as const, marketInfo, hasPosition: false, sidecarEntries: [] };
    const missing = mount({ withSigner: true, rentLoaded: true });
    const missingReserve = missing.result.current.getNativeFeeReserve(params)!.amount!;
    missing.unmount();
    const prepared = mount({
      withSigner: true,
      rentLoaded: true,
      preparedWallet: { hasUser: true, tokenMints: [marketInfo.longTokenAddress, marketInfo.shortTokenAddress] },
    });
    const existingReserve = prepared.result.current.getNativeFeeReserve(params)!.amount!;
    const mintCount = marketInfo.longTokenAddress === marketInfo.shortTokenAddress ? 1n : 2n;
    expect(missingReserve - existingReserve).toBe(4_510_080n + mintCount * 2_039_280n);
    expect(prepared.result.current.getNativeFeeReserve({ ...params, hasPosition: true })!.amount!).toBeLessThan(
      existingReserve
    );
  });

  it.each([true, false])("reserves only one extra pay escrow in a single-token pool (existing=%s)", (hasPosition) => {
    const pool = { ...marketInfo, longTokenAddress: usdc.address, longToken: usdc };
    const sender = mount({
      withSigner: true,
      rentLoaded: true,
      preparedWallet: {
        hasUser: true,
        tokenMints: [usdc.address, wsol.address],
      },
    });
    const params = { action: "increase" as const, marketInfo: pool, hasPosition, sidecarEntries: [] };
    const directReserve = sender.result.current.getNativeFeeReserve(params)?.amount;
    const routedReserve = sender.result.current.getNativeFeeReserve({
      ...params,
      payTokenAddress: sol.address,
    })?.amount;

    expect(routedReserve! - directReserve!).toBe(2_039_280n);
    sender.unmount();
  });

  it("ignores irrelevant user-account reads for existing-position Max but keeps required data gates", () => {
    const marketInfo = Object.values(marketsInfoData)[0];
    const params = { action: "increase" as const, marketInfo, hasPosition: true, sidecarEntries: [] };
    for (const userAccount of [undefined, "loading", new Error("User lookup failed")] as const) {
      const view = mount({
        withSigner: true,
        rentLoaded: true,
        userAccount,
        preparedWallet: { hasUser: true, tokenMints: [marketInfo.longTokenAddress, marketInfo.shortTokenAddress] },
      });
      expect(view.result.current.getNativeFeeReserve(params)).toEqual({ amount: 23_444_440n, isUnavailable: false });
      if (userAccount)
        expect(view.result.current.getNativeFeeReserve({ ...params, hasPosition: false })).toEqual({
          amount: undefined,
          isUnavailable: userAccount instanceof Error,
        });
      view.unmount();
    }
    for (const failed of ["rent", "balances"] as const) {
      const view = mount({
        withSigner: true,
        rentLoaded: true,
        userAccount: "loading",
        rentError: failed === "rent" ? new Error("Rent unavailable") : undefined,
        state:
          failed === "balances"
            ? {
                globals,
                selectedMarketAddress: undefined,
                balances: { ...loadingBalances, error: new Error("Balances unavailable") },
              }
            : undefined,
      });
      expect(view.result.current.getNativeFeeReserve(params)?.isUnavailable).toBe(true);
      view.unmount();
    }
  });

  it("reserves a swap and a wrap by their own transactions, not by an opened position", () => {
    const sender = mount({ withSigner: true, rentLoaded: true }).result.current;
    const params = { marketInfo: undefined, hasPosition: false, sidecarEntries: [] };
    // Wallet rent 890,880 and the wrap transaction's 8,000 fee; without a WSOL account, wrap adds 2,039,280.
    // A swap uses 45,000 network fee (800,000 CU), 300,000 keeper fee, four token accounts, the user (4,510,080) and the order (18,100,000).
    expect(sender.getNativeFeeReserve({ ...params, action: "wrap" })?.amount).toBe(2_938_160n);
    expect(sender.getNativeFeeReserve({ ...params, action: "swap" })?.amount).toBe(32_003_080n);

    const wrapped = GMSOL_NATIVE_TOKEN.wrappedAddress;
    const prepared = mount({
      withSigner: true,
      rentLoaded: true,
      preparedWallet: { hasUser: true, tokenMints: [wrapped] },
    });
    expect(prepared.result.current.getNativeFeeReserve({ ...params, action: "wrap" })?.amount).toBe(898_880n);
    prepared.unmount();
  });

  it("uses actual swap compute budget for Max and lets the exact transaction check gate Submit TRD-110", () => {
    const makeSwapBatch = (payTokenAmount: bigint): OrderBatch => ({
      origin: OrderTxnOrigin.Tradebox,
      target: noKey,
      createOrderParams: [
        {
          chainId: ARBITRUM,
          receiver: owner,
          payTokenAddress: sol.address,
          receiveTokenAddress: usdc.address,
          payTokenAmount,
          minOutputAmount: 3_000_000n,
          expectedOutputAmount: 3_000_000n,
          orderType: OrderType.MarketSwap,
          swapPath: [marketInfo.marketTokenAddress],
          externalSwapQuote: undefined,
          executionFeeAmount: 0n,
          executionGasLimit: 0n,
          referralCode: undefined,
          uiFeeReceiver: undefined,
          allowedSlippage: 30,
          autoCancel: false,
          validFromTime: 0n,
          triggerRatio: undefined,
        },
      ],
      updateOrderParams: [],
      cancelOrderParams: [],
      evmTxnParams: undefined,
    });
    const reserveParams = {
      action: "swap" as const,
      marketInfo: undefined,
      hasPosition: false,
      sidecarEntries: [],
      swapTokenAddresses: [sol.address, usdc.address] as const,
    };
    const mountWallet = (preparedWallet: { hasUser: boolean; tokenMints: string[] }, userAccount?: "loading" | Error) =>
      mount({
        withSigner: true,
        rentLoaded: true,
        preparedWallet,
        userAccount,
        state: {
          globals: {
            marketsInfo: { marketsInfoData, isLoading: false },
            positionsInfo: { positionsInfoData: {}, isLoading: false },
            ordersInfo: { ordersInfoData: {}, isLoading: false },
            tokensDataResult: { tokensData },
            closedMarkets: undefined,
            feeDiscountFactor: 0n,
            feeDiscountError: undefined,
          },
          balances: {
            initializedTokenMints: preparedWallet.tokenMints,
            data: { [sol.address]: 50_000_000n },
            isLoading: false,
            error: undefined,
          },
          selectedMarketAddress: undefined,
        },
      });
    const getSubmitError = (view: ReturnType<typeof mount>, payTokenAmount: bigint) =>
      view.result.current.getOrderBatchError({
        orderBatch: makeSwapBatch(payTokenAmount),
        isGmxAccount: false,
        requiresSettledTradeData: true,
      }).buttonErrorMessage;

    // Wallet rent 890,880, 45,000 network fee (800,000 CU), 300,000 keeper fee, the two order escrows and the order.
    const prepared = mountWallet({ hasUser: true, tokenMints: [wsol.address, usdc.address] });
    expect(prepared.result.current.getNativeFeeReserve(reserveParams)).toEqual({
      amount: 23_414_440n,
      isUnavailable: false,
    });
    expect(getSubmitError(prepared, 26_570_000n)).toBeUndefined();
    prepared.unmount();

    // A confirmed new user and missing wallet token accounts add 4,510,080 and 2 × 2,039,280 to Max,
    // while Submit defers to the exact transaction check.
    const fresh = mountWallet({ hasUser: false, tokenMints: [] });
    expect(fresh.result.current.getNativeFeeReserve(reserveParams)).toEqual({
      amount: 32_003_080n,
      isUnavailable: false,
    });
    expect(getSubmitError(fresh, 25_000_000n)).toBeUndefined();
    fresh.unmount();

    // An unavailable or loading user-account lookup stays distinct from a confirmed missing account
    // and lets the transaction simulation check funding.
    for (const [userAccount, isUnavailable] of [
      [new Error("User lookup failed"), true],
      ["loading", false],
    ] as const) {
      const unknownUser = mountWallet({ hasUser: true, tokenMints: [wsol.address, usdc.address] }, userAccount);
      expect(unknownUser.result.current.getNativeFeeReserve(reserveParams)).toEqual({
        amount: undefined,
        isUnavailable,
      });
      expect(getSubmitError(unknownUser, 25_000_000n)).toBeUndefined();
      unknownUser.unmount();
    }
  });

  it("uses the existing WSOL account and wrap fee for both Max and submit TRD-110", () => {
    const wrapped = GMSOL_NATIVE_TOKEN.wrappedAddress;
    const price = { minPrice: 200n * 10n ** 30n, maxPrice: 200n * 10n ** 30n };
    const tokensData = buildGmsolTokensData({
      [GMSOL_NATIVE_TOKEN.address]: price,
      [wrapped]: price,
    });
    const wrapBatch: OrderBatch = {
      origin: OrderTxnOrigin.Tradebox,
      target: noKey,
      createOrderParams: [
        {
          chainId: ARBITRUM,
          receiver: owner,
          payTokenAddress: GMSOL_NATIVE_TOKEN.address,
          receiveTokenAddress: wrapped,
          payTokenAmount: 48_000_000n,
          minOutputAmount: 48_000_000n,
          expectedOutputAmount: 48_000_000n,
          orderType: OrderType.MarketSwap,
          swapPath: [],
          externalSwapQuote: undefined,
          executionFeeAmount: 0n,
          executionGasLimit: 0n,
          referralCode: undefined,
          uiFeeReceiver: undefined,
          allowedSlippage: 30,
          autoCancel: false,
          validFromTime: 0n,
          triggerRatio: undefined,
        },
      ],
      updateOrderParams: [],
      cancelOrderParams: [],
      evmTxnParams: undefined,
    };

    const mountWithWsol = (hasWsolAccount: boolean) =>
      mount({
        withSigner: true,
        rentLoaded: true,
        state: {
          globals: {
            marketsInfo: { marketsInfoData: {}, isLoading: false },
            positionsInfo: { positionsInfoData: {}, isLoading: false },
            ordersInfo: { ordersInfoData: {}, isLoading: false },
            tokensDataResult: { tokensData },
            closedMarkets: undefined,
            feeDiscountFactor: 0n,
            feeDiscountError: undefined,
          },
          balances: {
            initializedTokenMints: hasWsolAccount ? [wrapped] : [],
            data: { [GMSOL_NATIVE_TOKEN.address]: 50_000_000n, [wrapped]: 0n },
            isLoading: false,
            error: undefined,
          },
          selectedMarketAddress: undefined,
        },
      });

    const withExisting = mountWithWsol(true);
    expect(
      withExisting.result.current.getNativeFeeReserve({
        action: "wrap",
        marketInfo: undefined,
        hasPosition: false,
        sidecarEntries: [],
      })?.amount
    ).toBe(898_880n);
    expect(
      withExisting.result.current.getOrderBatchError({
        orderBatch: wrapBatch,
        isGmxAccount: false,
        requiresSettledTradeData: true,
      }).buttonErrorMessage
    ).toBeUndefined();
    withExisting.unmount();

    const withoutExisting = mountWithWsol(false);
    expect(
      withoutExisting.result.current.getNativeFeeReserve({
        action: "wrap",
        marketInfo: undefined,
        hasPosition: false,
        sidecarEntries: [],
      })?.amount
    ).toBe(2_938_160n);
    expect(
      withoutExisting.result.current.getOrderBatchError({
        orderBatch: wrapBatch,
        isGmxAccount: false,
        requiresSettledTradeData: true,
      }).buttonErrorMessage
    ).toBe("Insufficient SOL in your wallet for gas.");
    withoutExisting.unmount();
  });

  it("does not use a conservative Max estimate to veto a native deposit", () => {
    const position = makePosition();
    const payment = 100_000_000n;
    const required = payment + 27_523_000n;
    for (const [payToken, balance, rentLoaded, rentError, message] of [
      [sol, required, false, undefined, "Loading..."],
      [sol, required, true, new Error("rent read failed"), "Network fee unavailable"],
      [sol, required - 1n, true, undefined, undefined],
      [sol, required, true, undefined, undefined],
      [wsol, 27_523_000n, true, undefined, undefined],
    ] as const) {
      const { result, unmount } = mount({
        rentLoaded,
        rentError,
        withSigner: true,
        state: {
          globals: {
            ...globals,
            marketsInfo: { marketsInfoData, isLoading: false },
            positionsInfo: { positionsInfoData: { [position.key]: position }, isLoading: false },
            ordersInfo: { ordersInfoData: {}, isLoading: false },
            tokensDataResult: { tokensData },
          },
          selectedMarketAddress: position.marketAddress,
          balances: {
            initializedTokenMints: [],
            data: { [sol.address]: balance, [wsol.address]: payment },
            isLoading: false,
            error: undefined,
          },
        },
      });
      const orderBatch = buildEditCollateralOrderBatch({
        chainId: ARBITRUM,
        account: owner,
        position,
        selectedCollateralToken: payToken,
        collateralDeltaAmount: payment,
        isDeposit: true,
        depositSwapAmounts: undefined,
        receiveUsd: undefined,
        markPrice: position.markPrice,
        executionFee: undefined,
        allowedSlippage: 50,
        referralCode: undefined,
      });
      const error = result.current.getOrderBatchError({
        orderBatch,
        isGmxAccount: false,
        requiresSettledTradeData: false,
      });
      expect(error.buttonErrorMessage).toBe(message);
      unmount();
    }
  });

  it("defers native funding validation to the actual plan even when the wallet holds WSOL", () => {
    const wrapped = GMSOL_NATIVE_TOKEN.wrappedAddress;
    const market = GMSOL_MARKETS.find(
      (item) => item.longTokenAddress === wrapped && item.shortTokenAddress === wrapped
    )!;
    const price = { minPrice: 200n * 10n ** 30n, maxPrice: 200n * 10n ** 30n };
    const tokensData = buildGmsolTokensData({
      [market.indexTokenAddress]: price,
      [GMSOL_NATIVE_TOKEN.address]: price,
      [wrapped]: price,
    });
    const marketInfo = createMockMarketInfo(tokensData[market.indexTokenAddress], {
      ...market,
      tradeMath: "gmsol",
      longToken: tokensData[wrapped],
      shortToken: tokensData[wrapped],
    });
    const payment = 100_000_000n;
    const increase: OrderBatch = {
      origin: OrderTxnOrigin.Tradebox,
      target: { positionKey: getPositionKey(owner, market.marketTokenAddress, wrapped, true), orderKey: undefined },
      createOrderParams: [
        {
          chainId: ARBITRUM,
          receiver: owner,
          marketAddress: market.marketTokenAddress,
          indexTokenAddress: market.indexTokenAddress,
          payTokenAddress: GMSOL_NATIVE_TOKEN.address,
          payTokenAmount: payment,
          collateralTokenAddress: wrapped,
          collateralDeltaAmount: payment,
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
      ],
      updateOrderParams: [],
      cancelOrderParams: [],
      evmTxnParams: undefined,
    };
    // Existing WSOL may fund collateral; only the real message can determine the SOL required for fees.
    for (const [balance, message] of [
      [0n, undefined],
      [payment - 1n, undefined],
      [payment, undefined],
    ] as const) {
      const { result, unmount } = mount({
        withSigner: true,
        rentLoaded: true,
        state: {
          globals: {
            marketsInfo: { marketsInfoData: { [market.marketTokenAddress]: marketInfo }, isLoading: false },
            positionsInfo: { positionsInfoData: {}, isLoading: false },
            ordersInfo: { ordersInfoData: {}, isLoading: false },
            tokensDataResult: { tokensData },
            closedMarkets: undefined,
            feeDiscountFactor: 0n,
            feeDiscountError: undefined,
          },
          balances: {
            initializedTokenMints: [],
            data: { [GMSOL_NATIVE_TOKEN.address]: balance, [wrapped]: 10_000_000_000n },
            isLoading: false,
            error: undefined,
          },
          selectedMarketAddress: market.marketTokenAddress,
        },
      });
      const error = result.current.getOrderBatchError({
        orderBatch: increase,
        isGmxAccount: false,
        requiresSettledTradeData: true,
      });
      expect(error.buttonErrorMessage).toBe(message);
      unmount();
    }
    expect(boundary.sign).not.toHaveBeenCalled();
    expect(boundary.broadcast).not.toHaveBeenCalled();
  });

  it("estimates Solana network fees for connected and disconnected orders and handles loading/error states", () => {
    const clearedTp = getDefaultEntry<SidecarOrderEntry>("tp", { txnType: "create" });
    const activeTp: SidecarOrderEntry = { ...clearedTp, price: { ...clearedTp.price, value: 120n * 10n ** 30n } };
    const solPrice = tokensData[GMSOL_NATIVE_TOKEN.address]!.prices.minPrice;
    const toUsd = (lamports: bigint) => (lamports * solPrice) / 10n ** 9n;
    const baseIncrease = {
      action: "increase" as const,
      marketInfo,
      hasPosition: true,
      payTokenAddress: wsol.address,
      sidecarEntries: [] as SidecarOrderEntry[],
    };

    const loadedState = {
      globals: {
        ...globals,
        marketsInfo: { marketsInfoData, isLoading: false },
        tokensDataResult: { tokensData },
      },
      balances: {
        ...loadingBalances,
        initializedTokenMints: [wsol.address, usdc.address],
        isLoading: false,
      },
      selectedMarketAddress: marketInfo.marketTokenAddress,
    };

    const connected = mount({
      withSigner: true,
      rentLoaded: true,
      preparedWallet: { hasUser: true, tokenMints: [wsol.address, usdc.address] },
      state: loadedState,
    });
    const direct = connected.result.current.getNativeNetworkFeeEstimate?.(baseIncrease);
    expect(direct).toEqual({
      isLoading: false,
      isUnavailable: false,
      estimate: {
        decimals: 9,
        symbol: "SOL",
        networkFeeAmount: 75_000n,
        networkFeeUsd: toUsd(75_000n),
        keeperFeeAmount: 300_000n,
        keeperFeeUsd: toUsd(300_000n),
        persistentRentAmount: 0n,
        persistentRentUsd: 0n,
        totalFeeAmount: 375_000n,
        totalFeeUsd: toUsd(375_000n),
        refundableRentAmount: 2n * 2_039_280n + 18_100_000n,
        refundableRentUsd: toUsd(2n * 2_039_280n + 18_100_000n),
      },
    });

    // Adding TP/SL increases network fee, keeper fee, and refundable order rent without persistent rent.
    const withTpSl = connected.result.current.getNativeNetworkFeeEstimate?.({
      ...baseIncrease,
      sidecarEntries: [activeTp],
    });
    expect(withTpSl?.estimate?.networkFeeAmount).toBe(150_000n);
    expect(withTpSl?.estimate?.keeperFeeAmount).toBe(600_000n);
    expect(withTpSl?.estimate?.persistentRentAmount).toBe(0n);
    expect(withTpSl?.estimate?.totalFeeAmount).toBe(750_000n);
    expect(withTpSl?.estimate?.refundableRentAmount).toBeGreaterThan(direct!.estimate!.refundableRentAmount);

    // Routed collateral splits the extra pay-token escrow (refundable) from the missing wallet ATA (persistent).
    const routed = connected.result.current.getNativeNetworkFeeEstimate?.({
      ...baseIncrease,
      payTokenAddress: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
    });
    expect(routed?.estimate?.persistentRentAmount).toBe(2_039_280n);
    expect(routed?.estimate?.totalFeeAmount).toBe(375_000n + 2_039_280n);
    expect(routed?.estimate?.refundableRentAmount).toBe(direct!.estimate!.refundableRentAmount + 2_039_280n);

    // Standalone swap uses swap compute units (45,000 + 300,000 = 345,000 lamports) and zero persistent rent when prepared.
    const swap = connected.result.current.getNativeNetworkFeeEstimate?.({
      action: "swap",
      marketInfo: undefined,
      hasPosition: false,
      swapTokenAddresses: [sol.address, usdc.address],
      sidecarEntries: [],
    });
    expect(swap?.estimate?.networkFeeAmount).toBe(45_000n);
    expect(swap?.estimate?.keeperFeeAmount).toBe(300_000n);
    expect(swap?.estimate?.persistentRentAmount).toBe(0n);
    expect(swap?.estimate?.totalFeeAmount).toBe(345_000n);
    expect(swap?.estimate?.refundableRentAmount).toBe(2n * 2_039_280n + 18_100_000n);
    connected.unmount();

    // Disconnected wallet separates persistent user/wallet-ATA rent (included in totalFeeAmount) from refundable order/position rent.
    const disconnected = mount({
      connected: false,
      withSigner: false,
      rentLoaded: true,
      state: {
        ...loadedState,
        balances: loadingBalances,
      },
    });
    const disconnectedEstimate = disconnected.result.current.getNativeNetworkFeeEstimate?.({
      ...baseIncrease,
      hasPosition: false,
    });
    expect(disconnectedEstimate?.isLoading).toBe(false);
    expect(disconnectedEstimate?.isUnavailable).toBe(false);
    expect(disconnectedEstimate?.estimate?.persistentRentAmount).toBe(4_510_080n + 2n * 2_039_280n);
    expect(disconnectedEstimate?.estimate?.totalFeeAmount).toBe(675_000n + 4_510_080n + 2n * 2_039_280n);
    expect(disconnectedEstimate?.estimate?.refundableRentAmount).toBe(
      5_623_680n + 2n * 18_100_000n + 4n * 2_039_280n
    );
    disconnected.unmount();

    // Loading state while rent minimums have not resolved yet.
    const loading = mount({
      connected: false,
      withSigner: false,
      rentLoaded: false,
      state: {
        ...loadedState,
        balances: loadingBalances,
      },
    });
    expect(loading.result.current.getNativeNetworkFeeEstimate?.(baseIncrease)).toEqual({
      estimate: undefined,
      isLoading: true,
      isUnavailable: false,
    });
    loading.unmount();

    // Unavailable state when rent RPC read fails.
    const errored = mount({
      connected: false,
      withSigner: false,
      rentLoaded: false,
      rentError: new Error("rent failed"),
      state: {
        ...loadedState,
        balances: loadingBalances,
      },
    });
    expect(errored.result.current.getNativeNetworkFeeEstimate?.(baseIncrease)).toEqual({
      estimate: undefined,
      isLoading: false,
      isUnavailable: true,
    });
    errored.unmount();
  });

  it("updates pendingSubmission across open tabs on storage events TRD-448", () => {
    const view = mount();
    expect(view.result.current.pendingSubmission).toBeUndefined();

    act(() => {
      store({ origin: "triggers" });
      window.dispatchEvent(new StorageEvent("storage", { key: GMSOL_PENDING_SUBMISSIONS_LOCAL_STORAGE_KEY }));
    });
    expect(view.result.current.pendingSubmission).toBeDefined();

    act(() => {
      setPendingGmsolSubmission(owner, undefined);
      window.dispatchEvent(new StorageEvent("storage", { key: GMSOL_PENDING_SUBMISSIONS_LOCAL_STORAGE_KEY }));
    });
    expect(view.result.current.pendingSubmission).toBeUndefined();
    view.unmount();
  });
});

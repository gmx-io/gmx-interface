import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { useMemo, type ReactNode } from "react";
import { MemoryRouter } from "react-router-dom";
import { SWRConfig, unstable_serialize } from "swr";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setAbFlagEnabled } from "config/ab";
import { ARBITRUM, SOLANA_NETWORK_ID, SOURCE_BASE_MAINNET, type NetworkId, type SourceChainId } from "config/chains";
import { DEFAULT_SLIPPAGE_AMOUNT } from "config/factors";
import { setIsSolanaNetworkSelected } from "config/solanaNetwork";
import { GmxSdkProvider } from "context/GmxSdkContext/GmxSdkContext";
import { StateCtx } from "context/SyntheticsStateContext/utils";
import { EvmOrderTxnSenderProvider } from "domain/synthetics/orders/EvmOrderTxnSenderProvider";
import type { OrderTxnSender } from "domain/synthetics/orders/orderTxnSender";
import type { WalletTxnCostEstimate } from "domain/synthetics/orders/sendBatchOrderTxn";
import { usePositionSellerState } from "domain/synthetics/trade/usePositionSellerState";
import { MOCK_GAS_LIMITS, MOCK_GAS_PRICE } from "domain/testUtils/mockChainData";
import { createMockMarketInfo } from "domain/testUtils/mockMarketInfo";
import { createMockPositionInfo } from "domain/testUtils/mockPositionInfo";
import { createMockSyntheticsState, MOCK_ACCOUNT } from "domain/testUtils/mockSyntheticsState";
import { ETH_TOKEN, NATIVE_ETH_TOKEN, USDC_TOKEN } from "domain/testUtils/mockTokens";
import { metrics } from "lib/metrics/Metrics";
import { OrderCreationTracker } from "lib/metrics/orderCreationTracking";
import { sendWalletTransaction } from "lib/transactions/sendWalletTransaction";
import { TxnEventBuilder } from "lib/transactions/types";
import { switchNetwork } from "lib/wallets";
import { getPublicClientWithRpc } from "lib/wallets/walletConfig";

import { PositionSeller } from "../PositionSeller";

const unexpectedRequests = vi.hoisted(() => {
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL): Promise<never> => {
    const url = typeof input === "string" ? input : "url" in input ? input.url : input.href;
    requests.push(url);
    throw new Error(`Unexpected fetch in offline PositionSeller spec: ${url}`);
  });
  return requests;
});

const io = vi.hoisted(() => ({
  network: undefined as NetworkId | undefined,
  srcChainId: undefined as SourceChainId | undefined,
  status: vi.fn(),
  quote: undefined as Promise<undefined> | undefined,
  send: vi.fn<(request: Parameters<OrderTxnSender["sendOrderTxn"]>[0]) => void>(),
  liveAccount: vi.fn(),
  walletAction: vi.fn(),
  close: vi.fn(),
  report: vi.fn(),
  closeTxnCost: vi.fn(async (): Promise<WalletTxnCostEstimate | undefined> => undefined),
  expressOrdersEnabled: false,
}));
vi.mock("lib/chains", async (original) => ({
  ...(await original<object>()),
  useChainId: () => {
    const network = { chainId: ARBITRUM, networkId: io.network ?? ARBITRUM, srcChainId: io.srcChainId };
    return { ...network, latestNetworkRef: { current: network } };
  },
}));
vi.mock("domain/synthetics/orders/sendBatchOrderTxn", async (original) => ({
  ...(await original<object>()),
  estimateWalletBatchOrderTxnCost: io.closeTxnCost,
}));
vi.mock("lib/wallets", async (original) => ({
  ...(await original<object>()),
  switchNetwork: vi.fn(async () => undefined),
}));
vi.mock("context/GmxAccountContext/hooks", async (original) => ({
  ...(await original<object>()),
  useGmxAccountModalOpen: () => [false, vi.fn()],
  useGmxAccountWithdrawalViewChain: () => [undefined, vi.fn()],
}));
vi.mock("@wagmi/core", async (original) => ({ ...(await original<object>()), getAccount: io.liveAccount }));
vi.mock("wagmi", async (original) => ({ ...(await original<object>()), useConfig: () => wagmiConfig }));
vi.mock("lib/wallets/useWallet", () => ({ default: () => connectedWallet }));
vi.mock("lib/rpc", async (original) => ({
  ...(await original<object>()),
  useJsonRpcProvider: () => ({ provider }),
  getProvider: () => provider,
}));
vi.mock("lib/solana/rpc", () => ({
  getSolanaRpc: () => ({ getSignatureStatuses: io.status, sendTransaction: io.walletAction }),
}));
vi.mock("lib/tenderly", async (original) => ({ ...(await original<object>()), getTenderlyConfig: () => undefined }));
vi.mock("lib/transactions/sendWalletTransaction", { spy: true });
vi.mock("context/PendingTxnsContext/PendingTxnsContext", () => ({ usePendingTxns: () => ({}) }));
vi.mock("context/SyntheticsEvents", async (original) => ({
  ...(await original<object>()),
  useSyntheticsEvents: () => ({ orderStatuses: {}, setPendingTpSlOrderBatches: vi.fn() }),
}));
vi.mock("context/SubaccountContext/SubaccountContextProvider", () => ({ useSubaccountContext: () => ({}) }));
vi.mock("context/TokenPermitsContext/TokenPermitsContextProvider", () => ({ useTokenPermitsContext: () => ({}) }));
vi.mock("context/TokensBalancesContext/TokensBalancesContextProvider", () => ({
  useTokensBalancesUpdates: () => ({}),
}));
vi.mock("lib/useBlockNumber", () => ({ useBlockNumber: () => undefined }));
vi.mock("components/GmxAccountModal/hooks", async (original) => ({
  ...(await original<object>()),
  useAvailableToTradeAssetSettlementChain: () => ({ gmxAccountUsd: 0n }),
}));
vi.mock("lib/helperToast", () => ({ helperToast: { error: vi.fn(), info: vi.fn() } }));
// Observe requests without substituting for either sender or its lifecycle callback.
vi.mock(import("domain/synthetics/orders/useOrderTxnSender"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useOrderTxnSender(): OrderTxnSender {
      const sender = actual.useOrderTxnSender();
      const { pendingSubmission } = sender;
      return {
        ...sender,
        pendingSubmission: pendingSubmission && {
          ...pendingSubmission,
          check: (target) => observeOperation(pendingSubmission.check(target)),
        },
        sendOrderTxn(request: Parameters<OrderTxnSender["sendOrderTxn"]>[0]) {
          io.send(request);
          return observeOperation(sender.sendOrderTxn(request));
        },
      };
    },
  };
});
vi.mock("domain/synthetics/express/useRelayerFeeHandler", () => ({
  useExpressOrdersParams: () => ({ expressParamsPromise: io.quote }),
}));
vi.mock("domain/synthetics/express/useInitCollateralCloseDestination", () => ({
  useInitCollateralCloseDestination: vi.fn(),
}));
vi.mock("domain/synthetics/trade/useExecutionPrice", () => ({ useDebugExecutionPrice: vi.fn() }));
vi.mock("domain/tokens/useTokenApproval", () => ({
  useTokenApproval: () => ({ tokensToApprove: [], isAllowanceLoaded: true }),
}));
vi.mock("context/SettingsContext/SettingsContextProvider", () => ({
  useSettings: () => ({
    savedAllowedSlippage: DEFAULT_SLIPPAGE_AMOUNT,
    showCloseSizeInTokens: false,
    expressOrdersEnabled: io.expressOrdersEnabled,
  }),
}));
vi.mock("context/ConnectModalContext/ConnectModalContext", () => ({ useConnectModal: () => ({}) }));
vi.mock("lib/chains/getMultipleWalletExtensionsChainError", () => ({
  useMultipleWalletExtensionsChainError: () => ({}),
}));
vi.mock("lib/useHasOutdatedUi", () => ({ useHasOutdatedUi: () => false }));
vi.mock("lib/metrics/reportHandledRejection", () => ({ reportHandledRejection: () => io.report }));
// Mount the real submit control and selectors, not network-backed warnings or unrelated fee panels.
vi.mock("components/Modal/Modal", () => ({
  default: ({ isVisible, children }: { isVisible: boolean; children: ReactNode }) =>
    isVisible ? <section role="dialog">{children}</section> : null,
}));
vi.mock("components/TradeBox/ExpressTradingWarningCard", () => ({ ExpressTradingWarningCard: () => null }));
vi.mock("components/TokenSelector/TokenSelector", () => ({ default: () => null }));
vi.mock("components/PositionSeller/MarginDestinationDialog", () => ({ MarginDestinationDialog: () => null }));
vi.mock("components/PositionSeller/PositionSellerAdvancedDisplayRows", () => ({
  PositionSellerAdvancedRows: () => null,
}));
vi.mock("components/PositionSeller/rows/PositionSellerPriceImpactFeesRow", () => ({
  PositionSellerPriceImpactFeesRow: () => null,
}));

const wagmiConfig = {};
const connector = { uid: "first" };
const connectedWallet = {
  account: MOCK_ACCOUNT,
  chainId: ARBITRUM,
  connector,
  connectorClient: {
    account: { address: MOCK_ACCOUNT },
    chain: { id: ARBITRUM, name: "Arbitrum" },
    transport: { request: io.walletAction },
  },
  signer: { address: MOCK_ACCOUNT, sendTransaction: io.walletAction },
};
const liveAccount = { isConnected: true, address: MOCK_ACCOUNT, chainId: ARBITRUM, connector };
async function offlineEstimate(): Promise<never> {
  throw new Error("No fee estimate available");
}
const provider = { getFeeData: offlineEstimate };

const market = createMockMarketInfo();
const long = createMockPositionInfo({ account: MOCK_ACCOUNT, marketInfo: market, isLong: true });
const short = createMockPositionInfo({ account: MOCK_ACCOUNT, marketInfo: market, isLong: false });
const watched = createMockPositionInfo({ account: "0x1111111111111111111111111111111111111111", marketInfo: market });
const positions = { [long.key]: long, [short.key]: short, [watched.key]: watched };
const base = createMockSyntheticsState({
  marketInfo: market,
  account: MOCK_ACCOUNT,
  positionsInfoData: positions,
  tokensData: {
    [ETH_TOKEN.address]: ETH_TOKEN,
    [USDC_TOKEN.address]: USDC_TOKEN,
    [NATIVE_ETH_TOKEN.address]: NATIVE_ETH_TOKEN,
  },
});
const loadingBalances = { initializedTokenMints: undefined, data: undefined, isLoading: true, error: undefined };
function offlineTradingConfig(enabled: boolean) {
  return {
    provider: () => new Map(),
    fallback: { [unstable_serialize(["solanaTrading", ARBITRUM])]: enabled },
    revalidateOnMount: false,
  };
}
const tradingEnabled = offlineTradingConfig(true);
const tradingDisabled = offlineTradingConfig(false);

function Surface({
  positionKey,
  state = base,
  viewedAccount = state.globals.account,
}: {
  positionKey: string | undefined;
  state?: typeof base;
  viewedAccount?: string;
}) {
  const position = positionKey ? state.globals.positionsInfo.positionsInfoData?.[positionKey] : undefined;
  const positionSeller = usePositionSellerState(ARBITRUM, position, undefined, io.network ?? ARBITRUM);
  const value = useMemo(
    () => ({
      ...state,
      positionSeller,
      globals: {
        ...state.globals,
        account: viewedAccount,
        closingPositionKey: positionKey,
        setClosingPositionKey: io.close,
        gasLimits: MOCK_GAS_LIMITS,
        gasPrice: MOCK_GAS_PRICE,
      },
    }),
    [positionKey, positionSeller, state, viewedAccount]
  );
  return (
    <MemoryRouter>
      <I18nProvider i18n={i18n}>
        <StateCtx.Provider value={value}>
          {io.network === SOLANA_NETWORK_ID ? (
            <PositionSeller />
          ) : (
            <EvmOrderTxnSenderProvider>
              <PositionSeller />
            </EvmOrderTxnSenderProvider>
          )}
        </StateCtx.Provider>
      </I18nProvider>
    </MemoryRouter>
  );
}

const stopDeferreds: Array<() => Promise<unknown>> = [];
const operations: Promise<unknown>[] = [];

function fixtureDeferred<T>() {
  const gate = Promise.withResolvers<T>();
  // A refused dispatch may never consume its wallet promise. Observe it before teardown can reject it.
  const settled = gate.promise.catch(() => undefined);
  stopDeferreds.push(() => {
    gate.reject(new Error("PositionSeller fixture closed"));
    return settled;
  });
  return gate;
}

function observeOperation<T>(promise: Promise<T>): Promise<T> {
  operations.push(promise);
  return promise;
}

async function drainFixture() {
  await act(async () => {
    await Promise.all(stopDeferreds.splice(0).map((stop) => stop()));
    await Promise.allSettled(operations.splice(0));
  });
}

function submitLong(positionKey = long.key, viewedAccount?: string) {
  const quote = fixtureDeferred<undefined>();
  const submission = fixtureDeferred<never>();
  io.quote = quote.promise;
  vi.mocked(sendWalletTransaction).mockReturnValue(submission.promise);
  const view = render(<Surface positionKey={positionKey} viewedAccount={viewedAccount} />);
  fireEvent.click(view.getByRole("button", { name: "Close Long" }));
  // Establish that a click really entered the estimate wait; a disabled or disconnected form is not a pass.
  expect(view.getByRole("button", { name: "Creating order..." }).hasAttribute("disabled")).toBe(true);
  expect(io.send).not.toHaveBeenCalled();
  return { view, quote, submission };
}

beforeEach(() => {
  i18n.load("en", {});
  i18n.activate("en");
  vi.clearAllMocks();
  io.network = undefined;
  io.srcChainId = undefined;
  io.quote = undefined;
  io.expressOrdersEnabled = false;
  io.liveAccount.mockReturnValue(liveAccount);
  metrics.orderCreationTracker = new OrderCreationTracker();
  vi.spyOn(metrics, "pushEvent").mockImplementation(() => undefined);
});
afterEach(async () => {
  try {
    await drainFixture();
  } finally {
    cleanup();
    vi.restoreAllMocks();
  }
  expect(unexpectedRequests.splice(0)).toEqual([]);
});
afterAll(() => {
  vi.unstubAllGlobals();
  expect(unexpectedRequests).toEqual([]);
});

describe("PositionSeller pending quote target", () => {
  it.each(["another position", "same-wallet A to B to A", "close and reopen", "unmount"] as const)(
    "does not dispatch A after %s",
    async (change) => {
      const { view, quote } = submitLong();
      if (change === "unmount") {
        view.unmount();
      } else if (change === "another position" || change === "same-wallet A to B to A") {
        view.rerender(<Surface positionKey={short.key} />);
        expect(view.getByRole("button", { name: "Close Short" })).toBeTruthy();
        if (change === "same-wallet A to B to A") {
          view.rerender(<Surface positionKey={long.key} />);
          expect(view.getByRole("button", { name: "Close Long" }).hasAttribute("disabled")).toBe(false);
        }
      } else {
        view.rerender(<Surface positionKey={undefined} />);
        expect(view.queryByRole("dialog")).toBeNull();
        view.rerender(<Surface positionKey={long.key} />);
        expect(view.getByRole("button", { name: "Close Long" })).toBeTruthy();
      }
      await act(async () => {
        quote.resolve(undefined);
      });
      expect(io.send).not.toHaveBeenCalled();
      expect(io.close).not.toHaveBeenCalled();
      expect(io.report).not.toHaveBeenCalled();
    }
  );

  it.each(["resolves", "rejects"] as const)(
    "drops only the abandoned close when a second submission has the same creation key and the old quote %s",
    async (outcome) => {
      const registrations = vi.spyOn(metrics.orderCreationTracker, "expect");
      const now = Date.now();
      const clock = vi.spyOn(Date, "now").mockReturnValue(now);
      const { view, quote: abandonedQuote, submission } = submitLong();
      view.rerender(<Surface positionKey={short.key} />);
      expect(view.getByRole("button", { name: "Close Short" })).toBeTruthy();

      const currentQuote = fixtureDeferred<undefined>();
      io.quote = currentQuote.promise;
      clock.mockReturnValue(now + 1);
      view.rerender(<Surface positionKey={long.key} />);
      fireEvent.click(view.getByRole("button", { name: "Close Long" }));
      expect(registrations).toHaveBeenCalledTimes(2);
      const [[abandonedId, keys], [currentId, currentKeys]] = registrations.mock.calls;
      expect(keys).toHaveLength(1);
      expect(currentKeys).toEqual(keys);
      expect(currentId).not.toBe(abandonedId);

      const rejection = new Error("Abandoned estimate rejected");
      await act(async () => {
        if (outcome === "rejects") abandonedQuote.reject(rejection);
        else abandonedQuote.resolve(undefined);
      });
      expect(io.report.mock.calls).toEqual(outcome === "rejects" ? [[rejection]] : []);
      expect(io.send).not.toHaveBeenCalled();
      expect(metrics.pushEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          event: "decreasePosition.failed",
          data: expect.objectContaining({ metricId: abandonedId, chainId: ARBITRUM, place: "positionSeller" }),
        })
      );
      await act(async () => {
        currentQuote.resolve(undefined);
      });
      expect(io.send).toHaveBeenCalledOnce();

      // Exercise the real tracker fallback with opaque lookup keys; no receipt or order event is delivered.
      expect(metrics.orderCreationTracker.trackCreated(keys[0], "current-lookup")).toEqual({
        metricId: currentId,
        hasMoreCreations: false,
      });
      expect(metrics.orderCreationTracker.trackCreated(keys[0], "later-lookup")).toBeUndefined();
      await act(async () => {
        submission.reject(new Error("Send rejected"));
      });
      expect(io.close).not.toHaveBeenCalled();
    }
  );

  it("keeps A open and does not send if its estimate rejects", async () => {
    const registrations = vi.spyOn(metrics.orderCreationTracker, "expect");
    const { view, quote } = submitLong();
    expect(registrations).toHaveBeenCalledOnce();
    const [[metricId, keys]] = registrations.mock.calls;
    expect(keys).toHaveLength(1);
    const rejection = new Error("Estimate rejected");
    await act(async () => {
      quote.reject(rejection);
    });
    expect(io.report).toHaveBeenCalledWith(rejection);
    expect(metrics.pushEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "decreasePosition.failed",
        data: expect.objectContaining({ metricId, errorContext: "submit" }),
      })
    );
    expect(metrics.orderCreationTracker.trackCreated(keys[0], "later-lookup")).toBeUndefined();
    expect(io.send).not.toHaveBeenCalled();
    expect(io.close).not.toHaveBeenCalled();
    expect(view.getByRole("button", { name: "Close Long" }).hasAttribute("disabled")).toBe(false);
  });

  it("checks the position owner rather than the pinned dashboard account in both directions", async () => {
    const first = submitLong(watched.key, MOCK_ACCOUNT);
    await act(async () => {
      first.quote.resolve(undefined);
    });
    expect(io.send).not.toHaveBeenCalled();
    expect(sendWalletTransaction).not.toHaveBeenCalled();
    expect(io.close).not.toHaveBeenCalled();
    first.view.unmount();

    const second = submitLong(long.key, watched.account);
    await act(async () => {
      second.quote.resolve(undefined);
    });
    expect(io.send).toHaveBeenCalledOnce();
    expect(io.send.mock.calls[0][0].orderBatch.createOrderParams[0].receiver).toBe(long.account);
    expect(sendWalletTransaction).toHaveBeenCalledOnce();
    await act(async () => {
      second.submission.reject(new Error("Send rejected"));
    });
    expect(io.close).not.toHaveBeenCalled();
  });

  it("drops the request before any EVM transaction event when only the live connector changes", async () => {
    const registrations = vi.spyOn(metrics.orderCreationTracker, "expect");
    const submitted = vi.spyOn(TxnEventBuilder.prototype, "Submitted");
    const { view, quote } = submitLong();
    const [[metricId, keys]] = registrations.mock.calls;
    expect(keys).toHaveLength(1);
    // Wagmi can already know about the change before React rerenders the same account/position.
    io.liveAccount.mockReturnValue({ ...liveAccount, connector: { uid: "second" } });
    await act(async () => {
      quote.resolve(undefined);
    });
    expect(io.send).not.toHaveBeenCalled();
    expect(submitted).not.toHaveBeenCalled();
    expect(sendWalletTransaction).not.toHaveBeenCalled();
    expect(io.walletAction).not.toHaveBeenCalled();
    expect(metrics.pushEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "decreasePosition.failed",
        data: expect.objectContaining({ metricId, errorContext: "submit" }),
      })
    );
    expect(metrics.orderCreationTracker.trackCreated(keys[0], "later-lookup")).toBeUndefined();
    expect(view.getByRole("button", { name: "Close Long" }).hasAttribute("disabled")).toBe(false);
    expect(io.close).not.toHaveBeenCalled();
  });

  it("leaves a callback-reported simulation rejection to the unchanged EVM sender", async () => {
    const registrations = vi.spyOn(metrics.orderCreationTracker, "expect");
    const drop = vi.spyOn(metrics.orderCreationTracker, "drop");
    const submitted = vi.spyOn(TxnEventBuilder.prototype, "Submitted");
    const { quote } = submitLong();
    const [[metricId, keys]] = registrations.mock.calls;
    const rejection = new Error("Cannot read the simulation block");
    // simulateExecution obtains the cached UI public client; bind the rejection to its actual block read.
    const client = getPublicClientWithRpc(ARBITRUM);
    vi.spyOn(client, "estimateGas").mockImplementation(offlineEstimate);
    const readBlock = vi.spyOn(client, "multicall").mockRejectedValue(rejection);
    const wallet = await vi.importActual<{ sendWalletTransaction: typeof sendWalletTransaction }>(
      "lib/transactions/sendWalletTransaction"
    );
    vi.mocked(sendWalletTransaction).mockImplementationOnce(wallet.sendWalletTransaction);
    await act(async () => {
      quote.resolve(undefined);
    });
    expect(io.send).toHaveBeenCalledOnce();
    await act(async () => {
      await expect(operations[0]).rejects.toBe(rejection);
    });
    expect(submitted).toHaveBeenCalledOnce();
    expect(sendWalletTransaction).toHaveBeenCalledOnce();
    expect(readBlock).toHaveBeenCalledOnce();
    expect(readBlock).toHaveBeenCalledWith(
      expect.objectContaining({
        contracts: [
          expect.objectContaining({ functionName: "getCurrentBlockTimestamp" }),
          expect.objectContaining({ functionName: "arbBlockNumber" }),
        ],
      })
    );
    expect(io.walletAction).not.toHaveBeenCalled();
    expect(drop.mock.calls).toEqual([[metricId]]);
    expect(metrics.pushEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "decreasePosition.failed",
        data: expect.objectContaining({ metricId, errorContext: "simulation" }),
      })
    );
    expect(metrics.pushEvent).not.toHaveBeenCalledWith(
      expect.objectContaining({
        event: "decreasePosition.failed",
        data: expect.objectContaining({ errorContext: "submit" }),
      })
    );
    expect(metrics.orderCreationTracker.trackCreated(keys[0], "later-lookup")).toBeUndefined();
    expect(io.report).toHaveBeenCalledWith(rejection);
    expect(io.close).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "sends once for unchanged A and never retries a refused send (switch after dispatch: %s)",
    async (switchAfterDispatch) => {
      const drop = vi.spyOn(metrics.orderCreationTracker, "drop");
      const { view, quote, submission } = submitLong();
      await act(async () => {
        quote.resolve(undefined);
      });
      expect(io.send).toHaveBeenCalledOnce();
      const { orderBatch } = io.send.mock.calls[0][0];
      expect(orderBatch.origin).toBe("close");
      expect(orderBatch.target).toEqual({ positionKey: long.key, orderKey: undefined });
      expect(orderBatch.evmTxnParams?.createOrderParams[0].orderPayload.numbers.sizeDeltaUsd).toBe(long.sizeInUsd);
      if (switchAfterDispatch) view.rerender(<Surface positionKey={short.key} />);
      const rejection = new Error("Send rejected");
      await act(async () => {
        submission.reject(rejection);
      });
      expect(io.report).toHaveBeenCalledWith(rejection);
      expect(drop).not.toHaveBeenCalled();
      expect(metrics.pushEvent).not.toHaveBeenCalledWith(expect.objectContaining({ event: "decreasePosition.failed" }));
      expect(io.send).toHaveBeenCalledOnce();
      expect(io.close).not.toHaveBeenCalled();
      expect(
        view.getByRole("button", { name: switchAfterDispatch ? "Close Short" : "Close Long" }).hasAttribute("disabled")
      ).toBe(false);
    }
  );

  it.each(["full", "partial", "pending Check"] as const)("preserves the Solana %s close path", async (mode) => {
    const [
      { GmsolOrderTxnSenderProvider },
      { makePosition, tokensData, usd },
      { gmsolOrderSubmitter },
      pending,
      { solanaActiveSession },
      { SolanaWalletSessionContext },
    ] = await Promise.all([
      import("domain/gmsol/orderActions/GmsolOrderTxnSenderProvider"),
      import("domain/gmsol/orderActions/__tests__/orderBatchScenario"),
      import("domain/gmsol/transactions/GmsolOrderSubmitter"),
      import("domain/gmsol/transactions/pendingSubmission"),
      import("lib/wallets/activeSolanaSession"),
      import("lib/wallets/solanaWalletSession"),
    ]);
    const check = mode === "pending Check";
    const position = makePosition();
    const wallet = {
      address: position.account,
      signTransaction: check ? undefined : io.walletAction,
      isRestoring: false,
      disconnect: undefined,
      wallets: [],
      ready: false,
      rememberConnectedWallet: vi.fn(),
    };
    const state = createMockSyntheticsState({
      marketInfo: position.marketInfo,
      positionsInfoData: { [position.key]: position },
      account: wallet.address,
      tokensData,
    });
    const lease = vi.spyOn(gmsolOrderSubmitter, "acquire");
    const registered = vi.spyOn(metrics.orderCreationTracker, "expect");
    const status = fixtureDeferred<never>();
    // Historical trade-create fixture signature. The offline status read below cannot confirm it.
    const signature = "2mELxgpT2XgxiZH1xGs2MLnF48jP8CrLruffBPCEUWUarrySQFE8R8fpoyK3Rm5xR2H5fgMJdmMsm1fsCWYVHRZ";
    io.network = SOLANA_NETWORK_ID;
    setAbFlagEnabled("solanaNetwork", true);
    setIsSolanaNetworkSelected(true);
    solanaActiveSession.publishWallet(wallet);
    try {
      if (check) {
        pending.setPendingGmsolSubmission(wallet.address, {
          signature,
          origin: "close",
          positionKey: position.key,
          operation: "create",
          orderAddresses: [],
        });
        io.status.mockReturnValueOnce({ send: () => status.promise });
      } else {
        // Stop the real provider after it validates and maps this order, before signing or any transport.
        lease.mockReturnValue(undefined);
      }
      const view = render(
        <SWRConfig value={check ? tradingDisabled : tradingEnabled}>
          <GmxSdkProvider>
            <SolanaWalletSessionContext.Provider value={wallet}>
              <GmsolOrderTxnSenderProvider
                globals={state.globals}
                balances={loadingBalances}
                selectedMarketAddress={position.marketAddress}
                tradeboxIsMarket={false}
              >
                <Surface positionKey={position.key} state={state} />
              </GmsolOrderTxnSenderProvider>
            </SolanaWalletSessionContext.Provider>
          </GmxSdkProvider>
        </SWRConfig>
      );
      if (check) {
        fireEvent.click(view.getByRole("button", { name: "Check transaction status" }));
        expect(io.status).toHaveBeenCalledWith([signature], { searchTransactionHistory: true });
        expect(view.getByRole("button", { name: "Checking transaction status..." }).hasAttribute("disabled")).toBe(
          true
        );
        await act(async () => {
          status.reject(new Error("Status unavailable"));
        });
        expect(pending.getPendingGmsolSubmission(wallet.address)?.signature).toBe(signature);
        expect(registered).not.toHaveBeenCalled();
        expect(io.send).not.toHaveBeenCalled();
      } else {
        if (mode === "partial") {
          fireEvent.change(view.container.querySelector<HTMLInputElement>('[data-qa="amount-input-input"]')!, {
            target: { value: "100" },
          });
        }
        await act(async () => {
          fireEvent.click(view.getByRole("button", { name: mode === "full" ? "Close Long" : "Decrease Long" }));
        });
        expect(io.send).toHaveBeenCalledOnce();
        expect(io.send.mock.calls[0][0].orderBatch).toMatchObject({
          origin: "close",
          target: { positionKey: position.key },
          evmTxnParams: undefined,
          createOrderParams: [
            { receiver: position.account, sizeDeltaUsd: mode === "full" ? position.sizeInUsd : 100n * usd },
          ],
        });
      }
      expect(lease).toHaveBeenCalledOnce();
      expect(lease).toHaveBeenCalledWith(
        expect.objectContaining({ owner: wallet.address, holder: check ? "check" : "send" })
      );
      expect(io.walletAction).not.toHaveBeenCalled();
      expect(sendWalletTransaction).not.toHaveBeenCalled();
      expect(io.close).not.toHaveBeenCalled();
    } finally {
      await drainFixture();
      cleanup();
      pending.setPendingGmsolSubmission(wallet.address, undefined);
      solanaActiveSession.publishWallet(undefined);
      setIsSolanaNetworkSelected(false);
      setAbFlagEnabled("solanaNetwork", false);
    }
  });
});

describe("PositionSeller while GMX Account trading is paused TRD-256", () => {
  const pausedFlags = { isExpressAvailable: { enabled: false, createdAt: "", updatedAt: "" } };
  const pausedBase = { ...base, uiFlags: pausedFlags };

  beforeEach(() => {
    io.expressOrdersEnabled = true;
  });

  const gmxAccountLong: typeof long = { ...long, lastSrcChainId: BigInt(SOURCE_BASE_MAINNET) };

  const getPausedState = (walletEth: bigint, position = gmxAccountLong) => {
    const eth = { ...NATIVE_ETH_TOKEN, balance: walletEth, walletBalance: walletEth };
    return {
      ...createMockSyntheticsState({
        marketInfo: market,
        account: MOCK_ACCOUNT,
        positionsInfoData: { ...positions, [long.key]: position },
        tokensData: { [ETH_TOKEN.address]: ETH_TOKEN, [USDC_TOKEN.address]: USDC_TOKEN, [eth.address]: eth },
      }),
      uiFlags: pausedFlags,
    };
  };

  it("keeps the Arbitrum close as a wallet transaction and shows the ETH fee a short wallet needs", async () => {
    io.closeTxnCost.mockResolvedValue({ isInsufficientFunds: true });
    const view = render(<Surface positionKey={long.key} state={getPausedState(0n)} />);
    const button = await view.findByRole("button", { name: "Insufficient ETH in wallet" });
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(view.getByText(/Insufficient ETH in your Wallet for gas/)).toBeTruthy();
    expect(view.getAllByText("Network fee").length).toBeGreaterThan(0);
  });

  it("counts the close transaction's gas on top of the keeper fee", async () => {
    io.closeTxnCost.mockResolvedValue({ gasCost: 2n * 10n ** 18n });
    const short = render(<Surface positionKey={long.key} state={getPausedState(10n ** 18n)} />);
    expect((await short.findByRole("button", { name: "Insufficient ETH in wallet" })).hasAttribute("disabled")).toBe(
      true
    );
    // the 2 ETH of gas is in the amount the wallet needs, next to the much smaller keeper fee
    expect(short.container.textContent).toMatch(/Network fee-2\.\d*[1-9]\d*\sETH/);
    short.unmount();

    io.closeTxnCost.mockResolvedValue({ gasCost: 1n });
    const enough = render(<Surface positionKey={long.key} state={getPausedState(10n ** 18n)} />);
    expect((await enough.findByRole("button", { name: /^Close / })).hasAttribute("disabled")).toBe(false);
    expect(enough.queryByText(/Insufficient ETH in your Wallet for gas/)).toBeNull();
    expect(enough.getByText(/so this close is sent from your wallet/)).toBeTruthy();
  });

  it("leaves a wallet close that never used the GMX Account to its usual checks", async () => {
    io.closeTxnCost.mockImplementation(() => new Promise<undefined>(() => undefined));
    try {
      const view = render(<Surface positionKey={long.key} state={getPausedState(0n, long)} />);
      expect((await view.findByRole("button", { name: /^Close / })).hasAttribute("disabled")).toBe(false);
      expect(io.closeTxnCost).not.toHaveBeenCalled();
      expect(view.queryByText(/so this close is sent from your wallet/)).toBeNull();
    } finally {
      io.closeTxnCost.mockImplementation(async () => undefined);
    }
  });

  it("waits for the gas estimate before offering the close, and falls back to the keeper fee when it stalls", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    io.closeTxnCost.mockImplementation(() => new Promise<undefined>(() => undefined));
    try {
      const view = render(<Surface positionKey={long.key} state={getPausedState(10n ** 18n)} />);
      expect((await view.findByRole("button", { name: "Loading..." })).hasAttribute("disabled")).toBe(true);

      await act(async () => {
        vi.advanceTimersByTime(10_000);
      });
      expect((await view.findByRole("button", { name: /^Close / })).hasAttribute("disabled")).toBe(false);
    } finally {
      vi.useRealTimers();
      io.closeTxnCost.mockImplementation(async () => undefined);
    }
  });

  it("offers a switch to Arbitrum instead of a GMX Account close from another network", () => {
    io.srcChainId = SOURCE_BASE_MAINNET;
    const view = render(<Surface positionKey={long.key} state={pausedBase} />);
    fireEvent.click(view.getByRole("button", { name: "Switch to Arbitrum to close" }));
    expect(switchNetwork).toHaveBeenCalledWith(ARBITRUM, true, { fallbackToAppSelectionOnError: true });
    expect(io.send).not.toHaveBeenCalled();
    expect(view.getByText(/GMX Account trading is paused/)).toBeTruthy();
  });
});

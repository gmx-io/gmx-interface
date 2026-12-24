import { i18n } from "@lingui/core";
import { act, cleanup, waitFor } from "@testing-library/react";
import { MemoryRouter, useHistory } from "react-router-dom";
import { zeroHash } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setAbFlagEnabled } from "config/ab";
import { ARBITRUM, AVALANCHE, SOLANA_NETWORK_ID } from "config/chains";
import {
  SELECTED_NETWORK_LOCAL_STORAGE_KEY,
  SELECTED_NETWORK_WAS_APP_SELECTED_LOCAL_STORAGE_KEY,
} from "config/localStorage";
import { setIsSolanaNetworkSelected } from "config/solanaNetwork";
import { SolanaOrderTxnSenderContext } from "domain/solana/solanaOrderTxnSender";
import type { ExpressTxnParams } from "domain/synthetics/express";
import { renderHookProbe } from "domain/testUtils/renderHookProbe";
import type { WalletCallsBatch } from "lib/transactions/sendWalletCalls";
import { getWrappedToken } from "sdk/configs/tokens";
import { getRawRelayerParams } from "sdk/utils/express";
import type { OrderChangeConfig } from "sdk/utils/orderChanges/types";
import { DecreasePositionSwapType, OrderType } from "sdk/utils/orders/types";
import { getBatchExternalCalls, type BatchOrderTxnParams } from "sdk/utils/orderTransactions";

import { EvmOrderTxnSenderProvider } from "../EvmOrderTxnSenderProvider";
import { getIsOrderBatchSent, OrderBatchEntryList, OrderTxnOrigin, type OrderBatch } from "../orderBatch";
import { getOrderTxnButtonOverride, getOrderTxnSender } from "../orderTxnSender";
import { useEvmOrderTxnSender } from "../useEvmOrderTxnSender";
import { useIsCurrentOrderTxnTarget, useOrderTxnSender } from "../useOrderTxnSender";

const boundary = vi.hoisted(() => ({
  send: vi.fn(),
  retryToast: vi.fn(),
  connectorClient: vi.fn(),
  wallet: vi.fn(),
  liveAccount: vi.fn(),
  config: vi.fn(),
  rpc: vi.fn(),
  network: vi.fn(),
  srcChain: vi.fn(),
  event: vi.fn(),
  orderChangeConfig: undefined as OrderChangeConfig | undefined,
  gasPrice: 10n ** 10n,
}));
vi.mock("@wagmi/core", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getAccount: boundary.liveAccount,
  getConnectorClient: boundary.connectorClient,
}));
vi.mock("domain/synthetics/orderChanges/orderChangeRetryToast", () => ({
  showOrderChangeRetryToast: boundary.retryToast,
}));
vi.mock("wagmi", async (importOriginal) => ({ ...(await importOriginal<object>()), useConfig: boundary.config }));
vi.mock("lib/chains", () => {
  const latestNetworkRef = {
    get current() {
      return { networkId: boundary.network(), srcChainId: boundary.srcChain() };
    },
  };
  return { useChainId: () => ({ ...latestNetworkRef.current, latestNetworkRef }) };
});
vi.mock("lib/wallets/useWallet", () => ({ default: boundary.wallet }));
vi.mock("lib/rpc", () => ({ useJsonRpcProvider: boundary.rpc }));
vi.mock("context/SyntheticsStateContext/selectors/globalSelectors", () => ({
  selectChainId: () => ARBITRUM,
  selectAccount: () => boundary.wallet()?.account,
  selectGasPrice: () => boundary.gasPrice,
}));
vi.mock("context/SyntheticsStateContext/utils", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSelector: (select: () => unknown) => select(),
}));
vi.mock("context/SyntheticsStateContext/selectors/orderChangesSelectors", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  selectOrderChangeConfig: () => boundary.orderChangeConfig,
  selectPendingOrderChanges: () => ({}),
  selectLoadingOrderKeys: () => new Set(),
}));
vi.mock("context/SyntheticsStateContext/selectors/settingsSelectors", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  selectExpressOrdersEnabled: () => false,
}));
vi.mock("domain/synthetics/orders/useOrderTxnCallbacks", () => ({
  useOrderTxnCallbacks: () => ({ makeOrderTxnCallback: () => boundary.event }),
}));
vi.mock("domain/synthetics/orders/sendBatchOrderTxn", () => ({ sendBatchOrderTxn: boundary.send }));

const FEE_GAS_PRICE = 10n ** 10n;
const account = "0x0000000000000000000000000000000000000001";
const signer = { address: account };
const provider = { network: ARBITRUM };
const connector = { uid: "selected-wallet", id: "io.rabby" };
const otherConnector = { uid: "other-wallet", id: "io.metamask" };
const connectorClient = { chain: { id: ARBITRUM, name: "Arbitrum" }, account: { address: account }, transport: {} };
const connected = { account, signer, connector, connectorClient, chainId: ARBITRUM };
const liveAccount = { address: account, connector, chainId: ARBITRUM, isConnected: true };
const wagmiConfig = { id: "mounted-provider" };
const orderKey = `0x${"ab".repeat(32)}`;
const encoded = { createOrderParams: [], updateOrderParams: [], cancelOrderParams: [{ orderKey }] };
const target = { orderKey, positionKey: undefined };
const orderBatch: OrderBatch = { ...encoded, evmTxnParams: encoded, origin: OrderTxnOrigin.Cancel, target };
const request = {
  orderBatch,
  isGmxAccount: false,
  expressParams: undefined,
  simulationParams: undefined,
  tokenPermits: undefined,
  walletCallsBatch: undefined,
  callback: undefined,
};

beforeEach(() => {
  i18n.load("en", {});
  i18n.activate("en");
  setAbFlagEnabled("solanaNetwork", true);
  setIsSolanaNetworkSelected(false);
  boundary.wallet.mockReturnValue(connected);
  boundary.config.mockReturnValue(wagmiConfig);
  boundary.liveAccount.mockReturnValue(liveAccount);
  boundary.network.mockReturnValue(ARBITRUM);
  boundary.rpc.mockReturnValue({ provider });
  boundary.gasPrice = FEE_GAS_PRICE;
});
afterEach(() => {
  cleanup();
  localStorage.removeItem(SELECTED_NETWORK_LOCAL_STORAGE_KEY);
  localStorage.removeItem(SELECTED_NETWORK_WAS_APP_SELECTED_LOCAL_STORAGE_KEY);
  setIsSolanaNetworkSelected(false);
  setAbFlagEnabled("solanaNetwork", false);
  boundary.orderChangeConfig = undefined;
  vi.resetAllMocks();
});

it("completes a batch only when every create, update and cancel was sent once, independent of order", () => {
  const token = getWrappedToken(ARBITRUM);
  const batch: OrderBatch = {
    ...orderBatch,
    evmTxnParams: undefined,
    createOrderParams: [
      {
        chainId: ARBITRUM,
        orderType: OrderType.MarketSwap,
        receiver: account,
        payTokenAddress: token.address,
        payTokenAmount: 1n,
        receiveTokenAddress: token.address,
        swapPath: [],
        externalSwapQuote: undefined,
        minOutputAmount: 1n,
        executionFeeAmount: 0n,
        executionGasLimit: 0n,
        allowedSlippage: 0,
        triggerRatio: undefined,
        referralCode: undefined,
        uiFeeReceiver: undefined,
        autoCancel: false,
        validFromTime: 0n,
      },
    ],
    updateOrderParams: [
      {
        chainId: ARBITRUM,
        indexTokenAddress: token.address,
        orderKey,
        orderType: OrderType.LimitDecrease,
        sizeDeltaUsd: 1n,
        triggerPrice: 1n,
        acceptablePrice: 1n,
        minOutputAmount: 0n,
        autoCancel: false,
        validFromTime: 0n,
        decreasePositionSwapType: DecreasePositionSwapType.NoSwap,
        executionFeeTopUp: 0n,
      },
    ],
  };
  const create = { list: OrderBatchEntryList.Create, index: 0 };
  const update = { list: OrderBatchEntryList.Update, index: 0 };
  const cancel = { list: OrderBatchEntryList.Cancel, index: 0 };
  for (const [sentEntries, expected] of [
    [[cancel, create, update], true],
    [[create, create, cancel], false],
    [[create, update, { ...cancel, index: 1 }], false],
    [[cancel, update], false],
    [[], false],
  ] as const) {
    expect(getIsOrderBatchSent({ orderBatch: batch, result: { sentEntries } })).toBe(expected);
  }
  const empty = { ...orderBatch, cancelOrderParams: [] };
  expect(getIsOrderBatchSent({ orderBatch: empty, result: { sentEntries: [] } })).toBe(false);
});

describe("order transaction dispatch", () => {
  it("routes by the selected network, never to an EVM wallet when the Solana provider is absent", async () => {
    const evmSender = renderHookProbe(useEvmOrderTxnSender, undefined).result.current;
    const solanaSender = { ...evmSender, isWalletReady: false };
    expect(getOrderTxnSender({ networkId: ARBITRUM, evmSender, solanaSender })).toBe(evmSender);
    expect(getOrderTxnSender({ networkId: AVALANCHE, evmSender, solanaSender: undefined })).toBe(evmSender);
    expect(getOrderTxnSender({ networkId: SOLANA_NETWORK_ID, evmSender, solanaSender })).toBe(solanaSender);
    const unavailable = getOrderTxnSender({ networkId: SOLANA_NETWORK_ID, evmSender, solanaSender: undefined });
    expect(unavailable.blockingError.buttonErrorMessage).toBe("Loading...");
    expect(unavailable.isWalletOwner(account)).toBe(false);
    expect(unavailable.getTriggerOrdersError("market")).toBe("Loading...");
    expect(unavailable.getIsOrderBatchSendable(orderBatch)).toBe(false);
    await expect(unavailable.sendOrderTxn(request)).rejects.toThrow("Solana order sender is unavailable");
    expect(boundary.send).not.toHaveBeenCalled();
  });

  it("uses the selected network in the form hook even while EVM has a signer and the legacy SDK still has an EVM chain", async () => {
    const solana = {
      ...getOrderTxnSender({ networkId: SOLANA_NETWORK_ID, evmSender: undefined, solanaSender: undefined }),
      busyReason: "Provider holding the Solana order lease",
    };
    boundary.network.mockReturnValue(SOLANA_NETWORK_ID);
    const withProvider = renderHookProbe(
      () => [useOrderTxnSender(), useOrderTxnSender()],
      undefined,
      ({ children }) =>
        boundary.network() === SOLANA_NETWORK_ID ? (
          <SolanaOrderTxnSenderContext.Provider value={solana}>{children}</SolanaOrderTxnSenderContext.Provider>
        ) : (
          <EvmOrderTxnSenderProvider>{children}</EvmOrderTxnSenderProvider>
        )
    );
    expect(withProvider.result.current).toEqual([solana, solana]);
    const withoutProvider = renderHookProbe(useOrderTxnSender, undefined);
    await expect(withoutProvider.result.current.sendOrderTxn(request)).rejects.toThrow(
      "Solana order sender is unavailable"
    );
    expect(boundary.rpc).not.toHaveBeenCalled();
    expect(boundary.wallet).not.toHaveBeenCalled();
    boundary.network.mockReturnValue(ARBITRUM);
    withProvider.rerender();
    for (const sender of withProvider.result.current) {
      expect(sender.makeOrderTxnCallback({}).network).toBe("evm");
      expect(sender.getIsOrderBatchSendable(orderBatch)).toBe(true);
    }
    expect(boundary.rpc).toHaveBeenCalledOnce();
    expect(boundary.send).not.toHaveBeenCalled();
  });

  it("refuses the other callback tag, missing encoding, and unavailable EVM signing inputs before sending", async () => {
    const view = renderHookProbe(useEvmOrderTxnSender, undefined);
    const solanaCallback = { network: "solana", callback: vi.fn() } as const;
    await expect(view.result.current.sendOrderTxn({ ...request, callback: solanaCallback })).rejects.toThrow(
      "Order callback belongs to another network"
    );
    await expect(
      view.result.current.sendOrderTxn({ ...request, orderBatch: { ...orderBatch, evmTxnParams: undefined } })
    ).rejects.toThrow("EVM order encoding is required");
    for (const [hasSigner, hasProvider] of [
      [false, true],
      [true, false],
    ]) {
      boundary.wallet.mockReturnValue({ account, signer: hasSigner ? signer : undefined });
      boundary.rpc.mockReturnValue({ provider: hasProvider ? provider : undefined });
      view.rerender();
      expect(view.result.current.isWalletReady).toBe(hasSigner);
      expect(view.result.current.getIsOrderBatchSendable(orderBatch)).toBe(false);
      await expect(view.result.current.sendOrderTxn(request)).rejects.toThrow(
        "EVM order signer and provider are required"
      );
    }
    expect(solanaCallback.callback).not.toHaveBeenCalled();
    expect(boundary.send).not.toHaveBeenCalled();
  });

  it("uses the connected wallet, not the viewed account or order RPC, for owner-only actions", () => {
    const active = "0x00000000000000000000000000000000000000aB";
    boundary.wallet.mockReturnValue({ ...connected, account: active, signer: { address: active.toLowerCase() } });
    boundary.liveAccount.mockReturnValue({ ...liveAccount, address: active.toLowerCase() });
    boundary.rpc.mockReturnValue({ provider: undefined });
    const view = renderHookProbe(() => {
      const sender = useEvmOrderTxnSender();
      // Action eligibility is queried during the first form render, not just after effects or a second render.
      return { sender, ownsPosition: sender.isWalletOwner(active) };
    }, undefined);
    const { sender, ownsPosition } = view.result.current;
    expect(ownsPosition).toBe(true);
    expect(boundary.liveAccount).toHaveBeenCalledWith(wagmiConfig);
    expect(sender.isWalletOwner(active.toLowerCase())).toBe(true);
    expect(sender.isWalletOwner(account)).toBe(false);
    expect(sender.isWalletOwner(undefined)).toBe(false);
    expect(sender.getTriggerOrdersError("market")).toBeUndefined();
    expect(sender.getIsOrderBatchSendable(orderBatch)).toBe(false);
    boundary.wallet.mockReturnValue({ ...connected, account: active, signer: { address: account } });
    view.rerender();
    expect(view.result.current.ownsPosition).toBe(false);
    expect(sender.isWalletOwner(active)).toBe(false);
    expect(boundary.send).not.toHaveBeenCalled();
  });

  it.each([
    "current",
    "solana-before-render",
    "network-away-and-back",
    "wagmi-config",
    "wallet-chain",
    "account",
    "connector",
    "disconnect",
    "unmount",
  ])("admits only a current EVM sender after the estimate resumes (%s)", async (change) => {
    let consumerMounted = true;
    const view = renderHookProbe(useOrderTxnSender, undefined, ({ children }) => (
      <EvmOrderTxnSenderProvider>{consumerMounted ? children : null}</EvmOrderTxnSenderProvider>
    ));
    const captured = view.result.current;
    const callback = captured.makeOrderTxnCallback({});
    const estimate = Promise.withResolvers<void>();
    const wait = vi.fn();
    boundary.send.mockResolvedValue({ wait });
    const sent = estimate.promise.then(() => captured.sendOrderTxn({ ...request, callback }));
    if (change === "solana-before-render") setIsSolanaNetworkSelected(true);
    if (change === "network-away-and-back") {
      boundary.network.mockReturnValue(AVALANCHE);
      view.rerender();
      boundary.network.mockReturnValue(ARBITRUM);
      view.rerender();
    }
    if (change === "wallet-chain") boundary.liveAccount.mockReturnValue({ ...liveAccount, chainId: AVALANCHE });
    if (change === "account")
      boundary.liveAccount.mockReturnValue({ ...liveAccount, address: "0x0000000000000000000000000000000000000002" });
    if (change === "connector") boundary.liveAccount.mockReturnValue({ ...liveAccount, connector: otherConnector });
    if (change === "disconnect") boundary.liveAccount.mockReturnValue({ isConnected: false });
    if (change === "wagmi-config") {
      boundary.config.mockReturnValue({ id: "another-provider" });
      view.rerender();
    }
    if (change === "unmount") {
      consumerMounted = false;
      view.rerender();
    }
    expect(captured.isWalletOwner(account)).toBe(change === "current");
    estimate.resolve();
    if (change === "current") {
      await expect(sent).resolves.toMatchObject({
        wait,
        sentEntries: [{ list: OrderBatchEntryList.Cancel, index: 0 }],
      });
      expect(boundary.send).toHaveBeenCalledOnce();
    } else {
      await expect(sent).rejects.toThrow("Order submission network or wallet changed");
      expect(boundary.send).not.toHaveBeenCalled();
      expect(boundary.event).not.toHaveBeenCalled();
    }
  });

  it.each(["app-network", "wallet", "user-chain", "internal-round-trip"] as const)(
    "admits only the original session or an explicit signing-chain round trip after dispatch: %s",
    async (change) => {
      const sourceChain = 8453;
      const updateChain = (chainId: number) => {
        boundary.wallet.mockReturnValue({ ...connected, chainId });
        boundary.liveAccount.mockReturnValue({ ...liveAccount, chainId });
      };
      updateChain(sourceChain);
      const view = renderHookProbe(useEvmOrderTxnSender, undefined);
      const gate = Promise.withResolvers<void>();
      const transport = vi.fn();
      boundary.send.mockImplementation(async ({ validateSubmission }) => {
        await gate.promise;
        if (change === "internal-round-trip") {
          validateSubmission(ARBITRUM);
          updateChain(sourceChain);
          view.rerender();
        }
        validateSubmission();
        transport();
        return { wait: vi.fn() };
      });
      const sent = view.result.current.sendOrderTxn(request);
      if (change === "app-network") setIsSolanaNetworkSelected(true);
      if (change === "wallet") boundary.liveAccount.mockReturnValue({ ...liveAccount, connector: otherConnector });
      if (change === "internal-round-trip" || change === "user-chain") {
        updateChain(ARBITRUM);
        view.rerender();
      }
      gate.resolve();
      if (change === "internal-round-trip") {
        await sent;
        expect(transport).toHaveBeenCalledOnce();
      } else {
        await expect(sent).rejects.toThrow("Transaction cancelled");
        expect(transport).not.toHaveBeenCalled();
      }
    }
  );

  const recreatedConnector = { ...connector, uid: "same-wallet-recreated" };
  const otherAccount = "0x0000000000000000000000000000000000000002";
  type SessionStep = {
    wallet?: object;
    live?: object;
    network?: number;
    storedNetwork?: number;
    isAppSelected?: boolean;
    srcChain?: number;
    provider?: object;
  };
  const goneWallet = { account: undefined, signer: undefined, connector: undefined, chainId: undefined };
  const goneLive = { isConnected: false, address: undefined, connector: undefined, chainId: undefined };
  const rpcSwitch: SessionStep = { provider: { network: ARBITRUM } };
  it.each<[string, "Express" | "Classic", boolean, (SessionStep | "unmount")[]]>([
    ["RPC endpoint switch", "Express", true, [rpcSwitch]],
    ["rebuilt signer", "Express", true, [{ wallet: { signer: { address: account } } }]],
    ["signer missing for a moment", "Express", true, [{ wallet: { signer: undefined } }, {}]],
    [
      "wallet reconnect",
      "Express",
      true,
      [
        { wallet: goneWallet, live: goneLive },
        { wallet: { connector: recreatedConnector }, live: { connector: recreatedConnector } },
      ],
    ],
    ["trade page left", "Express", true, ["unmount"]],
    ["disconnected wallet", "Express", false, [{ wallet: goneWallet, live: goneLive }]],
    ["another account", "Express", false, [{ wallet: { account: otherAccount }, live: { address: otherAccount } }]],
    ["another wallet", "Express", false, [{ live: { connector: otherConnector } }]],
    ["another wallet network", "Express", false, [{ wallet: { chainId: AVALANCHE }, live: { chainId: AVALANCHE } }]],
    ["another app network", "Express", false, [{ network: AVALANCHE }]],
    ["source chain cleared", "Express", true, [{ srcChain: undefined, storedNetwork: ARBITRUM }]],
    ["source chain deselected in the app", "Express", false, [{ srcChain: undefined, isAppSelected: true }]],
    ["another source chain", "Express", false, [{ srcChain: 4326, storedNetwork: 4326 }]],
    ["another account after the page is left", "Express", false, ["unmount", { live: { address: otherAccount } }]],
    ["another app network after the page is left", "Express", false, ["unmount", { storedNetwork: AVALANCHE }]],
    ["RPC endpoint switch", "Classic", false, [rpcSwitch]],
    ["trade page left", "Classic", false, ["unmount"]],
    ["recreated connector", "Classic", false, [{ live: { connector: recreatedConnector } }]],
  ])("after dispatch, %s: %s order sent = %s TRD-403", async (_, mode, isSent, steps) => {
    boundary.srcChain.mockReturnValue(8453);
    localStorage.setItem(SELECTED_NETWORK_LOCAL_STORAGE_KEY, "8453");
    const view = renderHookProbe(useEvmOrderTxnSender, undefined);
    const signature = Promise.withResolvers<void>();
    const transport = vi.fn();
    boundary.send.mockImplementation(async ({ validateSubmission }) => {
      await signature.promise;
      validateSubmission();
      transport();
      return { wait: vi.fn() };
    });
    const expressParams = mode === "Express" ? ({} as ExpressTxnParams) : undefined;
    const sent = view.result.current.sendOrderTxn({ ...request, expressParams }).catch((error) => error.message);
    let isMounted = true;
    for (const step of steps) {
      if (step === "unmount") {
        view.unmount();
        isMounted = false;
        continue;
      }
      boundary.wallet.mockReturnValue({ ...connected, ...step.wallet });
      boundary.liveAccount.mockReturnValue({ ...liveAccount, ...step.live });
      boundary.network.mockReturnValue(step.network ?? ARBITRUM);
      boundary.srcChain.mockReturnValue("srcChain" in step ? step.srcChain : 8453);
      boundary.rpc.mockReturnValue({ provider: step.provider ?? provider });
      if (step.isAppSelected) localStorage.setItem(SELECTED_NETWORK_WAS_APP_SELECTED_LOCAL_STORAGE_KEY, "true");
      if (step.storedNetwork) localStorage.setItem(SELECTED_NETWORK_LOCAL_STORAGE_KEY, String(step.storedNetwork));
      if (isMounted) view.rerender();
    }
    signature.resolve();
    const result = await sent;
    expect(transport).toHaveBeenCalledTimes(isSent ? 1 : 0);
    if (!isSent) expect(result).toBe("Transaction cancelled");
  });

  it.each<[string, boolean, SessionStep | "unmount"]>([
    ["RPC endpoint switch", true, rpcSwitch],
    ["rebuilt signer", true, { wallet: { signer: { address: account } } }],
    ["trade page left", true, "unmount"],
    ["another account", false, { wallet: { account: otherAccount }, live: { address: otherAccount } }],
    ["another app network", false, { network: AVALANCHE }],
  ])(
    "requests the Classic delayed change after %s before the first receipt only for the same wallet: %s",
    async (_, isSent, step) => {
      boundary.orderChangeConfig = {
        delay: 60n,
        maxOraclePriceAge: 300n,
        pausedCancelOrderTypes: [],
        pausedUpdateOrderTypes: [],
      };
      boundary.connectorClient.mockResolvedValue(connectorClient);
      const close = {
        orderPayload: { orderType: OrderType.MarketDecrease },
      } as unknown as BatchOrderTxnParams["createOrderParams"][number];
      const params = {
        createOrderParams: [close],
        updateOrderParams: [],
        cancelOrderParams: [{ orderKey, orderType: OrderType.LimitIncrease }],
      };
      const receipt = Promise.withResolvers<{ status: string }>();
      const transport = vi.fn();
      boundary.send
        .mockResolvedValueOnce({ wait: () => receipt.promise })
        .mockImplementationOnce(async ({ validateSubmission }) => {
          validateSubmission();
          transport();
          return { wait: async () => ({ status: "success" }) };
        });
      const view = renderHookProbe(useEvmOrderTxnSender, undefined);
      await view.result.current.sendOrderTxn({ ...request, orderBatch: { ...orderBatch, evmTxnParams: params } });

      if (step === "unmount") {
        view.unmount();
      } else {
        boundary.wallet.mockReturnValue({ ...connected, ...step.wallet });
        boundary.liveAccount.mockReturnValue({ ...liveAccount, ...step.live });
        boundary.network.mockReturnValue(step.network ?? ARBITRUM);
        boundary.rpc.mockReturnValue({ provider: step.provider ?? provider });
        view.rerender();
      }
      receipt.resolve({ status: "success" });
      await vi.waitFor(() => expect(transport.mock.calls.length + boundary.retryToast.mock.calls.length).toBe(1));

      expect(transport).toHaveBeenCalledTimes(isSent ? 1 : 0);
      expect(boundary.retryToast).toHaveBeenCalledTimes(isSent ? 0 : 1);
    }
  );

  it.each([
    ["RPC endpoint switch", true],
    ["wallet network away and back", false],
    ["source chain away and back", false],
  ])("submits a captured estimate after %s: %s TRD-403", async (change, isSubmitted) => {
    const view = renderHookProbe(useEvmOrderTxnSender, undefined);
    const captured = view.result.current;
    boundary.send.mockResolvedValue({ wait: vi.fn() });
    if (change === "RPC endpoint switch") boundary.rpc.mockReturnValue({ provider: { network: ARBITRUM } });
    if (change === "wallet network away and back")
      boundary.wallet.mockReturnValue({ ...connected, chainId: AVALANCHE });
    if (change === "source chain away and back") boundary.srcChain.mockReturnValue(8453);
    view.rerender();
    boundary.wallet.mockReturnValue(connected);
    boundary.srcChain.mockReturnValue(undefined);
    view.rerender();
    const sent = captured.sendOrderTxn({ ...request, expressParams: {} as ExpressTxnParams });
    if (isSubmitted) await sent;
    else await expect(sent).rejects.toThrow("Order submission network or wallet changed");
    expect(boundary.send).toHaveBeenCalledTimes(isSubmitted ? 1 : 0);
  });

  it.each([
    ["back on the source chain", "Express", 8453, true],
    ["left on the signing chain", "Express", ARBITRUM, true],
    ["left on the signing chain", "Classic", ARBITRUM, false],
    ["moved to a third chain", "Express", AVALANCHE, false],
  ] as const)(
    "after signing on the verification chain with the wallet %s, %s order sent on %s = %s TRD-403",
    async (_, mode, finalChain, isSent) => {
      const moveWallet = (chainId: number) => {
        boundary.wallet.mockReturnValue({ ...connected, chainId });
        boundary.liveAccount.mockReturnValue({ ...liveAccount, chainId });
        localStorage.setItem(SELECTED_NETWORK_LOCAL_STORAGE_KEY, String(chainId));
        localStorage.setItem(SELECTED_NETWORK_WAS_APP_SELECTED_LOCAL_STORAGE_KEY, "true");
        boundary.srcChain.mockReturnValue(chainId === 8453 ? chainId : undefined);
      };
      moveWallet(8453);
      const view = renderHookProbe(useEvmOrderTxnSender, undefined);
      const transport = vi.fn();
      boundary.send.mockImplementation(async ({ validateSubmission }) => {
        moveWallet(ARBITRUM);
        view.rerender();
        validateSubmission(ARBITRUM);
        moveWallet(finalChain);
        view.rerender();
        if (finalChain === 8453) validateSubmission(8453);
        validateSubmission();
        transport();
        return { wait: vi.fn() };
      });
      const expressParams = mode === "Express" ? ({} as ExpressTxnParams) : undefined;
      const sent = view.result.current.sendOrderTxn({ ...request, expressParams });
      if (isSent) await sent;
      else await expect(sent).rejects.toThrow("Transaction cancelled");
      expect(transport).toHaveBeenCalledTimes(isSent ? 1 : 0);
    }
  );

  describe.each(["Classic", "Express", "One-Click"])("%s order after a refused network switch TRD-403", (mode) => {
    const expressParams = mode === "Classic" ? undefined : ({} as ExpressTxnParams);
    if (mode === "One-Click") expressParams!.subaccount = {} as ExpressTxnParams["subaccount"];
    const selectNetwork = (chainId: number) =>
      localStorage.setItem(SELECTED_NETWORK_LOCAL_STORAGE_KEY, String(chainId));

    it.each<[string, boolean, () => void]>([
      ["nothing else changes", true, () => undefined],
      ["the app selects another network", false, () => selectNetwork(8453)],
      [
        "the wallet moves to the refused network",
        false,
        () => boundary.liveAccount.mockReturnValue({ ...liveAccount, chainId: AVALANCHE }),
      ],
      [
        "the account changes",
        false,
        () => boundary.liveAccount.mockReturnValue({ ...liveAccount, address: otherAccount }),
      ],
    ])("goes to the network of the form when %s: %s", async (_, isSent, change) => {
      selectNetwork(ARBITRUM);
      const view = renderHookProbe(useEvmOrderTxnSender, undefined);
      // The wallet refuses, so the app stays on Arbitrum.
      selectNetwork(AVALANCHE);
      view.rerender();
      const transport = vi.fn();
      boundary.send.mockImplementation(async ({ validateSubmission, chainId, batchParams }) => {
        validateSubmission();
        change();
        validateSubmission();
        transport(chainId, batchParams);
        return { wait: vi.fn() };
      });
      const sent = view.result.current.sendOrderTxn({ ...request, expressParams });
      if (isSent) await sent;
      else await expect(sent).rejects.toThrow("Transaction cancelled");
      expect(transport.mock.calls).toEqual(isSent ? [[ARBITRUM, encoded]] : []);
    });
  });

  it("does not forward eth_sendTransaction if the app leaves EVM during ethers' final chain check", async () => {
    const entered = Promise.withResolvers<void>();
    const chain = Promise.withResolvers<string>();
    const requestWallet = vi.fn(async ({ method }: { method: string }) => {
      if (method === "eth_chainId") {
        entered.resolve();
        return chain.promise;
      }
      if (method === "eth_sendTransaction") return orderKey;
      throw new Error(`Unexpected wallet method ${method}`);
    });
    boundary.wallet.mockReturnValue({
      ...connected,
      connectorClient: { ...connectorClient, transport: { request: requestWallet } },
    });
    boundary.send.mockImplementation(async ({ signer }) => {
      await signer.sendTransaction({ chainId: ARBITRUM, to: account, gasLimit: 21_000n, value: 0n });
      return { wait: vi.fn() };
    });
    const sent = renderHookProbe(useEvmOrderTxnSender, undefined).result.current.sendOrderTxn(request);
    await entered.promise;
    setIsSolanaNetworkSelected(true);
    chain.resolve("0xa4b1");
    await expect(sent).rejects.toThrow("Transaction cancelled");
    expect(requestWallet.mock.calls.map(([arg]) => arg.method)).not.toContain("eth_sendTransaction");
  });

  it.each([
    "current",
    "key",
    "key-away-and-back",
    "close-and-reopen",
    "remount",
    "owner",
    "network",
    "route",
    "keyless-pair",
  ])("checks ownership of the actual open form again when its status resolves (%s)", async (change) => {
    const reply = Promise.withResolvers<boolean>();
    const check = vi.fn(() => reply.promise);
    const onChecked = vi.fn();
    const initial = { key: change === "keyless-pair" ? undefined : "A", isOpen: true, scopeKey: "pair-A" };
    const mount = () =>
      renderHookProbe(
        ({ key, isOpen, scopeKey }: typeof initial) => {
          const sender = { ...useEvmOrderTxnSender(), pendingSubmission: { isChecking: false, check } };
          const target = { orderKey: key, positionKey: undefined };
          const isCurrentTarget = useIsCurrentOrderTxnTarget({
            origin: OrderTxnOrigin.Update,
            target,
            isOpen,
            scopeKey,
          });
          const button = getOrderTxnButtonOverride({
            sender,
            origin: OrderTxnOrigin.Update,
            target,
            isSubmitting: false,
            isCurrentTarget,
            onChecked,
          });
          return { history: useHistory(), button, isCurrentTarget };
        },
        initial,
        MemoryRouter
      );
    const view = mount();
    const old = view.result.current;
    const checked = old.button!.onClick!();
    expect(check).toHaveBeenCalledOnce();
    if (change === "key" || change === "key-away-and-back") view.rerender({ ...initial, key: "B" });
    if (change === "key-away-and-back") view.rerender(initial);
    if (change === "close-and-reopen") {
      view.rerender({ ...initial, isOpen: false });
      view.rerender(initial);
    }
    if (change === "remount") {
      view.unmount();
      expect(mount().result.current.isCurrentTarget()).toBe(true);
    }
    if (change === "owner") {
      boundary.wallet.mockReturnValue({ ...connected, account: "other owner" });
      view.rerender(initial);
    }
    if (change === "network") {
      boundary.network.mockReturnValue(SOLANA_NETWORK_ID);
      view.rerender(initial);
    }
    if (change === "route") act(() => old.history.push("/another-target"));
    if (change === "keyless-pair") view.rerender({ ...initial, scopeKey: "pair-B" });
    reply.resolve(true);
    await checked;
    expect(old.isCurrentTarget()).toBe(change === "current");
    expect(onChecked).toHaveBeenCalledTimes(change === "current" ? 1 : 0);
    if (change !== "current") {
      await old.button!.onClick!();
      expect(check).toHaveBeenCalledOnce();
    }
  });

  it("forwards Classic wallet batching and Express options to the frozen sender and preserves its waiter and rejection", async () => {
    const sender = renderHookProbe(useEvmOrderTxnSender, undefined).result.current;
    const callback = sender.makeOrderTxnCallback({ actionName: "Cancel Order" });
    const price = 3_000n * 10n ** 30n;
    const token = { ...getWrappedToken(ARBITRUM), prices: { minPrice: price, maxPrice: price } };
    const permit = {
      owner: account,
      spender: account,
      token: token.address,
      value: 1n,
      deadline: 2_000_000_000n,
      r: zeroHash,
      s: zeroHash,
      v: 27,
      onchainParams: { name: token.name, version: "1", nonce: 0n },
    };
    const express: ExpressTxnParams = {
      chainId: ARBITRUM,
      subaccount: undefined,
      gasPaymentParams: {
        gasPaymentToken: token,
        relayFeeToken: token,
        gasPaymentTokenAddress: token.address,
        relayerFeeTokenAddress: token.address,
        relayerFeeAmount: 1n,
        gasPaymentTokenAmount: 1n,
        totalRelayerFeeTokenAmount: 1n,
        gasPaymentTokenAsCollateralAmount: 0n,
      },
      gasLimit: 100_000n,
      l1GasLimit: 0n,
      gasPrice: 1n,
      executionFeeAmount: 0n,
      classicExecutionFeeAmount: 0n,
      executionGasLimit: 0n,
      estimationMethod: "estimateGas",
      subaccountValidations: undefined,
      gasPaymentValidations: {
        isGasPaymentTokenBalanceLoaded: true,
        isOutGasTokenBalance: false,
        needGasPaymentTokenApproval: false,
        isValid: true,
      },
      isGmxAccount: true,
      relayParamsPayload: getRawRelayerParams({
        chainId: ARBITRUM,
        gasPaymentTokenAddress: token.address,
        relayerFeeTokenAddress: token.address,
        feeParams: { feeToken: token.address, feeAmount: 1n, feeSwapPath: [] },
        externalCalls: getBatchExternalCalls(encoded),
        tokenPermits: [permit],
      }),
    };
    const walletBatch: WalletCallsBatch = {
      calls: [{ to: account, data: "0x" }],
      flow: "trade",
      atomicStatus: undefined,
    };
    const wait = vi.fn().mockResolvedValue({ transactionHash: orderKey, blockNumber: 73, status: "success" });
    boundary.send.mockResolvedValue({ wait });
    for (const options of [
      { isGmxAccount: false, expressParams: undefined, walletCallsBatch: walletBatch, tokenPermits: [permit] },
      { isGmxAccount: true, expressParams: express, walletCallsBatch: undefined, tokenPermits: undefined },
    ]) {
      const simulationParams = { tokensData: { [token.address]: token }, blockTimestampData: undefined };
      const sent = await sender.sendOrderTxn({
        ...request,
        ...options,
        simulationParams,
        batchFlow: "trade",
        callback,
      });
      expect(sent.sentEntries).toEqual([{ list: OrderBatchEntryList.Cancel, index: 0 }]);
      expect(sent.wait).toBe(wait);
      await expect(sent.wait()).resolves.toEqual({ transactionHash: orderKey, blockNumber: 73, status: "success" });
      expect(boundary.send).toHaveBeenLastCalledWith({
        ...options,
        simulationParams,
        batchFlow: "trade",
        chainId: ARBITRUM,
        signer: expect.objectContaining({ address: account }),
        validateSubmission: expect.any(Function),
        provider,
        batchParams: encoded,
        callback: boundary.event,
      });
    }
    const failure = new Error("Wallet rejected");
    boundary.send.mockRejectedValueOnce(failure);
    await expect(sender.sendOrderTxn(request)).rejects.toBe(failure);
  });

  it.each(["success", "failed"] as const)(
    "sends a Classic close first and requests the delayed deposit cancel only after it succeeds: %s",
    async (firstStatus) => {
      boundary.orderChangeConfig = {
        delay: 60n,
        maxOraclePriceAge: 300n,
        pausedCancelOrderTypes: [],
        pausedUpdateOrderTypes: [],
      };
      const close = {
        orderPayload: { orderType: OrderType.MarketDecrease },
      } as unknown as BatchOrderTxnParams["createOrderParams"][number];
      const depositCancel = { orderKey, orderType: OrderType.LimitIncrease };
      const params = { createOrderParams: [close], updateOrderParams: [], cancelOrderParams: [depositCancel] };
      boundary.send.mockResolvedValue({ wait: vi.fn().mockResolvedValue({ status: firstStatus }) });

      const sender = renderHookProbe(useEvmOrderTxnSender, undefined).result.current;
      await sender.sendOrderTxn({ ...request, orderBatch: { ...orderBatch, evmTxnParams: params } });
      await new Promise((resolve) => setTimeout(resolve, 0));

      // a cancel request isn't checked against the gas price TRD-362
      expect(boundary.send.mock.calls.map(([p]) => p.maxGasPrice)).toEqual(
        firstStatus === "success" ? [undefined, undefined] : [undefined]
      );
      expect(boundary.send.mock.calls.map(([p]) => p.batchParams)).toEqual([
        { createOrderParams: [close], updateOrderParams: [], cancelOrderParams: [] },
        ...(firstStatus === "success"
          ? [
              {
                createOrderParams: [],
                updateOrderParams: [],
                cancelOrderParams: [depositCancel],
                isDelayedOrderChange: true,
              },
            ]
          : []),
      ]);
    }
  );

  it("sends delayed TP/SL edits at most at the gas price of the click, not the higher one of their own send TRD-362", async () => {
    boundary.orderChangeConfig = {
      delay: 60n,
      maxOraclePriceAge: 300n,
      pausedCancelOrderTypes: [],
      pausedUpdateOrderTypes: [],
    };
    const increase = {
      orderPayload: { orderType: OrderType.MarketIncrease },
    } as unknown as BatchOrderTxnParams["createOrderParams"][number];
    const tpEdit = {
      params: { orderKey, orderType: OrderType.LimitDecrease },
    } as unknown as BatchOrderTxnParams["updateOrderParams"][number];
    const params = { createOrderParams: [increase], updateOrderParams: [tpEdit], cancelOrderParams: [] };
    const probe = renderHookProbe(useEvmOrderTxnSender, undefined);
    boundary.send.mockResolvedValue({
      wait: vi.fn(async () => {
        boundary.gasPrice = FEE_GAS_PRICE * 2n;
        act(() => probe.rerender());
        return { status: "success" };
      }),
    });

    await probe.result.current.sendOrderTxn({ ...request, orderBatch: { ...orderBatch, evmTxnParams: params } });
    await waitFor(() => expect(boundary.send).toHaveBeenCalledTimes(2));

    expect(boundary.send.mock.calls.map(([p]) => [p.batchParams.updateOrderParams, p.maxGasPrice])).toEqual([
      [[], undefined],
      [[tpEdit], FEE_GAS_PRICE],
    ]);
  });

  it("orders wallet, check and send locks before the record, including the control's own send", () => {
    const base = renderHookProbe(useEvmOrderTxnSender, undefined).result.current;
    const pending = { check: vi.fn(), isChecking: false };
    const states = [
      { ready: false, checking: true, busy: true, own: false, text: undefined },
      { ready: true, checking: true, busy: true, own: true, text: "Checking transaction status..." },
      { ready: true, checking: false, busy: true, own: true, text: undefined },
      { ready: true, checking: false, busy: true, own: false, text: "Busy" },
      { ready: true, checking: false, busy: false, own: false, text: "Check transaction status" },
    ];
    for (const { ready, checking, busy, own, text } of states) {
      const sender = {
        ...base,
        isWalletReady: ready,
        pendingSubmission: { ...pending, isChecking: checking },
        busyReason: busy ? "Busy" : undefined,
        blockingError: { buttonErrorMessage: "Disconnected data source" },
      };
      const button = getOrderTxnButtonOverride({
        sender,
        origin: orderBatch.origin,
        target,
        isSubmitting: own,
        isCurrentTarget: () => true,
        onChecked: vi.fn(),
      });
      expect(button?.text).toBe(text);
      if (button) {
        expect(button.disabled).toBe(checking || busy);
        expect(typeof button.onClick).toBe(button.disabled ? "undefined" : "function");
      }
    }
  });
});

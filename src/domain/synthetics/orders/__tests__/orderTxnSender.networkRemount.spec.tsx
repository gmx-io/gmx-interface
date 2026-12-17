import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { ARBITRUM, AVALANCHE, SOURCE_BASE_MAINNET } from "config/chains";
import {
  SELECTED_NETWORK_LOCAL_STORAGE_KEY,
  SELECTED_NETWORK_WAS_APP_SELECTED_LOCAL_STORAGE_KEY,
  SELECTED_SETTLEMENT_CHAIN_ID_KEY,
} from "config/localStorage";
import { ChainContextProvider } from "context/ChainContext/ChainContext";
import { GmxAccountContextProvider } from "context/GmxAccountContext/GmxAccountContext";
import { useGmxAccountSettlementChainId } from "context/GmxAccountContext/hooks";
import type { ExpressTxnParams } from "domain/synthetics/express";
import { useChainId } from "lib/chains";

import { OrderTxnOrigin } from "../orderBatch";
import { useEvmOrderTxnSender } from "../useEvmOrderTxnSender";

const wallet = vi.hoisted(() => {
  const address = "0x0000000000000000000000000000000000000001";
  const chainId = 8453;
  const connector = { uid: "wallet", id: "io.rabby" };
  return {
    live: { address, connector, chainId, isConnected: true },
    connected: {
      account: address,
      signer: { address },
      connector,
      connectorClient: { chain: { id: chainId, name: "Base" }, account: { address }, transport: {} },
      chainId,
    },
    config: {},
    rpc: { provider: {} },
  };
});
const send = vi.hoisted(() => vi.fn());
vi.mock("@wagmi/core", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getAccount: () => wallet.live,
  watchAccount: () => () => undefined,
}));
vi.mock("wagmi", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useAccount: () => wallet.live,
  useConfig: () => wallet.config,
}));
vi.mock("lib/wallets/useWallet", () => ({ default: () => wallet.connected }));
vi.mock("lib/rpc", () => ({ useJsonRpcProvider: () => wallet.rpc }));
vi.mock("lib/rpc/useRpcUrls", () => ({ syncEvmRpcTracking: vi.fn() }));
vi.mock("domain/multichain/useChainIdSearchParam", () => ({ useChainIdSearchParam: vi.fn() }));
vi.mock("domain/multichain/useEmptyGmxAccounts", () => ({ useEmptyGmxAccounts: () => ({}) }));
vi.mock("context/SyntheticsStateContext/utils", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useSelector: () => useChainId().chainId,
}));
vi.mock("domain/synthetics/orders/useOrderTxnCallbacks", () => ({ useOrderTxnCallbacks: () => ({}) }));
vi.mock("domain/synthetics/orders/sendBatchOrderTxn", () => ({ sendBatchOrderTxn: send }));

let sender: ReturnType<typeof useEvmOrderTxnSender>;
let setSettlementChainId: ReturnType<typeof useGmxAccountSettlementChainId>[1];

function TradePage() {
  sender = useEvmOrderTxnSender();
  return null;
}

function Routes({ isTradePage }: { isTradePage: boolean }) {
  [, setSettlementChainId] = useGmxAccountSettlementChainId();
  const { networkId } = useChainId();
  // The same key as SWRConfigWithKey in App.tsx.
  return <div key={networkId}>{isTradePage && <TradePage />}</div>;
}

const app = (isTradePage: boolean) => (
  <GmxAccountContextProvider>
    <ChainContextProvider>
      <Routes isTradePage={isTradePage} />
    </ChainContextProvider>
  </GmxAccountContextProvider>
);

function selectNetwork(chainId: number) {
  localStorage.setItem(SELECTED_NETWORK_LOCAL_STORAGE_KEY, String(chainId));
  localStorage.setItem(SELECTED_NETWORK_WAS_APP_SELECTED_LOCAL_STORAGE_KEY, "true");
  document.dispatchEvent(new CustomEvent("networkChange", { detail: { chainId } }));
}

beforeEach(() => {
  localStorage.setItem(SELECTED_SETTLEMENT_CHAIN_ID_KEY, String(ARBITRUM));
  selectNetwork(SOURCE_BASE_MAINNET);
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.resetAllMocks();
});

const toAvalanche = () => setSettlementChainId(AVALANCHE);
const toArbitrum = () => setSettlementChainId(ARBITRUM);
const leavePage = (view: ReturnType<typeof render>) => view.rerender(app(false));

it.each<[string, boolean, number, ((view: ReturnType<typeof render>) => void)[]]>([
  ["nothing changes", true, SOURCE_BASE_MAINNET, []],
  ["the settlement chain changes", false, SOURCE_BASE_MAINNET, [toAvalanche]],
  ["the settlement chain changes and comes back", true, SOURCE_BASE_MAINNET, [toAvalanche, toArbitrum]],
  ["the trade page is left", true, SOURCE_BASE_MAINNET, [leavePage]],
  ["the settlement chain changes after the page is left", false, SOURCE_BASE_MAINNET, [leavePage, toAvalanche]],
  ["a source chain is picked after the page is left", false, ARBITRUM, [leavePage, () => selectNetwork(8453)]],
])("when %s, a signed order or its relay retry is sent = %s TRD-403", async (_, isSent, startNetwork, changes) => {
  selectNetwork(startNetwork);
  const view = render(app(true));
  const gate = Promise.withResolvers<void>();
  const relay = vi.fn();
  send.mockImplementation(async ({ validateSubmission, chainId }) => {
    validateSubmission();
    await gate.promise;
    validateSubmission();
    relay(chainId);
    return { wait: vi.fn() };
  });
  const orderKey = `0x${"ab".repeat(32)}`;
  const encoded = { createOrderParams: [], updateOrderParams: [], cancelOrderParams: [{ orderKey }] };
  const sent = sender
    .sendOrderTxn({
      orderBatch: {
        ...encoded,
        evmTxnParams: encoded,
        origin: OrderTxnOrigin.Cancel,
        target: { orderKey, positionKey: undefined },
      },
      isGmxAccount: true,
      expressParams: {} as ExpressTxnParams,
      simulationParams: undefined,
      tokenPermits: undefined,
      walletCallsBatch: undefined,
      callback: undefined,
    })
    .catch((error) => error.message);
  for (const change of changes) act(() => change(view));
  gate.resolve();
  expect(await sent).toEqual(
    isSent ? expect.objectContaining({ wait: expect.any(Function) }) : "Transaction cancelled"
  );
  expect(relay.mock.calls).toEqual(isSent ? [[ARBITRUM]] : []);
});

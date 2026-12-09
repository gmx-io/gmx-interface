import { type PropsWithChildren, useLayoutEffect, useMemo, useState } from "react";
import { SWRConfig, unstable_serialize } from "swr";

import { getIsSolanaNetworkEnabled, setAbFlagEnabled } from "config/ab";
import { ARBITRUM } from "config/chains";
import { getIsSolanaNetworkSelected, setIsSolanaNetworkSelected } from "config/solanaNetwork";
import { selectSetEditingOrderState } from "context/SyntheticsStateContext/selectors/orderEditorSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { GmsolOrderTxnSenderProvider } from "domain/gmsol/orderActions/GmsolOrderTxnSenderProvider";
import { gmsolOrderSubmitter } from "domain/gmsol/transactions/GmsolOrderSubmitter";
import type { GmsolOrderAction } from "domain/gmsol/transactions/types";
import { CtAppProviders } from "domain/testUtils/CtAppProviders";
import { mockWagmiConfig, noop } from "domain/testUtils/mockSyntheticsState";
import { MockSyntheticsStateProvider } from "domain/testUtils/MockSyntheticsStateProvider";
import { solanaActiveSession } from "lib/wallets/activeSolanaSession";
import { SolanaWalletSessionContext } from "lib/wallets/solanaWalletSession";
import { OrderType } from "sdk/utils/orders/types";

import {
  loadOrders,
  makeApiOrder,
  makePosition,
  marketInfo,
  marketsInfoData,
  owner,
  tokensData,
  usd,
} from "./orderBatchScenario";

type Outgoing =
  | { type: Exclude<GmsolOrderAction["type"], "update"> }
  | {
      type: "update";
      order: string;
      owner: string;
      size: string | null;
      trigger: string | null;
      acceptable: string | null;
    };

const orderKey = "8qbHbw2BbbTHBW1sbeqakYXVKRQM8Ne7pLK7m6CVfeR";
const position = makePosition();
const positions = { [position.key]: position };
const balances = { initializedTokenMints: undefined, data: undefined, isLoading: false, error: undefined };
const offlineSWR = {
  provider: () => new Map(),
  fallback: { [unstable_serialize(["solanaTrading", ARBITRUM])]: true },
  revalidateOnMount: false,
  revalidateOnFocus: false,
  revalidateOnReconnect: false,
};

function OpenOrder({ children }: PropsWithChildren) {
  const globals = useSelector((s) => s.globals);
  const setEditing = useSelector(selectSetEditingOrderState);
  return (
    <GmsolOrderTxnSenderProvider
      globals={globals}
      balances={balances}
      selectedMarketAddress={marketInfo.marketTokenAddress}
      tradeboxIsMarket={false}
    >
      <button type="button" onClick={() => setEditing({ orderKey, source: "PositionsList" })}>
        Open order
      </button>
      {children}
    </GmsolOrderTxnSenderProvider>
  );
}

/** Observe actual dispatch. The offline RPC fixture refuses preparation, before any wallet prompt. */
export default function GmsolOrderEditorFixture({
  storedTriggerUsd,
  storedSizeUsd = 100,
  positionLoaded = true,
  limitIncrease = false,
  offline = false,
  children,
}: PropsWithChildren<{
  storedTriggerUsd: number;
  storedSizeUsd?: number;
  positionLoaded?: boolean;
  limitIncrease?: boolean;
  offline?: boolean;
}>) {
  const [ready, setReady] = useState(false);
  const [requests, setRequests] = useState<Outgoing[]>([]);
  const [signRequests, setSignRequests] = useState(0);
  const wallet = useMemo(
    () => ({
      address: owner,
      isRestoring: false,
      disconnect: undefined,
      wallets: [],
      ready: false,
      rememberConnectedWallet: noop,
      signTransaction: async () => {
        setSignRequests((count) => count + 1);
        throw Error("A disabled test transport must never reach wallet signing");
      },
    }),
    []
  );
  useLayoutEffect(() => {
    const previouslySelected = getIsSolanaNetworkSelected();
    const previouslyEnabled = getIsSolanaNetworkEnabled();
    setAbFlagEnabled("solanaNetwork", true);
    setIsSolanaNetworkSelected(true);
    solanaActiveSession.publishWallet(wallet);

    // Observe the actual outgoing action at the lease boundary. Delegate the acquisition and the submission unchanged.
    const acquire = gmsolOrderSubmitter.acquire;
    gmsolOrderSubmitter.acquire = function (request) {
      const lease = acquire.call(this, request);
      if (!lease) return undefined;
      return {
        ...lease,
        submit(action, options) {
          const submission = offline
            ? Promise.reject(new Error("Offline order editor test"))
            : lease.submit(action, options);
          const entry: Outgoing =
            action.type === "update"
              ? {
                  type: action.type,
                  order: action.order.address,
                  owner: action.order.owner,
                  size: action.changes.sizeDeltaUsd?.toString() ?? null,
                  trigger: action.changes.triggerPrice?.toString() ?? null,
                  acceptable: action.changes.acceptablePrice?.toString() ?? null,
                }
              : { type: action.type };
          setRequests((previous) => [...previous, entry]);
          return submission;
        },
      };
    };
    setReady(true);
    return () => {
      gmsolOrderSubmitter.acquire = acquire;
      solanaActiveSession.publishWallet(undefined);
      setIsSolanaNetworkSelected(previouslySelected);
      setAbFlagEnabled("solanaNetwork", previouslyEnabled);
    };
  }, [offline, wallet]);

  const orders = useMemo(
    () =>
      loadOrders(
        makeApiOrder(orderKey, {
          ...(limitIncrease
            ? {
                orderType: OrderType.LimitIncrease,
                sizeDeltaUsd: 100n * usd + usd / 1_000n,
                initialCollateralDeltaAmount: 1_000_000_000n,
              }
            : { sizeDeltaUsd: BigInt(storedSizeUsd) * usd }),
          triggerPrice: (BigInt(storedTriggerUsd) * usd) / 10n ** BigInt(marketInfo.indexToken.decimals),
          acceptablePrice: 0n,
        })
      ),
    [limitIncrease, storedSizeUsd, storedTriggerUsd]
  );
  if (!ready) return null;
  return (
    <SWRConfig value={offlineSWR}>
      <CtAppProviders wagmiConfig={mockWagmiConfig} autoConnect={false}>
        <SolanaWalletSessionContext.Provider value={wallet}>
          <MockSyntheticsStateProvider
            accountOverride={owner}
            marketsInfoData={marketsInfoData}
            tokensData={tokensData}
            positionsInfoData={positionLoaded ? positions : undefined}
            ordersInfoData={orders}
          >
            <output data-qa="refetched-trigger">{storedTriggerUsd}</output>
            <output data-qa="outgoing-updates">{JSON.stringify(requests)}</output>
            <output data-qa="wallet-prompts">{signRequests}</output>
            <OpenOrder>{children}</OpenOrder>
          </MockSyntheticsStateProvider>
        </SolanaWalletSessionContext.Provider>
      </CtAppProviders>
    </SWRConfig>
  );
}

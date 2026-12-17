import { getAccount } from "@wagmi/core";
import type { JsonRpcProvider } from "ethers";
import noop from "lodash/noop";
import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { useConfig } from "wagmi";

import {
  SELECTED_NETWORK_LOCAL_STORAGE_KEY,
  SELECTED_NETWORK_WAS_APP_SELECTED_LOCAL_STORAGE_KEY,
} from "config/localStorage";
import { getIsSolanaNetworkSelected } from "config/solanaNetwork";
import { selectChainId } from "context/SyntheticsStateContext/selectors/globalSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { useChainId } from "lib/chains";
import { TransactionCancelledError } from "lib/errors/transactionCancelledError";
import { useJsonRpcProvider } from "lib/rpc";
import type { WalletSigner } from "lib/wallets";
import { clientToSigner } from "lib/wallets/useEthersSigner";
import useWallet from "lib/wallets/useWallet";

import { getOrderBatchEntryRefs } from "./orderBatch";
import type { OrderTxnSender } from "./orderTxnSender";
import { sendBatchOrderTxn } from "./sendBatchOrderTxn";
import { useOrderTxnCallbacks } from "./useOrderTxnCallbacks";

export type EvmOrderTxnSender = OrderTxnSender & {
  signer: WalletSigner | undefined;
  provider: JsonRpcProvider | undefined;
};

export function useEvmOrderTxnSender(): EvmOrderTxnSender {
  const chainId = useSelector(selectChainId);
  const { networkId, srcChainId, latestNetworkRef } = useChainId();
  const config = useConfig();
  const { account, signer, connector, connectorClient, chainId: walletChainId } = useWallet();
  const connectorUid = connector?.uid;
  const connectorId = connector?.id;
  const signerAddress = signer?.address;
  const { provider } = useJsonRpcProvider(chainId);
  const { makeOrderTxnCallback } = useOrderTxnCallbacks();
  // The verification-chain round trip replaces the wallet signer, but not the order's owner or settlement network.
  const ownerSession = useMemo(
    () => ({ config, networkId, chainId, account, connectorUid, connectorId }),
    [config, networkId, chainId, account, connectorUid, connectorId]
  );
  const mountedOwner = useRef<typeof ownerSession>();
  const session = useMemo(
    () => ({
      owner: ownerSession,
      srcChainId,
      signer,
      walletChainId,
      provider,
      retired: false,
    }),
    [ownerSession, srcChainId, signer, walletChainId, provider]
  );
  // Kept after unmount, when an order can still be waiting for its signature.
  const latestChainId = useRef(chainId);
  useLayoutEffect(() => {
    mountedOwner.current = session.owner;
    latestChainId.current = session.owner.chainId;
    session.retired = false;
    return () => {
      session.retired = true;
      mountedOwner.current = undefined;
    };
  }, [session]);
  // Unlike `session`, outlives an RPC endpoint switch and a rebuilt signer.
  const walletSession = useMemo(
    () => ({ owner: ownerSession, signerAddress, srcChainId, walletChainId, retired: false }),
    [ownerSession, signerAddress, srcChainId, walletChainId]
  );
  useLayoutEffect(() => {
    walletSession.retired = false;
    return () => {
      walletSession.retired = true;
    };
  }, [walletSession]);
  const matchesWallet = useCallback(
    (owner: string | undefined, expectedWalletChainId: number | undefined, isConnectorRecreationAllowed = false) => {
      if (
        !owner ||
        !ownerSession.account ||
        !session.signer ||
        !ownerSession.connectorUid ||
        expectedWalletChainId === undefined ||
        ownerSession.networkId !== ownerSession.chainId ||
        getIsSolanaNetworkSelected()
      )
        return false;
      const address = ownerSession.account.toLowerCase();
      if (owner.toLowerCase() !== address || session.signer.address.toLowerCase() !== address) return false;
      const wallet = getAccount(ownerSession.config);
      return (
        wallet.isConnected &&
        wallet.address?.toLowerCase() === address &&
        wallet.chainId === expectedWalletChainId &&
        (isConnectorRecreationAllowed
          ? wallet.connector?.id === ownerSession.connectorId
          : wallet.connector?.uid === ownerSession.connectorUid)
      );
    },
    [ownerSession, session]
  );
  const isWalletOwner = useCallback<OrderTxnSender["isWalletOwner"]>(
    (owner) => !walletSession.retired && matchesWallet(owner, walletSession.walletChainId),
    [matchesWallet, walletSession]
  );

  return useMemo(
    (): EvmOrderTxnSender => ({
      signer,
      provider,
      isWalletReady: Boolean(account && signer),
      isWalletOwner,
      blockingError: {},
      busyReason: undefined,
      pendingSubmission: undefined,
      getOrderBatchError: () => ({}),
      getTriggerOrdersError: () => undefined,
      getIsOrderBatchSendable: (orderBatch) =>
        Boolean(orderBatch?.evmTxnParams && signer && connectorClient && provider),
      getNativeFeeReserve: () => undefined,
      registerNativePayWrapped: () => noop,
      makeOrderTxnCallback: (ctx) => ({ network: "evm", callback: makeOrderTxnCallback(ctx) }),
      sendOrderTxn: async ({ orderBatch, callback, ...options }) => {
        if (callback?.network === "solana") throw new Error("Order callback belongs to another network");
        if (!orderBatch.evmTxnParams) throw new Error("EVM order encoding is required");
        if (!signer || !provider || !connectorClient?.account) {
          throw new Error("EVM order signer and provider are required");
        }
        // Estimates can outlive a network/owner change. Read the actual signing wallet before the first event.
        if (
          !account ||
          !isWalletOwner(account) ||
          connectorClient.account.address.toLowerCase() !== account.toLowerCase()
        ) {
          throw new Error("Order submission network or wallet changed");
        }
        const isExpress = options.expressParams !== undefined;
        // Read here, not on render: a network switch the wallet refused changes it without changing the app's network.
        const selectedNetwork = localStorage.getItem(SELECTED_NETWORK_LOCAL_STORAGE_KEY);
        let lastInternalChainId: number | undefined;
        const validateSubmission = (internalWalletChainId?: number) => {
          const currentNetwork = localStorage.getItem(SELECTED_NETWORK_LOCAL_STORAGE_KEY);
          // A signature stays valid when the wallet refuses to switch back from the verification chain.
          const isLeftOnInternalChain =
            isExpress &&
            lastInternalChainId !== undefined &&
            getAccount(session.owner.config).chainId === lastInternalChainId;
          const expected = internalWalletChainId ?? (isLeftOnInternalChain ? lastInternalChainId : walletChainId);
          const isInternalRoundTrip = lastInternalChainId !== undefined || internalWalletChainId !== undefined;
          const latestNetwork = latestNetworkRef.current;
          // A wallet reconnect also clears the source chain, but only the user's own choice sets this flag.
          const isSourceChainSelected =
            latestNetwork.srcChainId !== session.srcChainId &&
            localStorage.getItem(SELECTED_NETWORK_WAS_APP_SELECTED_LOCAL_STORAGE_KEY) === "true";
          // Express compares values: an RPC endpoint switch, a wallet reconnect or leaving the page replaces or retires
          // the session, but must not drop an order the user signed for the same owner and networks.
          const isSessionChanged = isExpress
            ? latestNetwork.networkId !== session.owner.networkId ||
              latestChainId.current !== chainId ||
              (isSourceChainSelected && !isInternalRoundTrip)
            : mountedOwner.current !== session.owner || (session.retired && !isInternalRoundTrip);
          if (
            isSessionChanged ||
            !matchesWallet(account, expected, isExpress) ||
            (currentNetwork !== selectedNetwork &&
              currentNetwork !== String(expected) &&
              !(internalWalletChainId === walletChainId && currentNetwork === String(lastInternalChainId)))
          ) {
            throw new TransactionCancelledError();
          }
          if (internalWalletChainId !== undefined) lastInternalChainId = internalWalletChainId;
        };
        // ethers queues requests even after sendTransaction/signTypedData. Guard the captured transport as well.
        const guardedSigner = clientToSigner(connectorClient, account, validateSubmission);
        try {
          const result = await sendBatchOrderTxn({
            ...options,
            chainId,
            signer: guardedSigner,
            provider,
            batchParams: orderBatch.evmTxnParams,
            callback: callback?.callback,
            validateSubmission,
          });
          return { sentEntries: getOrderBatchEntryRefs(orderBatch), wait: result.wait };
        } finally {
          guardedSigner.provider.destroy();
        }
      },
    }),
    [
      account,
      chainId,
      connectorClient,
      isWalletOwner,
      latestNetworkRef,
      makeOrderTxnCallback,
      matchesWallet,
      provider,
      session,
      signer,
      walletChainId,
    ]
  );
}

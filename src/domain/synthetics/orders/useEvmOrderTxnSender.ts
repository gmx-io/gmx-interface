import { getAccount, getConnectorClient } from "@wagmi/core";
import type { JsonRpcProvider } from "ethers";
import noop from "lodash/noop";
import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { useLatest } from "react-use";
import { useConfig } from "wagmi";

import { tryGetContract } from "config/contracts";
import {
  SELECTED_NETWORK_LOCAL_STORAGE_KEY,
  SELECTED_NETWORK_WAS_APP_SELECTED_LOCAL_STORAGE_KEY,
} from "config/localStorage";
import { getIsSolanaNetworkSelected } from "config/solanaNetwork";
import { selectChainId, selectGasPrice } from "context/SyntheticsStateContext/selectors/globalSelectors";
import {
  selectOrderChangeConfig,
  selectLoadingOrderKeys,
  selectPendingOrderChanges,
} from "context/SyntheticsStateContext/selectors/orderChangesSelectors";
import { selectExpressOrdersEnabled } from "context/SyntheticsStateContext/selectors/settingsSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { getOrderChangeBatchError, routeOrderChangeBatch } from "domain/synthetics/orderChanges/orderChangeBatch";
import { showOrderChangeRetryToast } from "domain/synthetics/orderChanges/orderChangeRetryToast";
import { useChainId } from "lib/chains";
import { TransactionCancelledError } from "lib/errors/transactionCancelledError";
import { reportHandledRejection } from "lib/metrics/reportHandledRejection";
import { useJsonRpcProvider } from "lib/rpc";
import type { TxnCallback } from "lib/transactions/types";
import type { WalletSigner } from "lib/wallets";
import { clientToSigner } from "lib/wallets/useEthersSigner";
import useWallet from "lib/wallets/useWallet";
import { OrderChangeBatchRoute } from "sdk/utils/orderChanges/types";
import type { BatchOrderTxnParams } from "sdk/utils/orderTransactions";

import { getOrderBatchEntryRefs } from "./orderBatch";
import type { OrderTxnSender } from "./orderTxnSender";
import { type BatchOrderTxnCtx, sendBatchOrderTxn } from "./sendBatchOrderTxn";
import { useOrderTxnCallbacks } from "./useOrderTxnCallbacks";

// the second transaction of a Classic batch carries only delayed changes
const NO_EXTRA_SEND_OPTIONS = {
  expressParams: undefined,
  simulationParams: undefined,
  tokenPermits: undefined,
  walletCallsBatch: undefined,
  batchFlow: undefined,
};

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
  const orderChangeConfig = useSelector(selectOrderChangeConfig);
  const pendingOrderChanges = useSelector(selectPendingOrderChanges);
  const loadingOrderKeys = useSelector(selectLoadingOrderKeys);
  const isExpressOrdersEnabled = useSelector(selectExpressOrdersEnabled);
  const latestGasPrice = useLatest(useSelector(selectGasPrice));
  const isOrderChangeAvailable = tryGetContract(chainId, "OrderChangeHandler") !== undefined;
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
      getOrderBatchError: ({ orderBatch, isGmxAccount }) => {
        const buttonErrorMessage = orderBatch?.evmTxnParams
          ? getOrderChangeBatchError({
              batchParams: orderBatch.evmTxnParams,
              config: orderChangeConfig,
              isOrderChangeAvailable,
              pendingOrderChanges,
              loadingOrderKeys,
              // only a relay router creates orders next to a delayed change; Express can still fall back to Classic
              canCreateOrders: isGmxAccount || isExpressOrdersEnabled,
            })
          : undefined;

        return buttonErrorMessage ? { buttonErrorMessage } : {};
      },
      getTriggerOrdersError: () => undefined,
      getIsOrderBatchSendable: (orderBatch) =>
        Boolean(orderBatch?.evmTxnParams && signer && connectorClient && provider),
      getNativeFeeReserve: () => undefined,
      getNativeNetworkFeeEstimate: () => undefined,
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
        const { batchParams, route, delayedChangesBatchParams } = routeOrderChangeBatch({
          batchParams: orderBatch.evmTxnParams,
          config: orderChangeConfig,
          canCreateOrders: options.expressParams !== undefined,
        });
        if (route === OrderChangeBatchRoute.Unsupported) {
          throw new Error("Order batch mixes delayed order changes with changes the order change routers don't take");
        }
        const sendBatch = async (
          params: BatchOrderTxnParams,
          sendOptions: typeof options,
          txnCallback: TxnCallback<BatchOrderTxnCtx> | undefined,
          client: typeof connectorClient = connectorClient,
          validate: typeof validateSubmission = validateSubmission,
          maxGasPrice?: bigint
        ) => {
          // ethers queues requests even after sendTransaction/signTypedData. Guard the captured transport as well.
          const guardedSigner = clientToSigner(client, account, validate);
          try {
            return await sendBatchOrderTxn({
              ...sendOptions,
              chainId,
              signer: guardedSigner,
              provider,
              batchParams: params,
              callback: txnCallback,
              validateSubmission: validate,
              maxGasPrice,
            });
          } finally {
            guardedSigner.provider.destroy();
          }
        };
        // the batch's execution fees were estimated with this price
        const feeGasPrice = latestGasPrice.current;
        const result = await sendBatch(batchParams, options, callback?.callback);
        if (delayedChangesBatchParams) {
          const { owner } = session;
          // sent after the first receipt, when the page or its session can already be gone (RPC switch, new signer,
          // leaving /trade): it checks the wallet and the networks at its own send, so Retry works once they match
          const validateDelayedSubmission = () => {
            const wallet = getAccount(owner.config);
            const latestNetwork = latestNetworkRef.current;
            const currentNetwork = localStorage.getItem(SELECTED_NETWORK_LOCAL_STORAGE_KEY);
            if (
              !wallet.isConnected ||
              wallet.address !== account ||
              wallet.chainId !== chainId ||
              wallet.connector?.id !== owner.connectorId ||
              latestNetwork.networkId !== owner.networkId ||
              latestNetwork.srcChainId !== session.srcChainId ||
              getIsSolanaNetworkSelected() ||
              (currentNetwork !== selectedNetwork && currentNetwork !== String(chainId))
            ) {
              throw new TransactionCancelledError();
            }
          };
          const sendDelayedChanges = async () => {
            try {
              validateDelayedSubmission();
              const delayedResult = await sendBatch(
                delayedChangesBatchParams,
                { ...NO_EXTRA_SEND_OPTIONS, isGmxAccount: options.isGmxAccount },
                makeOrderTxnCallback({ keepOtherToasts: true }),
                await getConnectorClient(owner.config, { chainId }),
                validateDelayedSubmission,
                // sent later, at a price that can be higher: an edit's fee would no longer cover the contract's
                // minimum. A cancel request isn't checked against the gas price
                delayedChangesBatchParams.updateOrderParams.length ? feeGasPrice : undefined
              );
              if ((await delayedResult.wait()).status === "success") return;
            } catch (error) {
              reportHandledRejection("orderChanges.delayedChanges")(error);
            }
            showOrderChangeRetryToast({
              isCancel: delayedChangesBatchParams.updateOrderParams.length === 0,
              onRetry: () => void sendDelayedChanges(),
            });
          };
          // the request follows only a confirmed first part, so a failed close doesn't still cancel its orders
          void result
            .wait()
            .then((waited) => (waited.status === "success" ? sendDelayedChanges() : undefined))
            .catch(reportHandledRejection("orderChanges.firstPart"));
        }
        return { sentEntries: getOrderBatchEntryRefs(orderBatch), wait: result.wait };
      },
    }),
    [
      account,
      chainId,
      connectorClient,
      isExpressOrdersEnabled,
      isOrderChangeAvailable,
      isWalletOwner,
      latestGasPrice,
      latestNetworkRef,
      loadingOrderKeys,
      makeOrderTxnCallback,
      matchesWallet,
      orderChangeConfig,
      pendingOrderChanges,
      provider,
      session,
      signer,
      walletChainId,
    ]
  );
}

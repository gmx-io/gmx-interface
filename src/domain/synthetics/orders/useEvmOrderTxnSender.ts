import { getAccount } from "@wagmi/core";
import noop from "lodash/noop";
import { useCallback, useLayoutEffect, useMemo } from "react";
import { useConfig } from "wagmi";

import { getIsSolanaNetworkSelected } from "config/solanaNetwork";
import { selectChainId } from "context/SyntheticsStateContext/selectors/globalSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { useChainId } from "lib/chains";
import { useJsonRpcProvider } from "lib/rpc";
import useWallet from "lib/wallets/useWallet";

import { getOrderBatchEntryRefs } from "./orderBatch";
import type { OrderTxnSender } from "./orderTxnSender";
import { sendBatchOrderTxn } from "./sendBatchOrderTxn";
import { useOrderTxnCallbacks } from "./useOrderTxnCallbacks";

export function useEvmOrderTxnSender(): OrderTxnSender {
  const chainId = useSelector(selectChainId);
  const { networkId, srcChainId } = useChainId();
  const config = useConfig();
  const { account, signer, connector, chainId: walletChainId } = useWallet();
  const connectorUid = connector?.uid;
  const { provider } = useJsonRpcProvider(chainId);
  const { makeOrderTxnCallback } = useOrderTxnCallbacks();
  const session = useMemo(
    () => ({
      config,
      networkId,
      srcChainId,
      chainId,
      account,
      signer,
      walletChainId,
      connectorUid,
      provider,
      retired: false,
    }),
    [config, networkId, srcChainId, chainId, account, signer, walletChainId, connectorUid, provider]
  );
  useLayoutEffect(() => {
    session.retired = false;
    return () => {
      session.retired = true;
    };
  }, [session]);
  const isWalletOwner = useCallback<OrderTxnSender["isWalletOwner"]>(
    (owner) => {
      if (
        !owner ||
        !session.account ||
        !session.signer ||
        !session.connectorUid ||
        session.walletChainId === undefined ||
        session.retired ||
        session.networkId !== session.chainId ||
        getIsSolanaNetworkSelected()
      )
        return false;
      const address = session.account.toLowerCase();
      if (owner.toLowerCase() !== address || session.signer.address.toLowerCase() !== address) return false;
      const wallet = getAccount(session.config);
      return (
        wallet.isConnected &&
        wallet.address?.toLowerCase() === address &&
        wallet.chainId === session.walletChainId &&
        wallet.connector?.uid === session.connectorUid
      );
    },
    [session]
  );

  return useMemo(
    (): OrderTxnSender => ({
      isWalletReady: Boolean(account && signer),
      isWalletOwner,
      blockingError: {},
      busyReason: undefined,
      pendingSubmission: undefined,
      getOrderBatchError: () => ({}),
      getTriggerOrdersError: () => undefined,
      getIsOrderBatchSendable: (orderBatch) => Boolean(orderBatch?.evmTxnParams && signer && provider),
      getNativeFeeReserve: () => undefined,
      registerNativePayWrapped: () => noop,
      makeOrderTxnCallback: (ctx) => ({ network: "evm", callback: makeOrderTxnCallback(ctx) }),
      sendOrderTxn: async ({ orderBatch, callback, ...options }) => {
        if (callback?.network === "solana") throw new Error("Order callback belongs to another network");
        if (!orderBatch.evmTxnParams) throw new Error("EVM order encoding is required");
        if (!signer || !provider) throw new Error("EVM order signer and provider are required");
        // Estimates can outlive a network/owner change. Read the actual signing wallet before the first event.
        if (!isWalletOwner(account)) throw new Error("Order submission network or wallet changed");
        const result = await sendBatchOrderTxn({
          ...options,
          chainId,
          signer,
          provider,
          batchParams: orderBatch.evmTxnParams,
          callback: callback?.callback,
        });
        return { sentEntries: getOrderBatchEntryRefs(orderBatch), wait: result.wait };
      },
    }),
    [account, chainId, isWalletOwner, makeOrderTxnCallback, provider, signer]
  );
}

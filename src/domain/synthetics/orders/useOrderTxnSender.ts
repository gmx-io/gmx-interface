import { useCallback, useContext, useLayoutEffect, useMemo, useRef } from "react";
import { useLocation } from "react-router-dom";

import { selectAccount } from "context/SyntheticsStateContext/selectors/globalSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { SolanaOrderTxnSenderContext } from "domain/solana/solanaOrderTxnSender";
import { useChainId } from "lib/chains";

import { useEvmOrderTxnSenderContext } from "./EvmOrderTxnSenderProvider";
import type { OrderBatch } from "./orderBatch";
import { getOrderTxnSender, type OrderTxnSender } from "./orderTxnSender";

export function useOrderTxnSender(): OrderTxnSender {
  const { networkId } = useChainId();
  const evmSender = useEvmOrderTxnSenderContext();
  const solanaSender = useContext(SolanaOrderTxnSenderContext);
  const sender = getOrderTxnSender({ networkId, evmSender, solanaSender });
  const mounted = useRef(true);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // An estimate can outlive its form while another form still uses the shared EVM wallet.
  return useMemo((): OrderTxnSender => {
    if (sender !== evmSender) return sender;
    return {
      ...sender,
      isWalletOwner: (owner) => mounted.current && sender.isWalletOwner(owner),
      sendOrderTxn: (params) =>
        mounted.current
          ? sender.sendOrderTxn(params)
          : Promise.reject(new Error("Order submission network or wallet changed")),
    };
  }, [sender, evmSender]);
}

/** A completed check or send belongs to the form instance that started it, not to the next open of the same key. */
export function useIsCurrentOrderTxnTarget({
  origin,
  target: { positionKey, orderKey },
  isOpen,
  scopeKey,
}: Pick<OrderBatch, "origin" | "target"> & { isOpen: boolean; scopeKey?: string }): () => boolean {
  const owner = useSelector(selectAccount);
  const { networkId, srcChainId } = useChainId();
  const location = useLocation();
  const generation = useMemo(
    () => ({ origin, positionKey, orderKey, isOpen, scopeKey, owner, networkId, srcChainId, location }),
    [origin, positionKey, orderKey, isOpen, scopeKey, owner, networkId, srcChainId, location]
  );
  const mounted = useRef<typeof generation>();
  useLayoutEffect(() => {
    if (!isOpen) return;
    mounted.current = generation;
    return () => {
      mounted.current = undefined;
    };
  }, [generation, isOpen]);
  return useCallback(() => mounted.current === generation, [generation]);
}

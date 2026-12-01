import { useCallback, useContext, useLayoutEffect, useMemo, useRef } from "react";
import { useLocation } from "react-router-dom";

import { selectAccount } from "context/SyntheticsStateContext/selectors/globalSelectors";
import { useSelector } from "context/SyntheticsStateContext/utils";
import { SolanaOrderTxnSenderContext } from "domain/solana/solanaOrderTxnSender";
import { useChainId } from "lib/chains";

import type { OrderBatch } from "./orderBatch";
import { getOrderTxnSender, type OrderTxnSender } from "./orderTxnSender";
import { useEvmOrderTxnSender } from "./useEvmOrderTxnSender";

export function useOrderTxnSender(): OrderTxnSender {
  const { networkId } = useChainId();
  const evmSender = useEvmOrderTxnSender();
  const solanaSender = useContext(SolanaOrderTxnSenderContext);
  return useMemo(() => getOrderTxnSender({ networkId, evmSender, solanaSender }), [networkId, evmSender, solanaSender]);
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

import { createContext, useContext, type ReactNode } from "react";

import { useEvmOrderTxnSender, type EvmOrderTxnSender } from "./useEvmOrderTxnSender";

const EvmOrderTxnSenderContext = createContext<EvmOrderTxnSender | undefined>(undefined);

export function EvmOrderTxnSenderProvider({ children }: { children: ReactNode }) {
  const sender = useEvmOrderTxnSender();
  return <EvmOrderTxnSenderContext.Provider value={sender}>{children}</EvmOrderTxnSenderContext.Provider>;
}

export function useEvmOrderTxnSenderContext() {
  return useContext(EvmOrderTxnSenderContext);
}

import { createContext } from "react";

import type { OrderTxnSender } from "domain/synthetics/orders/orderTxnSender";

// The protocol implementation lives in the lazy Solana trade tree, outside shared forms' startup imports.
export const SolanaOrderTxnSenderContext = createContext<OrderTxnSender | undefined>(undefined);

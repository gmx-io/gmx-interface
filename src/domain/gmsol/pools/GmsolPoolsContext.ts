import { createContext, useContext } from "react";

import type { useGmsolPoolData } from "./useGmsolPoolData";

export type GmsolPoolsContextValue = ReturnType<typeof useGmsolPoolData> & {
  refreshWalletBalances: () => Promise<unknown>;
};

export const GmsolPoolsContext = createContext<GmsolPoolsContextValue | undefined>(undefined);

export function useGmsolPools() {
  const pools = useContext(GmsolPoolsContext);
  if (!pools) throw new Error("Solana Pools provider is missing");
  return pools;
}

import { createContext, useContext } from "react";

import type { useGmsolPoolData } from "./useGmsolPoolData";

export const GmsolPoolsContext = createContext<ReturnType<typeof useGmsolPoolData> | undefined>(undefined);

export function useGmsolPools() {
  const pools = useContext(GmsolPoolsContext);
  if (!pools) throw new Error("Solana Pools provider is missing");
  return pools;
}

import { createContext } from "react";

import type { EmbeddedWalletChain } from "./privyWalletLogin";

export const PrivyWalletLoginContext = createContext<{
  redirectChain: EmbeddedWalletChain | undefined;
  solanaLogin: boolean;
  setSolanaLogin: (value: boolean) => void;
}>({ redirectChain: undefined, solanaLogin: false, setSolanaLogin: () => undefined });

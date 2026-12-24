import { useSyncExternalStore } from "react";

import { getSolanaLaunchStatus, subscribeSolanaLaunch } from "config/solanaLaunch";

export function useSolanaLaunchStatus() {
  return useSyncExternalStore(subscribeSolanaLaunch, getSolanaLaunchStatus);
}

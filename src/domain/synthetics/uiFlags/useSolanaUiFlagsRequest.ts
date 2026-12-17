import useSWR from "swr";

import { ARBITRUM, isSolanaNetwork } from "config/chains";
import { useChainId } from "lib/chains";
import { CONFIG_UPDATE_INTERVAL } from "lib/timeConstants";

import { getUiFlagsKey, requestArbitrumUiFlags } from "./arbitrumUiFlags";
import type { UiFlags } from "./uiFlags";

// The Solana counterpart of useUiFlagsRequest; the key is null unless Solana is selected, which needs solanaNetwork on
export function useSolanaUiFlagsRequest() {
  const { networkId } = useChainId();

  const { data: uiFlags } = useSWR<UiFlags>(
    isSolanaNetwork(networkId) ? getUiFlagsKey(ARBITRUM) : null,
    requestArbitrumUiFlags,
    { refreshInterval: CONFIG_UPDATE_INTERVAL }
  );

  return { uiFlags };
}

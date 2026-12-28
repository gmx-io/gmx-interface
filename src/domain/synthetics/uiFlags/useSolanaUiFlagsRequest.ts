import useSWR from "swr";

import { ARBITRUM, isSolanaNetwork } from "config/chains";
import { useChainId } from "lib/chains";

import { requestArbitrumUiFlags } from "./arbitrumUiFlags";
import type { UiFlags } from "./uiFlags";
import { getUiFlagsKey, UI_FLAGS_SWR_OPTIONS } from "./uiFlagsSwr";

// The Solana counterpart of useUiFlagsRequest; the key is null unless Solana is selected, which needs solanaNetwork on
export function useSolanaUiFlagsRequest() {
  const { networkId } = useChainId();

  const { data: uiFlags } = useSWR<UiFlags>(
    isSolanaNetwork(networkId) ? getUiFlagsKey(ARBITRUM) : null,
    requestArbitrumUiFlags,
    UI_FLAGS_SWR_OPTIONS
  );

  return { uiFlags };
}

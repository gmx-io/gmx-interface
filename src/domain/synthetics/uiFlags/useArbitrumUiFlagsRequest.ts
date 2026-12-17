import { useMemo } from "react";
import useSWR from "swr";

import { ARBITRUM } from "config/chains";
import { useChainId } from "lib/chains";

import { requestArbitrumUiFlags } from "./arbitrumUiFlags";
import { readPersistedUiFlags, type UiFlags } from "./uiFlags";
import { getUiFlagsKey, UI_FLAGS_SWR_OPTIONS } from "./uiFlagsSwr";
import { useUiFlagsRequest } from "./useUiFlagsRequest";

/** The Arbitrum keeper's flags whatever network is selected, for a feature that one flag switches everywhere */
export function useArbitrumUiFlagsRequest() {
  const { networkId } = useChainId();
  const isArbitrumSelected = networkId === ARBITRUM;

  const selectedChainRequest = useUiFlagsRequest();

  const fallbackData = useMemo(
    () => (isArbitrumSelected ? undefined : readPersistedUiFlags(ARBITRUM)),
    [isArbitrumSelected]
  );

  const { data: uiFlags, error } = useSWR<UiFlags>(
    isArbitrumSelected ? null : getUiFlagsKey(ARBITRUM),
    requestArbitrumUiFlags,
    { ...UI_FLAGS_SWR_OPTIONS, fallbackData }
  );

  if (isArbitrumSelected) return selectedChainRequest;

  return { uiFlags, error, isLoaded: uiFlags !== fallbackData };
}

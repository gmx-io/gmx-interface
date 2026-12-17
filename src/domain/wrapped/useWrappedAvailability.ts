import { getIsFlagEnabled } from "config/ab";
import { getIsWrapped2026Enabled } from "domain/synthetics/uiFlags/uiFlags";
import { useArbitrumUiFlagsRequest } from "domain/synthetics/uiFlags/useArbitrumUiFlagsRequest";

/** Wrapped is on when the keeper's flag is on, or the wrapped2026 test switch of dev hosts and previews */
export function useWrappedAvailability() {
  const { uiFlags, isLoaded, error } = useArbitrumUiFlagsRequest();

  const isEnabled = getIsFlagEnabled("wrapped2026") || getIsWrapped2026Enabled(uiFlags);
  // a persisted "off" may be older than the launch, so only the keeper's answer counts as off
  const isPending = !isEnabled && !isLoaded && !error;

  return { isEnabled, isPending };
}

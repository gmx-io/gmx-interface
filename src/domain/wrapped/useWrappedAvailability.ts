import { getIsFlagEnabled } from "config/ab";
import { getIsWrapped2026Enabled } from "domain/synthetics/uiFlags/uiFlags";
import { useArbitrumUiFlagsRequest } from "domain/synthetics/uiFlags/useArbitrumUiFlagsRequest";

/** Wrapped is on when the keeper's flag is on, or the wrapped2026 test switch of dev hosts and previews */
export function useWrappedAvailability() {
  const { uiFlags, isLoaded, error } = useArbitrumUiFlagsRequest();

  const isTestSwitchOn = getIsFlagEnabled("wrapped2026");
  const isEnabled = isTestSwitchOn || getIsWrapped2026Enabled(uiFlags);
  // a persisted "off" may be older than the launch, so only the keeper's answer counts as off
  const isPending = !isEnabled && !isLoaded && !error;

  // a persisted "on" may be older than the switch-off: enough to show Wrapped until the answer, not to count a visit
  const isConfirmed = isEnabled && (isTestSwitchOn || isLoaded);

  return { isEnabled, isPending, isConfirmed };
}

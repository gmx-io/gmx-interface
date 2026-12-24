import { showAppLoadError } from "lib/appStartup";
import { pinLocalStorage } from "lib/localStorage/pinLocalStorage";
import { getIsReloadingFromNetwork } from "lib/pwa/recoveryNavigation";
import { registerPreloadErrorRecovery } from "lib/pwa/registerPreloadErrorRecovery";

pinLocalStorage();
registerPreloadErrorRecovery();

void import("./App/bootstrap")
  .then(({ bootstrap }) => bootstrap())
  .catch((error: unknown) => {
    if (!getIsReloadingFromNetwork()) {
      showAppLoadError(error);
    }
  });

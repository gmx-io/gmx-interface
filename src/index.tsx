import { beginWalletSetup, initializeSolanaLaunch } from "config/solanaLaunch";
import { showAppLoadError } from "lib/appStartup";
import { getIsReloadingFromNetwork } from "lib/pwa/recoveryNavigation";
import { registerPreloadErrorRecovery } from "lib/pwa/registerPreloadErrorRecovery";

registerPreloadErrorRecovery();

void Promise.all([initializeSolanaLaunch(), import("./App/bootstrap")])
  .then(([, { bootstrap }]) => {
    beginWalletSetup();
    return bootstrap();
  })
  .catch((error: unknown) => {
    if (!getIsReloadingFromNetwork()) {
      showAppLoadError(error);
    }
  });

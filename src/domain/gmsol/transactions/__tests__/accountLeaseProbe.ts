import { refreshGmsolAccountDataAfterTransaction } from "domain/gmsol/useGmsolAccountData";
import type { GmxApiSdk } from "sdk/clients/v2";

import { gmsolOrderSubmitter, type GmsolOrderSubmission, type GmsolSubmissionRequest } from "../GmsolOrderSubmitter";

export type AccountLeaseProbe = {
  readonly holder: GmsolSubmissionRequest["holder"] | undefined;
  acquire: (request: GmsolSubmissionRequest) => GmsolOrderSubmission | undefined;
};

// The lease rows inspect raw reconciliation results (including refresh failures), before UI event handling.
export function getAccountLeaseProbe(sdk: GmxApiSdk): AccountLeaseProbe {
  return {
    get holder() {
      return gmsolOrderSubmitter.getHolder();
    },
    acquire(request: GmsolSubmissionRequest) {
      return gmsolOrderSubmitter.acquire({
        ...request,
        onConfirmed: ({ owner, slot }) => refreshGmsolAccountDataAfterTransaction({ sdk, owner, slot }),
      });
    },
  };
}

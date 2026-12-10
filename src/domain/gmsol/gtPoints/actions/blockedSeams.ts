import { t } from "@lingui/macro";

/**
 * Typed seams for the three backend-blocked Solana GT Points / Staking sub-issues:
 * - TRD-342 (blocked by gmx-api TRD-310): Buyback Sell GT prepare/submit
 * - TRD-343 (blocked by gmx-api TRD-311): Stake GLV/GM session prepare/complete
 * - TRD-344 (blocked by gmx-api TRD-312): Global GT minting history chart endpoint
 */

export const GMSOL_BLOCKED_SEAM_ISSUES = {
  sellGt: "TRD-342",
  stakeLp: "TRD-343",
  mintingHistory: "TRD-344",
} as const;

export class GmsolBackendSeamUnavailableError extends Error {
  constructor(
    readonly seam: keyof typeof GMSOL_BLOCKED_SEAM_ISSUES,
    message: string
  ) {
    super(message);
    this.name = "GmsolBackendSeamUnavailableError";
  }
}

export async function submitBlockedGmsolSellGt(): Promise<never> {
  throw new GmsolBackendSeamUnavailableError("sellGt", t`Sell GT is not available yet`);
}

export async function submitBlockedGmsolStakeLp(): Promise<never> {
  throw new GmsolBackendSeamUnavailableError("stakeLp", t`Staking is not available yet`);
}
